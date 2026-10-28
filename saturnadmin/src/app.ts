import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { admin, sendHtml } from './admin/routes.ts';
import { html, page } from './admin/html.ts';
import { api } from './api.ts';
import { link, LINK_HEADERS } from './link.ts';
import { clientIp, HttpError, json, readBody, redirect, type Ctx } from './http.ts';

const ASSETS: Record<string, [string, string]> = {
    'admin.css': ['text/css; charset=utf-8', readFileSync(new URL('../public/admin.css', import.meta.url), 'utf8')],
    'admin.js': ['text/javascript; charset=utf-8', readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8')],
};

const ADMIN_HEADERS = {
    'content-security-policy': "default-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
    'x-frame-options': 'DENY',
};

async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://local');
    const path = url.pathname;
    const isApi = path.startsWith('/v1/');
    const isLink = path.startsWith('/auth/');

    if (isApi) {
        res.setHeader('access-control-allow-origin', '*');
        res.setHeader('access-control-allow-headers', 'authorization, content-type, x-saturn-platform, x-saturn-version, x-saturn-os');
        res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
        if (req.method === 'OPTIONS') return void res.writeHead(204).end();
    } else if (path.startsWith('/admin')) {
        for (const [k, v] of Object.entries(ADMIN_HEADERS)) res.setHeader(k, v);
    } else if (isLink) {
        for (const [k, v] of Object.entries(LINK_HEADERS)) res.setHeader(k, v);
    }

    try {
        if (path === '/healthz') return json(res, 200, { ok: true });
        if (path === '/') return redirect(res, '/admin');
        const asset = path.startsWith('/admin/assets/') && ASSETS[path.slice('/admin/assets/'.length)];
        if (asset) {
            res.writeHead(200, { 'content-type': asset[0], 'cache-control': 'no-cache' });
            return void res.end(asset[1]);
        }

        // Формы админки принимаем только со своей страницы (вдобавок к SameSite и CSRF-токену).
        if (!isApi && req.method === 'POST' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
            throw new HttpError(403, 'Запрос с чужого сайта');
        }

        const found = (isApi ? api : isLink ? link : admin).match(req.method ?? 'GET', path);
        if (!found) throw new HttpError(404, 'Не найдено');
        const ctx: Ctx = { req, res, url, params: found.params, body: await readBody(req), ip: clientIp(req) };
        await found.handler(ctx);
    } catch (err) {
        const known = err instanceof HttpError;
        if (!known) console.error(err);
        const status = known ? err.status : 500;
        const message = known ? err.message : 'Что-то сломалось на сервере';
        if (res.headersSent) return void res.end();
        if (isApi) return json(res, status, known && err.code ? { error: message, code: err.code } : { error: message });
        if (status === 401) return redirect(res, '/admin/login');
        sendHtml(res, status, page('Ошибка', html`<div class="card login"><h1>${status === 404 ? 'Не найдено' : 'Не получилось'}</h1><p>${message}</p><p><a href="/admin">На главную</a></p></div>`));
    }
}

export const createApp = () => createServer(handle);
