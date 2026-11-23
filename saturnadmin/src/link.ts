import type { ServerResponse } from 'node:http';
import { html, type Safe } from './admin/html.ts';
import { approveLoginLink, findLoginLink } from './auth.ts';
import { limit, Router } from './http.ts';

/**
 * Страница из письма со входом. Открытие (GET) только показывает кнопку: почтовые сканеры сами ходят по ссылкам,
 * и вход по одному открытию они бы подтверждали за человека. Подтверждает только нажатие (POST).
 */
export const link = new Router();

export const LINK_HEADERS = {
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'x-content-type-options': 'nosniff',
    // С no-referrer браузер шлёт Origin: null, и форма не пройдёт проверку источника.
    'referrer-policy': 'same-origin',
    'x-frame-options': 'DENY',
};

const expired = () => card('Ссылка устарела', html`<p>Она действует 10 минут и срабатывает один раз. Запросите вход заново в приложении Artifact.</p>`);

link.on('GET', '/auth/:link', (c) => {
    const l = findLoginLink(c.params.link);
    if (!l) return send(c.res, 410, expired());
    if (l.approved_at) return send(c.res, 200, done());
    send(c.res, 200, card('Войти в Artifact?', html`
<p>Вход для <b>${l.email}</b>${l.device ? html` на устройстве <b>«${l.device}»</b>` : ''}.</p>
<form method="post"><button>Войти</button></form>
<p class="muted">Не вы? Просто закройте страницу: без нажатия никто не войдёт.</p>`));
});

link.on('POST', '/auth/:link', (c) => {
    limit(`approve:ip:${c.ip}`, 30, 10 * 60_000);
    const ok = approveLoginLink(c.params.link);
    send(c.res, ok ? 200 : 410, ok ? done() : expired());
});

const done = () => card('Готово', html`<p>Вход подтверждён. Возвращайтесь в Artifact — он откроется сам. Эту страницу можно закрыть.</p>`);

function card(title: string, body: Safe) {
    return html`<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} · Artifact</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; box-sizing: border-box;
         background: radial-gradient(ellipse at top, #24223a, #0c0b12 70%); color: #ecebe4;
         font: 16px/1.5 -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 380px; text-align: center; }
  h1 { font: italic 400 40px/1.1 Georgia, "Times New Roman", serif; margin: 0 0 18px; }
  p { color: rgba(236,235,228,.72); margin: 0 0 16px; }
  b { color: #ecebe4; font-weight: 600; word-break: break-word; }
  button { width: 100%; height: 48px; margin: 12px 0 20px; border: 0; border-radius: 12px; cursor: pointer;
           background: #ecebe4; color: #14131a; font: 600 16px -apple-system, "Segoe UI", Roboto, sans-serif; }
  button:active { opacity: .8; }
  .muted { font-size: 13px; color: rgba(236,235,228,.45); }
  .brand { font: 11px ui-monospace, Menlo, monospace; letter-spacing: .12em; text-transform: uppercase; color: rgba(236,235,228,.4); margin-bottom: 28px; }
</style>
</head>
<body><main><div class="brand">Artifact</div><h1>${title}</h1>${body}</main></body>
</html>`;
}

function send(res: ServerResponse, status: number, page: Safe) {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page.value);
}
