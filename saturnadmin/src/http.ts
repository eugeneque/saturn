import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from './config.ts';

export class HttpError extends Error {
    status: number;
    /** Машинный код для приложений, когда им нужно не только показать текст (например, nickname_taken). */
    code?: string;
    constructor(status: number, message: string, code?: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export type Body = Record<string, unknown>;

export interface Ctx {
    req: IncomingMessage;
    res: ServerResponse;
    url: URL;
    params: Record<string, string>;
    body: Body;
    ip: string;
}

type Handler = (c: Ctx) => unknown | Promise<unknown>;
export interface Route { method: string; path: string; re: RegExp; keys: string[]; handler: Handler }

export class Router {
    routes: Route[] = [];

    on(method: string, path: string, handler: Handler) {
        const keys: string[] = [];
        const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
        this.routes.push({ method, path, re, keys, handler });
        return this;
    }

    match(method: string, pathname: string) {
        for (const r of this.routes) {
            if (r.method !== method) continue;
            const m = r.re.exec(pathname);
            if (m) return { handler: r.handler, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
        }
        return null;
    }
}

const MAX_BODY = 64 * 1024;

/** Тело целиком. Файлы (`/v1/w/files`) читают его сами — им нужен Buffer и свой лимит. */
export async function readRaw(req: IncomingMessage, max: number) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > max) throw new HttpError(413, 'Слишком большой запрос');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

export async function readBody(req: IncomingMessage, max = MAX_BODY): Promise<Body> {
    if (req.method === 'GET' || req.method === 'HEAD') return {};
    const raw = (await readRaw(req, max)).toString('utf8');
    if (!raw) return {};
    const type = req.headers['content-type'] ?? '';
    if (type.includes('application/json')) {
        try {
            const v = JSON.parse(raw);
            return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
        } catch {
            throw new HttpError(400, 'Некорректный JSON');
        }
    }
    if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
    throw new HttpError(415, 'Ожидается JSON или форма');
}

export function clientIp(req: IncomingMessage) {
    const fwd = req.headers['x-forwarded-for'];
    if (config.trustProxy && typeof fwd === 'string') return fwd.split(',')[0].trim();
    return req.socket.remoteAddress ?? '';
}

export function json(res: ServerResponse, status: number, data: unknown) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
}

export function redirect(res: ServerResponse, location: string) {
    res.writeHead(303, { location });
    res.end();
}

export function cookies(req: IncomingMessage): Record<string, string> {
    const out: Record<string, string> = {};
    for (const part of (req.headers.cookie ?? '').split(';')) {
        const i = part.indexOf('=');
        if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
}

export const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function email(v: unknown) {
    const e = str(v, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new HttpError(400, 'Проверьте адрес почты');
    return e;
}

/** Простое ограничение частоты в памяти: на один процесс сервера этого достаточно. */
const buckets = new Map<string, { count: number; reset: number }>();
export function limit(key: string, max: number, windowMs: number) {
    const now = Date.now();
    const b = buckets.get(key);
    if (!b || b.reset < now) {
        buckets.set(key, { count: 1, reset: now + windowMs });
        if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k);
        return;
    }
    if (++b.count > max) throw new HttpError(429, 'Слишком много попыток, попробуйте позже');
}
