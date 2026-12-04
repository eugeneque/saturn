import type { ServerResponse } from 'node:http';
import { config, isAdminEmail, secureCookies } from '../config.ts';
import { createSession, deleteSession, findSession, issueCode, requestCode, verifyCode } from '../auth.ts';
import { run } from '../db.ts';
import { cookies, email, HttpError, limit, redirect, Router, str, type Ctx } from '../http.ts';
import { approvedMail, sendMail } from '../mail.ts';
import {
    audit, auditLog, BETA_STATUSES, betaById, betaCounts, betaList, betaRequest, ensureUser, entitlements, getUser, grant, planStatus,
    PLANS, revoke, searchUsers, setBetaStatus, userByEmail, userSessions,
} from '../store.ts';
import { ago, betaChip, csrfField, day, durationOptions, fmt, html, page, planChip, platformName, type AdminView } from './html.ts';

export const admin = new Router();

const COOKIE = 'saturn_admin';

const send = (res: ServerResponse, status: number, body: string) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
};

/** Сообщения после действий: в адресе только код, текст — здесь. */
const FLASH: Record<string, string> = {
    approved: 'Заявка одобрена, письмо отправлено',
    rejected: 'Заявка отклонена',
    status: 'Статус беты изменён',
    granted: 'Подписка выдана',
    revoked: 'Период отозван',
    saved: 'Сохранено',
    sessions: 'Все сеансы завершены — приложение попросит войти заново',
    blocked: 'Пользователь заблокирован',
    unblocked: 'Пользователь разблокирован',
    created: 'Пользователь добавлен',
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
    return { email: s.subject, csrf: s.csrf, waiting: betaCounts().waiting };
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

const loginForm = (message = '') => html`
<div class="card login">
  <div class="brand big"><span class="dot"></span>Artifact Admin</div>
  ${message ? html`<p class="error">${message}</p>` : ''}
  <form method="post" action="/admin/login" class="stack">
    <label>Почта<input type="email" name="email" required autofocus autocomplete="email"></label>
    <button class="primary">Получить код</button>
  </form>
</div>`;

const codeForm = (to: string, message = '') => html`
<div class="card login">
  <div class="brand big"><span class="dot"></span>Artifact Admin</div>
  ${message ? html`<p class="error">${message}</p>` : html`<p class="muted">Если ${to} есть в списке админов, на неё пришёл код.</p>`}
  <form method="post" action="/admin/login/verify" class="stack">
    <input type="hidden" name="email" value="${to}">
    <label>Код из письма<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autofocus autocomplete="one-time-code"></label>
    <button class="primary">Войти</button>
  </form>
  <p><a href="/admin/login">Другая почта</a></p>
</div>`;

admin.on('GET', '/admin/login', (c) => send(c.res, 200, page('Вход', loginForm())));

admin.on('POST', '/admin/login', async (c) => {
    const e = email(c.body.email);
    limit(`admin-code:${c.ip}`, 10, 10 * 60_000);
    // Не-админу ничего не отправляем, но и не говорим об этом.
    if (isAdminEmail(e)) {
        try {
            await requestCode(e, 'admin');
        } catch (err) {
            if (!(err instanceof HttpError && err.status === 429)) throw err;
            return send(c.res, 200, page('Вход', codeForm(e, err.message)));
        }
    }
    send(c.res, 200, page('Вход', codeForm(e)));
});

admin.on('POST', '/admin/login/verify', (c) => {
    const e = email(c.body.email);
    limit(`admin-verify:${c.ip}`, 20, 10 * 60_000);
    try {
        if (!isAdminEmail(e)) throw new HttpError(400, 'Неверный код');
        verifyCode(e, 'admin', str(c.body.code, 10));
    } catch (err) {
        if (err instanceof HttpError) return send(c.res, 200, page('Вход', codeForm(e, err.message)));
        throw err;
    }
    setCookie(c.res, createSession('admin', e, str(c.req.headers['user-agent'], 100)), 7 * 86400);
    audit(e, 'admin.login', null);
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
    redirect(c.res, '/admin/requests');
});

// ── Заявки ────────────────────────────────────────────────────────

admin.on('GET', '/admin/requests', (c) => {
    const a = requireAdmin(c);
    const status = c.url.searchParams.get('status') ?? 'waiting';
    const counts = betaCounts();
    const rows = betaList(BETA_STATUSES[status] ? status : 'all');
    const tab = (key: string, label: string, n?: number) =>
        html`<a href="/admin/requests?status=${key}" class="${status === key ? 'active' : ''}">${label}${n !== undefined ? html` <span class="muted">${n}</span>` : ''}</a>`;

    const body = html`
<div class="head"><h1>Заявки на тестирование</h1></div>
<div class="tabs">${tab('waiting', 'Ждут', counts.waiting)}${tab('approved', 'Пущены', counts.approved)}${tab('rejected', 'Отклонены', counts.rejected)}${tab('all', 'Все')}</div>
${rows.length === 0
        ? html`<div class="empty">${status === 'waiting' ? 'Новых заявок нет.' : 'Пусто.'}</div>`
        : html`<div class="table-wrap"><table>
  <thead><tr><th>Кто</th><th>Чем занимается</th><th>Зачем Artifact</th><th>Платформа</th><th>Откуда</th><th>Когда</th><th></th></tr></thead>
  <tbody>${rows.map((r) => html`<tr>
    <td><a href="/admin/users/${r.user_id}">${r.email}</a>${r.name ? html`<div>${r.name}</div>` : ''}${r.contact ? html`<div class="muted">${r.contact}</div>` : ''}</td>
    <td class="comment">${r.occupation || html`<span class="muted">—</span>`}</td>
    <td class="comment">${r.comment || html`<span class="muted">—</span>`}</td>
    <td>${platformName(r.platform)}</td>
    <td>${r.source === 'site' ? 'Сайт' : r.source === 'app' ? 'Приложение' : 'Админка'}</td>
    <td title="${fmt(r.created_at)}">${ago(r.created_at)}</td>
    <td class="actions">${r.status === 'waiting'
            ? html`<form method="post" action="/admin/requests/${r.id}/approve" class="inline">${csrfField(a)}
            <select name="days" aria-label="Подписка при одобрении"><option value="none">Без Pro</option>${durationOptions(config.betaDays)}</select>
            <button class="primary">Пустить</button></form>
          <form method="post" action="/admin/requests/${r.id}/reject" class="inline">${csrfField(a)}<button data-confirm="Отклонить заявку ${r.email}?">Отклонить</button></form>`
            : html`${betaChip(r.status)} <span class="muted">${r.decided_by ?? ''} · ${ago(r.decided_at)}</span>`}</td>
  </tr>`)}</tbody>
</table></div>`}`;
    send(c.res, 200, page('Заявки', body, a, 'requests', flash(c)));
});

function requestUser(id: string) {
    const r = betaById(Number(id));
    if (!r) throw new HttpError(404, 'Заявка не найдена');
    return r;
}

admin.on('POST', '/admin/requests/:id/approve', async (c) => {
    const a = requireAdmin(c);
    const r = requestUser(c.params.id);
    setBetaStatus(r.user_id, 'approved', a.email);
    let until: number | null | undefined;
    if (c.body.days !== 'none') until = grant(r.user_id, { plan: 'pro', ...parseTerm(c.body), note: 'Бета', source: 'beta' }, a.email)?.until;
    await sendMail(approvedMail(r.email, until));
    redirect(c.res, '/admin/requests?done=approved');
});

admin.on('POST', '/admin/requests/:id/reject', (c) => {
    const a = requireAdmin(c);
    setBetaStatus(requestUser(c.params.id).user_id, 'rejected', a.email);
    redirect(c.res, '/admin/requests?done=rejected');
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
  <thead><tr><th>Пользователь</th><th>Подписка</th><th>Бета</th><th>Устройство</th><th>Был</th></tr></thead>
  <tbody>${rows.map((u) => html`<tr>
    <td><a href="/admin/users/${u.id}">${u.email}</a>${u.blocked ? html` <span class="chip chip-rejected">Заблокирован</span>` : ''}${u.name ? html`<div class="muted">${u.name}</div>` : ''}</td>
    <td>${planChip(planStatus(u.id))}</td>
    <td>${betaChip(u.beta)}</td>
    <td>${platformName(u.platform)}${u.app_version ? html` <span class="muted">${u.app_version}</span>` : ''}</td>
    <td title="${fmt(u.last_seen_at)}">${u.verified_at ? ago(u.last_seen_at) : html`<span class="muted">не входил</span>`}</td>
  </tr>`)}</tbody>
</table></div>`}
<details class="card add">
  <summary>Добавить пользователя вручную</summary>
  <p class="muted">Например, чтобы пустить человека без анкеты с сайта или выдать Pro заранее. Войти в приложение можно только тем, кого пустили в бету.</p>
  <form method="post" action="/admin/users" class="row">${csrfField(a)}
    <input type="email" name="email" placeholder="Почта" required aria-label="Почта">
    <input name="name" placeholder="Имя (необязательно)" aria-label="Имя">
    <label class="check"><input type="checkbox" name="approve" value="1" checked> Сразу пустить в бету</label>
    <button class="primary">Добавить</button>
  </form>
</details>`;
    send(c.res, 200, page('Пользователи', body, a, 'users', flash(c)));
});

admin.on('POST', '/admin/users', async (c) => {
    const a = requireAdmin(c);
    const e = email(c.body.email);
    const existed = userByEmail(e);
    const u = ensureUser(e, str(c.body.name, 100));
    if (!existed) audit(a.email, 'user.create', u.id);
    if (c.body.approve === '1' && betaRequest(u.id)?.status !== 'approved') {
        setBetaStatus(u.id, 'approved', a.email);
        await sendMail(approvedMail(u.email, planStatus(u.id)?.until));
    }
    redirect(c.res, `/admin/users/${u.id}${existed ? '' : '?done=created'}`);
});

admin.on('GET', '/admin/users/:id', (c) => {
    const a = requireAdmin(c);
    const u = userOr404(c.params.id);
    const beta = betaRequest(u.id);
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
    const betaButton = (s: string, label: string) =>
        beta?.status === s ? '' : html`<form method="post" action="/admin/users/${u.id}/beta" class="inline">${csrfField(a)}<input type="hidden" name="status" value="${s}"><button>${label}</button></form>`;

    const body = html`
<div class="head">
  <div><a href="/admin/users" class="muted">← Пользователи</a><h1>${u.name || u.email}</h1><div class="muted">${u.nickname ? `@${u.nickname} · ` : ''}${u.name ? u.email : ''}</div></div>
  <div class="chips">${planChip(status)} ${betaChip(beta?.status)} ${u.blocked ? html`<span class="chip chip-rejected">Заблокирован</span>` : ''}</div>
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
      <dt>Почта подтверждена</dt><dd>${u.verified_at ? fmt(u.verified_at) : 'нет — ещё не входил'}</dd>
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
    <h2>Бета</h2>
    ${beta
        ? html`<p>${betaChip(beta.status)} <span class="muted">заявка ${ago(beta.created_at)} · ${beta.source === 'site' ? 'с сайта' : beta.source === 'app' ? 'из приложения' : 'из админки'}${beta.decided_by ? html` · решил ${beta.decided_by}` : ''}</span></p>
      <dl>
        ${beta.occupation ? html`<dt>Чем занимается</dt><dd>${beta.occupation}</dd>` : ''}
        ${beta.contact ? html`<dt>Связь</dt><dd>${beta.contact}</dd>` : ''}
        ${beta.platform ? html`<dt>Платформа</dt><dd>${platformName(beta.platform)}</dd>` : ''}
        ${beta.consent_at ? html`<dt>Согласие на ПДн</dt><dd>${fmt(beta.consent_at)}</dd>` : ''}
      </dl>
      ${beta.comment ? html`<blockquote>${beta.comment}</blockquote>` : ''}`
        : html`<p class="muted">Заявки нет.</p>`}
    <div class="row">${betaButton('approved', 'Пустить')}${betaButton('rejected', 'Отклонить')}${beta ? betaButton('waiting', 'Вернуть в ожидание') : ''}</div>
  </section>

  <section class="card">
    <h2>Устройства</h2>
    ${sessions.length
        ? html`<ul class="plain">${sessions.map((s) => html`<li>${s.device || 'Устройство'} · ${platformName(s.platform)} <span class="muted">вход ${day(s.created_at)}, активен ${ago(s.last_used_at)}</span></li>`)}</ul>
      <form method="post" action="/admin/users/${u.id}/sessions/revoke">${csrfField(a)}<button data-confirm="Завершить все сеансы пользователя?">Завершить все сеансы</button></form>`
        : html`<p class="muted">Нет активных входов.</p>`}
    <hr>
    <form method="post" action="/admin/users/${u.id}/code" class="stack">${csrfField(a)}
      <p class="muted">Письма не доходят (почтовый сервер получателя отклоняет их)? Выдайте код входа и передайте его человеку сами — он вводится в поле «Код из письма». Действует 10 минут, прежний код перестаёт работать.</p>
      <div><button data-confirm="Выдать код входа для ${u.email}? Любой, у кого он окажется, войдёт в этот аккаунт.">Выдать код входа</button></div>
    </form>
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

admin.on('POST', '/admin/users/:id/beta', async (c) => {
    const a = requireAdmin(c);
    const u = userOr404(c.params.id);
    const status = str(c.body.status, 20);
    const was = betaRequest(u.id)?.status;
    setBetaStatus(u.id, status, a.email);
    if (status === 'approved' && was !== 'approved') await sendMail(approvedMail(u.email, planStatus(u.id)?.until));
    redirect(c.res, `/admin/users/${u.id}?done=status`);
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

/** Запасной вход, когда почта получателя отвергает наши письма: код показывается один раз и не отправляется. */
admin.on('POST', '/admin/users/:id/code', (c) => {
    const a = requireAdmin(c);
    const u = userOr404(c.params.id);
    if (u.blocked) throw new HttpError(409, 'Пользователь заблокирован — сначала разблокируйте');
    const code = issueCode(u.email, 'app', true);
    audit(a.email, 'user.code', u.id);
    const body = html`
<div class="head"><div><a href="/admin/users/${u.id}" class="muted">← ${u.email}</a><h1>Код входа</h1></div></div>
<section class="card">
  <p class="big-status"><code>${code}</code></p>
  <p>Передайте код ${u.email} — его вводят в поле «Код из письма» на экране входа или приглашения. Код действует 10 минут, после входа гаснет. Страница больше его не покажет.</p>
</section>`;
    send(c.res, 200, page('Код входа', body, a, 'users'));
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
    'user.code': 'Выдан код входа вручную',
    'user.block': 'Заблокирован',
    'user.unblock': 'Разблокирован',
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
