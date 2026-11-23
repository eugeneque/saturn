import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { HttpError } from './http.ts';

/**
 * Запросы сервера наружу от имени пользователя (превью ссылок, RSS, CalDAV). Адреса внутренней сети запрещены,
 * чтобы через Artifact нельзя было достучаться до самого сервера и его соседей.
 */
function privateAddress(ip: string) {
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    if (isIP(ip) === 4) {
        const [a, b] = ip.split('.').map(Number);
        return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
    }
    const v = ip.toLowerCase();
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

export async function assertPublic(url: URL) {
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new HttpError(400, 'Нужна ссылка http(s)');
    if (url.username || url.password) throw new HttpError(400, 'Ссылка с паролем не поддерживается');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) throw new HttpError(400, 'Адрес недоступен');
    const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
    if (!ips.length) throw new HttpError(502, 'Сайт не найден');
    if (ips.some(privateAddress)) throw new HttpError(400, 'Адрес недоступен');
}

export interface FetchOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeout?: number;
    /** Сколько байт ответа читать, остальное отбрасывается. */
    max?: number;
    /** Если задан, на эти хосты разрешены и запрос, и редиректы — открытым прокси метод не становится. */
    hosts?: string[];
}

/** fetch с проверкой каждого адреса (включая редиректы), таймаутом и ограничением размера ответа. */
export async function safeFetch(input: string, o: FetchOptions = {}) {
    let url = new URL(input);
    for (let hop = 0; hop < 5; hop++) {
        if (o.hosts && !o.hosts.includes(url.hostname)) throw new HttpError(400, 'Источник не разрешён');
        await assertPublic(url);
        const res = await fetch(url, {
            method: o.method ?? 'GET',
            headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Artifact/1.0', ...o.headers },
            body: o.body,
            redirect: 'manual',
            signal: AbortSignal.timeout(o.timeout ?? 15_000),
        }).catch((e) => { throw new HttpError(502, `Нет связи: ${e?.cause?.code ?? e?.message ?? e}`); });
        const location = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && location) {
            url = new URL(location, url);
            continue;
        }
        const body = await readLimited(res, o.max ?? 5 * 1024 * 1024);
        return { status: res.status, headers: res.headers, body, url: url.toString() };
    }
    throw new HttpError(502, 'Слишком много перенаправлений');
}

async function readLimited(res: Response, max: number) {
    if (!res.body) return Buffer.alloc(0);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = res.body.getReader();
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        chunks.push(value);
        if (size >= max) { await reader.cancel().catch(() => {}); break; }
    }
    return Buffer.concat(chunks);
}

/** Текст ответа в кодировке из заголовка или <meta charset> (у российских RSS бывает windows-1251). */
export function decode(body: Buffer, contentType: string | null) {
    let charset = /charset=([\w-]+)/i.exec(contentType ?? '')?.[1];
    if (!charset) charset = /<\?xml[^>]*encoding=["']([\w-]+)/i.exec(body.subarray(0, 300).toString('latin1'))?.[1];
    if (!charset) charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 4000).toString('latin1'))?.[1];
    try {
        return new TextDecoder(charset ?? 'utf-8').decode(body);
    } catch {
        return body.toString('utf8');
    }
}
