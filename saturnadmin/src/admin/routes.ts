import type { ServerResponse } from 'node:http';
import { config, isAdminEmail, secureCookies } from '../config.ts';
import { authenticate, checkNewPassword, createSession, deleteSession, findSession, hasPassword, setPassword } from '../auth.ts';
import { run } from '../db.ts';
import { cookies, email, HttpError, redirect, Router, str, type Ctx } from '../http.ts';
import {
    audit, auditLog, ensureUser, entitlements, getUser, grant, planStatus, PLANS, revoke, searchUsers, userByEmail, userSessions,
} from '../store.ts';
import { ago, csrfField, day, durationOptions, fmt, html, page, planChip, platformName, type AdminView } from './html.ts';

export const admin = new Router();

const COOKIE = 'saturn_admin';

const send = (res: ServerResponse, status: number, body: string) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
};

/** Сообщения после действий: в адресе только код, текст — здесь. */
const FLASH: Record<string, string> = {
    granted: 'Подписка выдана',
    revoked: 'Период отозван',
    saved: 'Сохранено',
    sessions: 'Все сеансы завершены — приложение попросит войти заново',
    blocked: 'Пользователь заблокирован',
    unblocked: 'Пользователь разблокирован',
    created: 'Пользователь добавлен — передайте ему почту и пароль',
    password: 'Пароль изменён, прежние сеансы завершены',
    'db-saved': 'Строка сохранена',
    'db-same': 'Ничего не изменилось',
    'db-added': 'Строка добавлена',
    'db-deleted': 'Строка удалена',
};
export const flash = (c: Ctx) => FLASH[c.url.searchParams.get('done') ?? ''] ?? '';

/** Сессия админа из cookie; почта должна по-прежнему быть в ADMIN_EMAILS. На POST сверяется CSRF-токен. */
export function requireAdmin(c: Ctx): AdminView {
    const token = cookies(c.req)[COOKIE];
    const s = findSession(token, 'admin');
    if (!s || !isAdminEmail(s.subject)) throw new HttpError(401, 'Войдите');
    if (c.req.method === 'POST' && c.body._csrf !== s.csrf) throw new HttpError(403, 'Форма устарела — обновите страницу');
    return { email: s.subject, csrf: s.csrf };
}

function setCookie(res: ServerResponse, value: string, maxAge: number) {
    res.setHeader('set-cookie', `${COOKIE}=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`);
}

/** Срок из формы: число дней или «forever»; поле until (ГГГГ-ММ-ДД) важнее срока. */
function parseTerm(body: Ctx['body']) {
    const until = str(body.until, 10);
    if (until) {
        const ms = Date.parse(until + 'T23:59:59');
        if (Number.isNaN(ms)) throw new HttpError(400, 'Не понял дату');
        return { days: null, until: ms };
    }
    const d = str(body.days, 10);
    return { days: d === 'forever' ? null : Number(d), until: undefined };
}

function userOr404(id: string) {
    const u = getUser(id);
    if (!u) throw new HttpError(404, 'Пользователь не найден');
    return u;
}

// ── Вход ──────────────────────────────────────────────────────────

const loginForm = (message = '', login = '') => html`
<div class="card login">
  <div class="brand big"><span class="dot"></span>Artifact Admin</div>
  ${message ? html`<p class="error">${message}</p>` : ''}
  <form method="post" action="/admin/login" class="stack">
    <label>${config.ldap ? 'Почта или логин' : 'Почта'}<input name="login" value="${login}" required autofocus autocomplete="username"></label>
    <label>Пароль<input type="password" name="password" required autocomplete="current-password"></label>
    <button class="primary">Войти</button>
  </form>
</div>`;

admin.on('GET', '/admin/login', (c) => send(c.res, 200, page('Вход', loginForm())));

admin.on('POST', '/admin/login', async (c) => {
    let who;
    try {
        who = await authenticate(c.body.login, c.body.password, c.ip);
        // Пароль верный, но человек не админ: отвечаем так же, как на неверный.
        if (!isAdminEmail(who.email)) throw new HttpError(401, 'Неверный логин или пароль');
    } catch (err) {
        if (err instanceof HttpError) return send(c.res, err.status, page('Вход', loginForm(err.message, str(c.body.login, 254))));
        throw err;
    }
    if (userByEmail(who.email)?.blocked) return send(c.res, 403, page('Вход', loginForm('Аккаунт заблокирован')));
    setCookie(c.res, createSession('admin', who.email, str(c.req.headers['user-agent'], 100)), 7 * 86400);
    audit(who.email, 'admin.login', null);
    redirect(c.res, '/admin');
});

admin.on('POST', '/admin/logout', (c) => {
    requireAdmin(c);
    deleteSession(cookies(c.req)[COOKIE]);
    setCookie(c.res, '', 0);
    redirect(c.res, '/admin/login');
});

admin.on('GET', '/admin', (c) => {
    requireAdmin(c);
    redirect(c.res, '/admin/users');
});

// ── Пользователи ──────────────────────────────────────────────────

admin.on('GET', '/admin/users', (c) => {
    const a = requireAdmin(c);
    const q = str(c.url.searchParams.get('q'), 200);
    const rows = searchUsers(q);
    const body = html`
<div class="head"><h1>Пользователи</h1>
  <form method="get" class="search"><input type="search" name="q" value="${q}" placeholder="Почта, имя или id" aria-label="Поиск"><button>Найти</button></form>
</div>
${rows.length === 0
        ? html`<div class="empty">${q ? 'Никого не нашли.' : 'Пока никого.'}</div>`
        : html`<div class="table-wrap"><table>
  <thead><tr><th>Пользователь</th><th>Подписка</th><th>Устройство</th><th>Был</th></tr></thead>
  <tbody>${rows.map((u) => html`<tr>
    <td><a href="/admin/users/${u.id}">${u.email}</a>${u.blocked ? html` <span class="chip chip-rejected">Заблокирован</span>` : ''}${u.name ? html`<div class="muted">${u.name}</div>` : ''}</td>
    <td>${planChip(planStatus(u.id))}</td>
    <td>${platformName(u.platform)}${u.app_version ? html` <span class="muted">${u.app_version}</span>` : ''}</td>
    <td title="${fmt(u.last_seen_at)}">${u.verified_at ? ago(u.last_seen_at) : html`<span class="muted">не входил</span>`}</td>
  </tr>`)}</tbody>
</table></div>`}
${config.ldap
        ? html`<p class="muted">Пользователи входят через LDAP (${config.ldap.url}) и появляются здесь после первого входа. Добавлять их вручную не нужно.</p>`
        : html`<details class="card add">
  <summary>Добавить пользователя</summary>
  <p class="muted">Передайте человеку почту и пароль — с ними он войдёт в приложение и веб-версию.</p>
  <form method="post" action="/admin/users" class="row">${csrfField(a)}
    <input type="email" name="email" placeholder="Почта" required aria-label="Почта" autocomplete="off">
    <input name="name" placeholder="Имя (необязательно)" aria-label="Имя" autocomplete="off">
    <input type="password" name="password" placeholder="Пароль, от 8 символов" required minlength="8" aria-label="Пароль" autocomplete="new-password">
    <button class="primary">Добавить</button>
  </form>
</details>`}`;
    send(c.res, 200, page('Пользователи', body, a, 'users', flash(c)));
});

/** Пароли хранит сервер, только пока каталог не настроен: с LDAP заводить их здесь бессмысленно. */
function requireLocalUsers() {
    if (config.ldap) throw new HttpError(409, 'Вход идёт через LDAP — пользователей и пароли меняют в каталоге');
}

admin.on('POST', '/admin/users', async (c) => {
    const a = requireAdmin(c);
    requireLocalUsers();
    const e = email(c.body.email);
    const password = typeof c.body.password === 'string' ? c.body.password : '';
    checkNewPassword(password);
    if (userByEmail(e)) throw new HttpError(409, 'Такой пользователь уже есть — пароль можно задать в его карточке');
    const u = ensureUser(e, str(c.body.name, 100));
    await setPassword(u.id, password);
    audit(a.email, 'user.create', u.id);
    redirect(c.res, `/admin/users/${u.id}?done=created`);
});

admin.on('POST', '/admin/users/:id/password', async (c) => {
    const a = requireAdmin(c);
    requireLocalUsers();
    const u = userOr404(c.params.id);
    await setPassword(u.id, typeof c.body.password === 'string' ? c.body.password : '');
    audit(a.email, 'user.password', u.id);
    redirect(c.res, `/admin/users/${u.id}?done=password`);
});

admin.on('GET', '/admin/users/:id', (c) => {
    const a = requireAdmin(c);
    const u = userOr404(c.params.id);
    const status = planStatus(u.id);
    const periods = entitlements(u.id);
    const sessions = userSessions(u.id);
    const log = auditLog(u.id, 30);
    const now = Date.now();
    const periodState = (e: (typeof periods)[number]) =>
        e.revoked_at ? html`<span class="chip chip-rejected">Отозван</span>`
            : e.starts_at > now ? html`<span class="chip">Впереди</span>`
                : e.ends_at !== null && e.ends_at <= now ? html`<span class="chip">Истёк</span>`
                    : html`<span class="chip chip-accent">Действует</span>`;
    const body = html`
<div class="head">
  <div><a href="/admin/users" class="muted">← Пользователи</a><h1>${u.name || u.email}</h1><div class="muted">${u.nickname ? `@${u.nickname} · ` : ''}${u.name ? u.email : ''}</div></div>
  <div class="chips">${planChip(status)} ${u.blocked ? html`<span class="chip chip-rejected">Заблокирован</span>` : ''}</div>
</div>

<div class="grid">
  <section class="card">
    <h2>Подписка</h2>
    <p class="big-status">${status ? html`${PLANS[status.plan] ?? status.plan} <span class="muted">${status.until === null ? 'бессрочно' : 'до ' + day(status.until)}</span>` : 'Free'}</p>
    <form method="post" action="/admin/users/${u.id}/grant" class="stack">${csrfField(a)}
      <div class="row">
        <select name="plan" aria-label="План">${Object.entries(PLANS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
        <select name="days" aria-label="Срок">${durationOptions(30)}</select>
        <span class="muted">или до</span>
        <input type="date" name="until" aria-label="До даты">
      </div>
      <input name="note" placeholder="Заметка: за что, по чьей просьбе" maxlength="300" aria-label="Заметка">
      <div><button class="primary">${status ? 'Продлить' : 'Выдать'}</button> <span class="muted">${status?.until ? 'Срок добавится к текущему.' : ''}</span></div>
    </form>
    ${periods.length
        ? html`<div class="table-wrap"><table class="compact">
      <thead><tr><th>План</th><th>Период</th><th>Источник</th><th></th></tr></thead>
      <tbody>${periods.map((e) => html`<tr class="${e.revoked_at ? 'dim' : ''}">
        <td>${PLANS[e.plan] ?? e.plan}<div>${periodState(e)}</div></td>
        <td><span class="nowrap">${day(e.starts_at)} — ${e.ends_at === null ? '∞' : day(e.ends_at)}</span>${e.note ? html`<div class="muted">${e.note}</div>` : ''}</td>
        <td>${e.source === 'beta' ? 'Бета' : e.source === 'paid' ? 'Оплата' : 'Вручную'}<div class="muted">${e.granted_by}</div></td>
        <td class="actions">${e.revoked_at ? '' : html`<form method="post" action="/admin/entitlements/${e.id}/revoke">${csrfField(a)}<button class="link danger" data-confirm="Отозвать этот период?">Отозвать</button></form>`}</td>
      </tr>`)}</tbody>
    </table></div>`
        : html`<p class="muted">Подписок ещё не было.</p>`}
  </section>

  <section class="card">
    <h2>Профиль</h2>
    <dl>
      <dt>ID</dt><dd><code>${u.id}</code></dd>
      <dt>Создан</dt><dd>${fmt(u.created_at)}</dd>
      <dt>Первый вход</dt><dd>${u.verified_at ? fmt(u.verified_at) : 'ещё не входил'}</dd>
      <dt>Последний раз</dt><dd>${fmt(u.last_seen_at)}</dd>
      <dt>Платформа</dt><dd>${platformName(u.platform)} ${u.app_version} <span class="muted">${u.os_version}</span></dd>
      <dt>Никнейм</dt><dd>${u.nickname ? '@' + u.nickname : html`<span class="muted">не заполнен</span>`}</dd>
      <dt>Профиль в приложении</dt><dd>${u.onboarded_at ? 'заполнен ' + fmt(u.onboarded_at) : html`<span class="muted">ещё нет</span>`}</dd>
    </dl>
    <form method="post" action="/admin/users/${u.id}/profile" class="stack">${csrfField(a)}
      <label>Имя<input name="name" value="${u.name}" maxlength="100"></label>
      <label>Заметка для команды<textarea name="note" rows="3" maxlength="2000">${u.note}</textarea></label>
      <div><button>Сохранить</button></div>
    </form>
  </section>

  <section class="card">
    <h2>Вход</h2>
    ${config.ldap
        ? html`<p class="muted">Через LDAP: пароль проверяет каталог.</p>`
        : html`<form method="post" action="/admin/users/${u.id}/password" class="stack">${csrfField(a)}
      <p class="muted">${hasPassword(u.id) ? 'Пароль задан. Новый заменит прежний и завершит все сеансы.' : 'Пароль не задан — войти пока нельзя.'}</p>
      <label>Новый пароль<input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
      <div><button>${hasPassword(u.id) ? 'Сменить пароль' : 'Задать пароль'}</button></div>
    </form>`}
  </section>

  <section class="card">
    <h2>Устройства</h2>
    ${sessions.length
        ? html`<ul class="plain">${sessions.map((s) => html`<li>${s.device || 'Устройство'} · ${platformName(s.platform)} <span class="muted">вход ${day(s.created_at)}, активен ${ago(s.last_used_at)}</span></li>`)}</ul>
      <form method="post" action="/admin/users/${u.id}/sessions/revoke">${csrfField(a)}<button data-confirm="Завершить все сеансы пользователя?">Завершить все сеансы</button></form>`
        : html`<p class="muted">Нет активных входов.</p>`}
    <hr>
    <form method="post" action="/admin/users/${u.id}/block">${csrfField(a)}
      <input type="hidden" name="blocked" value="${u.blocked ? '0' : '1'}">
      ${u.blocked
        ? html`<button>Разблокировать</button>`
        : html`<button class="danger" data-confirm="Заблокировать ${u.email}? Все сеансы завершатся.">Заблокировать</button>`}
    </form>
  </section>

  <section class="card wide">
    <h2>История</h2>
    ${log.length ? auditTable(log, false) : html`<p class="muted">Пусто.</p>`}
  </section>
</div>`;
    send(c.res, 200, page(u.email, body, a, 'users', flash(c)));
});

admin.on('POST', '/admin/users/:id/grant', (c) => {
    const a = requireAdmin(c);
    const u = userOr404(c.params.id);
    grant(u.id, { plan: str(c.body.plan, 20), ...parseTerm(c.body), note: str(c.body.note, 300), source: 'manual' }, a.email);
    redirect(c.res, `/admin/users/${u.id}?done=granted`);
});

admin.on('POST', '/admin/entitlements/:id/revoke', (c) => {
    const a = requireAdmin(c);
    const e = revoke(Number(c.params.id), a.email);
    redirect(c.res, `/admin/users/${e.user_id}?done=revoked`);
});

admin.on('POST', '/admin/users/:id/profile', (c) => {
    const a = requireAdmin(c);
    const u = userOr404(c.params.id);
    run('UPDATE users SET name = ?, note = ? WHERE id = ?', str(c.body.name, 100), str(c.body.note, 2000), u.id);
    audit(a.email, 'user.edit', u.id);
    redirect(c.res, `/admin/users/${u.id}?done=saved`);
});

admin.on('POST', '/admin/users/:id/sessions/revoke', (c) => {
    const a = requireAdmin(c);
    const u = userOr404(c.params.id);
    run("DELETE FROM sessions WHERE kind = 'app' AND subject = ?", u.id);
    audit(a.email, 'user.sessions.revoke', u.id);
    redirect(c.res, `/admin/users/${u.id}?done=sessions`);
});

admin.on('POST', '/admin/users/:id/block', (c) => {
    const a = requireAdmin(c);
    const u = userOr404(c.params.id);
    const blocked = c.body.blocked === '1';
    run('UPDATE users SET blocked = ? WHERE id = ?', blocked ? 1 : 0, u.id);
    if (blocked) run("DELETE FROM sessions WHERE kind = 'app' AND subject = ?", u.id);
    audit(a.email, blocked ? 'user.block' : 'user.unblock', u.id);
    redirect(c.res, `/admin/users/${u.id}?done=${blocked ? 'blocked' : 'unblocked'}`);
});

// ── Журнал ────────────────────────────────────────────────────────

const ACTIONS: Record<string, string> = {
    'admin.login': 'Вход в админку',
    'beta.apply': 'Заявка на тест',
    'beta.approved': 'Пущен в бету',
    'beta.rejected': 'Заявка отклонена',
    'beta.waiting': 'Заявка возвращена в ожидание',
    'plan.grant': 'Выдана подписка',
    'plan.revoke': 'Отозван период',
    'user.create': 'Добавлен вручную',
    'user.edit': 'Изменён профиль',
    'user.profile': 'Заполнил профиль в приложении',
    'user.sessions.revoke': 'Завершены сеансы',
    'user.password': 'Задан пароль',
    'user.code': 'Выдан код входа вручную',
    'user.block': 'Заблокирован',
    'user.unblock': 'Разблокирован',
    'server.update': 'Запущено обновление сервера',
    'db.insert': 'Добавлена строка в базу',
    'db.update': 'Изменена строка в базе',
    'db.delete': 'Удалена строка из базы',
};

function auditTable(rows: ReturnType<typeof auditLog>, withUser: boolean) {
    return html`<div class="table-wrap"><table class="compact">
  <thead><tr><th>Когда</th><th>Кто</th><th>Что</th>${withUser ? html`<th>Пользователь</th>` : ''}<th>Подробности</th></tr></thead>
  <tbody>${rows.map((r) => html`<tr>
    <td title="${fmt(r.at)}">${fmt(r.at)}</td>
    <td class="muted">${r.actor === 'site' ? 'Сайт' : r.actor === 'app' ? 'Приложение' : r.actor}</td>
    <td>${ACTIONS[r.action] ?? r.action}</td>
    ${withUser ? html`<td>${r.user_id ? html`<a href="/admin/users/${r.user_id}">${r.email ?? r.user_id}</a>` : ''}</td>` : ''}
    <td class="muted">${r.details}</td>
  </tr>`)}</tbody>
</table></div>`;
}

admin.on('GET', '/admin/audit', (c) => {
    const a = requireAdmin(c);
    const body = html`<div class="head"><h1>Журнал</h1><span class="muted">последние 200 действий</span></div>${auditTable(auditLog(), true)}`;
    send(c.res, 200, page('Журнал', body, a, 'audit'));
});

export { send as sendHtml };
