import { member } from './api.ts';
import { proxy, unfurl } from './feeds.ts';
import { HttpError, json, str } from './http.ts';
import { assertPublic, safeFetch } from './net.ts';
import { record, secret, ws } from './workspace.ts';

/**
 * Сетевые помощники веб-версии: модели ИИ, превью ссылок, новости, курсы, CalDAV.
 * Браузер сам до этих сервисов не дотянется (CORS, ключи), поэтому запросы идут через сервер.
 */

// MARK: - Модели

export interface Model { id: string; provider: 'anthropic' | 'openai' | 'ollama' | 'custom'; model: string; baseURL?: string; name?: string }

/** Адрес API провайдера, совместимого с OpenAI (RouterAI, OpenRouter и т.п.): только https и только публичный хост. */
export async function customBase(raw: string) {
    let url: URL;
    try { url = new URL(raw.trim()); } catch { throw new HttpError(400, 'Укажите адрес API, например https://routerai.ru/api/v1'); }
    if (url.protocol !== 'https:') throw new HttpError(400, 'Адрес API должен начинаться с https://');
    await assertPublic(url);
    return url.toString().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

/** Запрос к провайдеру, совместимому с OpenAI: через safeFetch — с проверкой адреса на каждом редиректе. */
async function sendCustom(url: string, key: string, body?: object, timeout = 300_000) {
    const r = await safeFetch(url, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
        body: body ? JSON.stringify(body) : undefined, timeout, max: 20 * 1024 * 1024 });
    let json: any = {};
    try { json = JSON.parse(r.body.toString('utf8')); } catch { /* не JSON */ }
    if (r.status >= 400) {
        const message = json?.error?.message ?? (typeof json?.error === 'string' ? json.error : `HTTP ${r.status}`);
        throw new HttpError(502, r.status === 401 ? 'Ключ не подошёл (401)' : message);
    }
    return json;
}

/** Модели провайдера по GET /models — для выбора в форме подключения. */
export async function customModels(baseURL: string, key: string): Promise<string[]> {
    const r = await sendCustom(`${await customBase(baseURL)}/models`, key, undefined, 15_000);
    const list = Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : [];
    return list.map((m: any) => String(m?.id ?? m?.name ?? '')).filter(Boolean).sort();
}

const ANTHROPIC_VERSION = '2026-10-21';

async function send(url: string, init: RequestInit, timeout = 300_000) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) })
        .catch((e) => { throw new HttpError(502, `Нет связи: ${e?.cause?.code ?? e?.message ?? e}`); });
    const body = await res.json().catch(() => ({})) as any;
    if (!res.ok) {
        const message = body?.error?.message ?? (typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`);
        throw new HttpError(502, res.status === 401 ? 'Ключ не подошёл (401)' : message);
    }
    return body;
}

/** Проверка ключа — запрос списка моделей, как в Integrations.validate на macOS. */
export async function validateModel(provider: string, key: string, baseURL = '', model = '') {
    if (provider === 'custom') {
        // Список моделей у агрегаторов часто открыт без ключа (RouterAI, OpenRouter), поэтому ключ и модель
        // проверяем пробным запросом на один токен.
        if (!model) throw new HttpError(400, 'Укажите модель');
        await sendCustom(`${await customBase(baseURL)}/chat/completions`, key, { model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }, 30_000);
    } else if (provider === 'anthropic') {
        await send('https://api.anthropic.com/v1/models', { headers: { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION } }, 15_000);
    } else if (provider === 'openai') {
        await send('https://api.openai.com/v1/models', { headers: { authorization: `Bearer ${key}` } }, 15_000);
    } else {
        throw new HttpError(400, 'Ollama подключается из браузера напрямую');
    }
}

export async function complete(userId: string, model: Model, system: string, prompt: string) {
    const key = secret(userId, `model/${model.id}`);
    if (model.provider === 'anthropic') {
        const body: Record<string, unknown> = { model: model.model, max_tokens: 16000, system, messages: [{ role: 'user', content: prompt }] };
        const headers: Record<string, string> = { 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' };
        // Если классификатор отклонит запрос, сервер сам повторит его на подходящей модели (у Haiku такого режима нет).
        if (!model.model.includes('haiku')) {
            headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
            body.fallbacks = 'default';
        }
        const r = await send('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) });
        if (r.stop_reason === 'refusal') throw new HttpError(422, 'Модель отказалась обрабатывать эту страницу.');
        const text = (r.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n');
        if (!text) throw new HttpError(502, 'Пустой ответ модели');
        return text as string;
    }
    if (model.provider === 'openai') {
        const r = await send('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
            body: JSON.stringify({ model: model.model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
        });
        const text = r.choices?.[0]?.message?.content;
        if (!text) throw new HttpError(502, 'Пустой ответ модели');
        return text as string;
    }
    if (model.provider === 'custom') {
        const r = await sendCustom(`${await customBase(model.baseURL ?? '')}/chat/completions`, key,
            { model: model.model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] });
        const text = r.choices?.[0]?.message?.content;
        if (!text) throw new HttpError(502, 'Пустой ответ модели');
        return text as string;
    }
    throw new HttpError(400, 'Ollama работает из браузера');
}

/** Модель по умолчанию из настроек, иначе первая подключённая. */
export function defaultModel(userId: string, id?: string): Model | undefined {
    const want = id || record(userId, 'setting', 'ai.default')?.value;
    const m = (want && record(userId, 'model', want)) || undefined;
    return m as Model | undefined;
}

ws.on('POST', '/v1/w/ai/validate', async (c) => {
    member(c);
    await validateModel(str(c.body.provider, 20), str(c.body.key, 400), str(c.body.baseURL ?? '', 500), str(c.body.model ?? '', 200));
    json(c.res, 200, { ok: true });
});

ws.on('POST', '/v1/w/ai/models', async (c) => {
    member(c);
    json(c.res, 200, { models: await customModels(str(c.body.baseURL, 500), str(c.body.key, 400)) });
});

ws.on('POST', '/v1/w/ai/complete', async (c) => {
    const user = member(c);
    const model = defaultModel(user.id, str(c.body.model, 100));
    if (!model) throw new HttpError(400, 'Подключите модель в «Приложениях» — и Artifact сможет обрабатывать текст.');
    const text = await complete(user.id, model, str(c.body.system, 20_000), str(c.body.prompt, 400_000));
    json(c.res, 200, { text });
});

// MARK: - Ссылки и курсы

ws.on('GET', '/v1/w/unfurl', async (c) => {
    member(c);
    json(c.res, 200, await unfurl(str(c.url.searchParams.get('url'), 2000)));
});

ws.on('GET', '/v1/w/proxy', async (c) => {
    member(c);
    let out;
    try {
        out = await proxy(str(c.url.searchParams.get('url'), 2000));
    } catch (e) {
        throw e instanceof HttpError ? e : new HttpError(400, 'Источник не разрешён');
    }
    c.res.writeHead(200, { 'content-type': out[1], 'cache-control': 'no-store' });
    c.res.end(out[0]);
});

// MARK: - CalDAV

const DAV_METHODS = new Set(['PROPFIND', 'REPORT', 'PUT', 'DELETE', 'GET']);

/**
 * Запрос к серверу календаря с паролем пользователя. XML разбирает браузер (там есть DOMParser) —
 * здесь только авторизация и проверка, что запрос идёт на сервер этого же аккаунта.
 * Без `account` (подключение нового календаря) логин и пароль приходят в запросе.
 */
ws.on('POST', '/v1/w/caldav', async (c) => {
    const user = member(c);
    const method = str(c.body.method, 10).toUpperCase();
    if (!DAV_METHODS.has(method)) throw new HttpError(400, 'Метод не поддерживается');
    const url = new URL(str(c.body.url, 2000));
    let username = str(c.body.username, 200), password = typeof c.body.password === 'string' ? c.body.password : '';
    const accountId = str(c.body.account, 100);
    if (accountId) {
        const a = record(user.id, 'calAccount', accountId);
        if (!a) throw new HttpError(404, 'Календарь не подключён');
        const allowed = new Set([new URL(a.server).host, ...(a.calendars ?? []).map((x: any) => { try { return new URL(x.url).host; } catch { return ''; } })]);
        if (!allowed.has(url.host)) throw new HttpError(400, 'Чужой сервер календаря');
        username = a.username;
        password = secret(user.id, `calAccount/${accountId}`);
    }
    const headers: Record<string, string> = { authorization: 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64') };
    if (c.body.depth != null) headers.depth = String(c.body.depth);
    if (c.body.body) headers['content-type'] = str(c.body.contentType, 100) || 'application/xml; charset=utf-8';
    const r = await safeFetch(url.toString(), { method, headers, body: typeof c.body.body === 'string' ? c.body.body : undefined, timeout: 30_000, max: 20 * 1024 * 1024 });
    json(c.res, 200, { status: r.status, url: r.url, body: r.body.toString('utf8'), location: r.headers.get('location') });
});

/**
 * Календари по секретной ссылке iCal (Google, Outlook) — только чтение. Ссылка — это и есть ключ доступа,
 * поэтому хранится как пароль (`calAccount/<id>`); без `account` (подключение) приходит в запросе.
 */
ws.on('POST', '/v1/w/ics', async (c) => {
    const user = member(c);
    const accountId = str(c.body.account, 100);
    let link = str(c.body.url, 2000);
    if (accountId) {
        if (!record(user.id, 'calAccount', accountId)) throw new HttpError(404, 'Календарь не подключён');
        link = secret(user.id, `calAccount/${accountId}`);
    }
    let url: URL;
    try { url = new URL(link.trim().replace(/^webcal:/i, 'https:')); } catch { throw new HttpError(400, 'Неверная ссылка на календарь'); }
    if (url.protocol !== 'https:') throw new HttpError(400, 'Нужна ссылка https:// или webcal://');
    const r = await safeFetch(url.toString(), { method: 'GET', headers: {}, timeout: 30_000, max: 20 * 1024 * 1024 });
    const body = r.body.toString('utf8');
    if (r.status === 401 || r.status === 403 || r.status === 404) throw new HttpError(400, 'Ссылка не открылась — возможно, её сбросили. Скопируйте новую.');
    if (r.status < 200 || r.status >= 300) throw new HttpError(502, `Календарь ответил ошибкой ${r.status}`);
    if (!body.includes('BEGIN:VCALENDAR')) throw new HttpError(400, 'По ссылке не календарь — нужна ссылка в формате iCal (.ics)');
    json(c.res, 200, { body });
});
