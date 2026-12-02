import { readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { admin, sendHtml } from './admin/routes.ts';
import './admin/database.ts';
import { html, page } from './admin/html.ts';
import { api } from './api.ts';
import { config } from './config.ts';
import { upload } from './files.ts';
import { guardedDownload } from './integration.ts';
import { link, LINK_HEADERS } from './link.ts';
import { clientIp, HttpError, json, readBody, redirect, Router, type Ctx } from './http.ts';
import './mailbox.ts';
import { mcp } from './mcp.ts';
import './services.ts';
import './transcribe.ts';
import { ws } from './workspace.ts';
import { origin } from './events.ts';
import './discussion.ts';
import './query.ts';
import './integration.ts';
import { openApiSpec } from './openapi.ts';

const ASSETS: Record<string, [string, string]> = {
    // Токены дизайн-системы — копия saturnweb/editor/tokens.css (равенство проверяет test/design-tokens.test.ts).
    'admin.css': ['text/css; charset=utf-8', readFileSync(new URL('../public/tokens.css', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../public/admin.css', import.meta.url), 'utf8')],
    'admin.js': ['text/javascript; charset=utf-8', readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8')],
};

const ADMIN_HEADERS = {
    'content-security-policy': "default-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
    'x-frame-options': 'DENY',
};

/** Файлы веб-версии: загрузка с токеном, выдача — по длинной случайной ссылке. */
const files = new Router().on('POST', '/v1/w/files', upload).on('GET', '/v1/f/:id', guardedDownload);

function routerFor(path: string) {
    if (path === '/v1/w/files' || path.startsWith('/v1/f/')) return files;
    if (path.startsWith('/v1/w/')) return ws;
    if (path === '/v1/mcp') return mcp;
    if (path.startsWith('/v1/')) return api;
    return path.startsWith('/auth/') ? link : admin;
}

const TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json',
};

/** Веб-версия при разработке (WEB_DIR=../saturnweb): /app → index.html и файлы рядом. */
function serveWeb(path: string, res: ServerResponse) {
    if (path === '/app') return redirect(res, '/app/');
    const rel = normalize(decodeURIComponent(path.slice('/app/'.length)) || 'index.html').replace(/^(\.\.[/\\])+/, '');
    const file = join(config.webDir, rel);
    try {
        if (!file.startsWith(config.webDir) || !statSync(file).isFile()) throw new Error();
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        res.end(readFileSync(file));
    } catch {
        let page = '';
        try { page = readFileSync(join(config.webDir, '404.html'), 'utf8'); } catch {}
        res.writeHead(404, { 'content-type': TYPES['.html'] }).end(page);
    }
}

async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://local');
    const path = url.pathname;
    if (config.webDir && (path === '/app' || path.startsWith('/app/'))) return serveWeb(path, res);
    const isApi = path.startsWith('/v1/');
    const isLink = path.startsWith('/auth/');

    if (isApi) {
        res.setHeader('access-control-allow-origin', '*');
        res.setHeader('access-control-allow-headers', 'authorization, content-type, x-saturn-platform, x-saturn-version, x-saturn-os, x-saturn-session, mcp-protocol-version, mcp-session-id');
        res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
        if (req.method === 'OPTIONS') return void res.writeHead(204).end();
    } else if (path.startsWith('/admin')) {
        for (const [k, v] of Object.entries(ADMIN_HEADERS)) res.setHeader(k, v);
    } else if (isLink) {
        for (const [k, v] of Object.entries(LINK_HEADERS)) res.setHeader(k, v);
    }

    try {
        if (path === '/healthz') return json(res, 200, { ok: true });
        if (path === '/v1/openapi.json') return json(res, 200, openApiSpec([files, ws, mcp, api]));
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

        const found = routerFor(path).match(req.method ?? 'GET', path);
        if (!found) throw new HttpError(404, 'Не найдено');
        // Файлы читают тело сами; данные веб-версии (страницы целиком) и правки базы из админки — до 8 МБ, остальное — 64 КБ.
        const raw = path === '/v1/w/files';
        const max = path.startsWith('/v1/w/') || path === '/v1/mcp' || path.startsWith('/admin/db/') ? 8 * 1024 * 1024 : undefined;
        const ctx: Ctx = { req, res, url, params: found.params, body: raw ? {} : await readBody(req, max), ip: clientIp(req) };
        // Вкладка-источник правки: живые уведомления (events.ts) ей самой не отправляются.
        const session = String(req.headers['x-saturn-session'] ?? '').slice(0, 100);
        await origin.run(session, () => found.handler(ctx));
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
