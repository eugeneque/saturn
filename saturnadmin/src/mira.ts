import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { member } from './api.ts';
import { config } from './config.ts';
import { HttpError, json, str } from './http.ts';
import { decode, safeFetch } from './net.ts';
import { ws } from './workspace.ts';

/**
 * Агент Мира: общий характер (mira/soul.md) для всех клиентов и инструменты, до которых браузер сам не дотянется —
 * поиск в интернете и чтение страниц. Поиск по почте — в mailbox.ts (/v1/w/mail/search).
 */
const soul = readFileSync(join(import.meta.dirname, 'mira', 'soul.md'), 'utf8')
    .replace(/^# .*\n+/, '').replace(/^Это общий[\s\S]*?\n\n/, '').trim();

ws.on('GET', '/v1/w/mira', (c) => {
    member(c);
    json(c.res, 200, { soul });
});

const entities = (s: string) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const plain = (html: string) => entities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

/** Ссылка из выдачи DuckDuckGo: иногда это переходник //duckduckgo.com/l/?uddg=<адрес>. */
function target(href: string) {
    try {
        const u = new URL(entities(href), 'https://duckduckgo.com');
        const real = u.hostname.endsWith('duckduckgo.com') ? u.searchParams.get('uddg') : u.toString();
        return real && /^https?:\/\//.test(real) ? real : '';
    } catch {
        return '';
    }
}

type Result = { title: string; url: string; snippet: string };
/** Википедия просит у программ честный User-Agent и отвечает 429 на «браузерный» с сервера. */
const BOT = { 'user-agent': 'Artifact/1.0 (Mira agent; user-requested search)' };
const BROWSER = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'accept-language': 'ru,en;q=0.8' };

async function brave(query: string): Promise<Result[]> {
    if (!config.braveSearchKey) return [];
    const r = await safeFetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=6&search_lang=ru`,
        { timeout: 12_000, hosts: ['api.search.brave.com'], headers: { accept: 'application/json', 'x-subscription-token': config.braveSearchKey } });
    if (r.status >= 400) throw new HttpError(502, `Brave Search: HTTP ${r.status}`);
    const j = JSON.parse(r.body.toString('utf8'));
    return (j?.web?.results ?? []).map((x: any) => ({ title: plain(x.title ?? ''), url: String(x.url ?? ''), snippet: plain(x.description ?? '') }));
}

/** HTML-выдача DuckDuckGo. На частые запросы с одного адреса отвечает проверкой (202) — тогда пусто. */
async function duck(query: string): Promise<Result[]> {
    const r = await safeFetch('https://html.duckduckgo.com/html/', { method: 'POST', timeout: 12_000, hosts: ['html.duckduckgo.com'],
        body: `q=${encodeURIComponent(query)}&kl=ru-ru`, headers: { ...BROWSER, 'content-type': 'application/x-www-form-urlencoded', referer: 'https://html.duckduckgo.com/' } });
    if (r.status !== 200) return [];
    const html = decode(r.body, r.headers.get('content-type'));
    const out: Result[] = [];
    for (const block of html.split(/<div class="result results_links/).slice(1)) {
        if (/result--ad/.test(block.slice(0, 200))) continue;
        const a = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
        const url = a ? target(a[1]) : '';
        if (!url) continue;
        const snippet = /class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/.exec(block);
        out.push({ title: plain(a![2]), url, snippet: snippet ? plain(snippet[1]) : '' });
    }
    return out;
}

/** Википедия: без ключей и без ограничений для разумной нагрузки — запасной источник общедоступных сведений. */
async function wiki(query: string): Promise<Result[]> {
    const lang = /[а-яё]/i.test(query) ? 'ru' : 'en';
    const r = await safeFetch(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=5&srsearch=${encodeURIComponent(query)}`,
        { timeout: 12_000, hosts: [`${lang}.wikipedia.org`], headers: BOT });
    if (r.status >= 400) return [];
    const j = JSON.parse(r.body.toString('utf8'));
    return (j?.query?.search ?? []).map((x: any) => ({ title: `${x.title} — Википедия`, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(x.title).replace(/ /g, '_'))}`, snippet: plain(x.snippet ?? '') }));
}

/** Поиск в интернете: Brave (если задан BRAVE_SEARCH_KEY) → DuckDuckGo → Википедия — первый, кто что-то нашёл. */
export async function webSearch(query: string) {
    if (!query) throw new HttpError(400, 'Пустой запрос');
    const errors: string[] = [];
    for (const [name, engine] of [['Brave', brave], ['DuckDuckGo', duck], ['Википедия', wiki]] as const) {
        try {
            const found = (await engine(query)).filter((x, i, list) => x.url && list.findIndex((y) => y.url === x.url) === i).slice(0, 6);
            if (found.length) return { results: found, engine: name };
        } catch (e: any) { errors.push(`${name}: ${e?.message ?? e}`); }
    }
    if (errors.length) throw new HttpError(502, `Поиск не ответил — ${errors.join('; ')}`);
    return { results: [] as Result[], engine: '' };
}

/** Текст страницы без разметки — для чтения найденного. */
export async function webRead(raw: string) {
    let url: URL;
    try { url = new URL(raw); } catch { throw new HttpError(400, 'Неверная ссылка'); }
    const r = await safeFetch(url.toString(), { timeout: 15_000, max: 3 * 1024 * 1024, headers: { ...(url.hostname.endsWith('wikipedia.org') ? BOT : BROWSER), accept: 'text/html,text/plain;q=0.9,*/*;q=0.1' } });
    if (r.status >= 400) throw new HttpError(502, `Страница не открылась (HTTP ${r.status})`);
    const type = r.headers.get('content-type') ?? '';
    if (!/text\/(html|plain)|xhtml/.test(type)) throw new HttpError(415, 'Это не текстовая страница');
    const html = decode(r.body, type);
    const title = plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
    const body = type.includes('text/plain') ? html : html
        .replace(/<(script|style|noscript|svg|nav|header|footer|form|aside|iframe)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n');
    const text = entities(body.replace(/<[^>]+>/g, ' ')).replace(/[ \t ]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
    return { url: r.url, title, text: text.slice(0, 15_000) };
}

ws.on('POST', '/v1/w/web/search', async (c) => {
    member(c);
    json(c.res, 200, await webSearch(str(c.body.query, 300)));
});

ws.on('POST', '/v1/w/web/read', async (c) => {
    member(c);
    json(c.res, 200, await webRead(str(c.body.url, 2000)));
});
