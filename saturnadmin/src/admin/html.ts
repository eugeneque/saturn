import { config } from '../config.ts';
import { BETA_STATUSES, PLANS, type PlanStatus } from '../store.ts';

/** Уже готовый HTML — вставляется как есть. Всё остальное в шаблоне экранируется. */
export class Safe {
    value: string;
    constructor(value: string) {
        this.value = value;
    }
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

function render(v: unknown): string {
    if (v instanceof Safe) return v.value;
    if (Array.isArray(v)) return v.map(render).join('');
    if (v === null || v === undefined || v === false) return '';
    return esc(String(v));
}

export function html(strings: TemplateStringsArray, ...vals: unknown[]) {
    let out = strings[0];
    vals.forEach((v, i) => (out += render(v) + strings[i + 1]));
    return new Safe(out);
}

// ── Форматирование ────────────────────────────────────────────────

const dateTime = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: config.timeZone });
const dateOnly = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: config.timeZone });

// «28 окт. 2026 г.» → «28 окт. 2026»: в таблицах «г.» только шумит.
export const fmt = (ms: number | null | undefined) => (ms ? dateTime.format(ms).replace(' г.', '') : '—');
export const day = (ms: number | null | undefined) => (ms ? dateOnly.format(ms).replace(' г.', '') : '—');

export function ago(ms: number | null | undefined) {
    if (!ms) return '—';
    const s = (Date.now() - ms) / 1000;
    if (s < 60) return 'только что';
    if (s < 3600) return `${Math.floor(s / 60)} мин назад`;
    if (s < 86400) return `${Math.floor(s / 3600)} ч назад`;
    if (s < 7 * 86400) return `${Math.floor(s / 86400)} дн назад`;
    return day(ms);
}

export function planText(p: PlanStatus | null) {
    if (!p) return 'Free';
    return `${PLANS[p.plan] ?? p.plan} ${p.until === null ? 'бессрочно' : 'до ' + day(p.until)}`;
}

export const planChip = (p: PlanStatus | null) => html`<span class="chip ${p ? 'chip-accent' : ''}">${planText(p)}</span>`;
export const betaChip = (status: string | null | undefined) =>
    status ? html`<span class="chip chip-${status}">${BETA_STATUSES[status] ?? status}</span>` : html`<span class="muted">—</span>`;

const PLATFORM_NAMES: Record<string, string> = { macos: 'macOS', ios: 'iOS', android: 'Android', windows: 'Windows', web: 'Веб' };
export const platformName = (p: string) => PLATFORM_NAMES[p] ?? (p || '—');

/** Варианты срока в формах выдачи. Значение — дни или forever. */
export function durationOptions(selected: number | 'forever') {
    const opts: [string, string][] = [['7', '7 дней'], ['30', '30 дней'], ['90', '90 дней'], ['180', '180 дней'], ['365', 'Год'], ['forever', 'Бессрочно']];
    if (typeof selected === 'number' && !opts.some(([v]) => v === String(selected))) opts.unshift([String(selected), `${selected} дн`]);
    return opts.map(([v, label]) => html`<option value="${v}" ${v === String(selected) ? new Safe('selected') : ''}>${label}</option>`);
}

// ── Каркас страницы ───────────────────────────────────────────────

export interface AdminView { email: string; csrf: string; waiting: number }
export const csrfField = (a: AdminView) => html`<input type="hidden" name="_csrf" value="${a.csrf}">`;

export function page(title: string, body: Safe, a?: AdminView, active = '', flash = '') {
    const nav = (href: string, key: string, label: string, badge?: number) =>
        html`<a href="${href}" class="${active === key ? 'active' : ''}">${label}${badge ? html`<span class="badge">${badge}</span>` : ''}</a>`;
    return html`<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} · Artifact Admin</title>
<link rel="stylesheet" href="/admin/assets/admin.css">
<script src="/admin/assets/admin.js" defer></script>
</head>
<body>
${a
        ? html`<header class="top">
  <a class="brand" href="/admin"><span class="dot"></span>Artifact Admin</a>
  <nav>${nav('/admin/requests', 'requests', 'Заявки', a.waiting)}${nav('/admin/users', 'users', 'Пользователи')}${nav('/admin/audit', 'audit', 'Журнал')}${nav('/admin/db', 'db', 'База данных')}</nav>
  <form method="post" action="/admin/logout" class="who">${csrfField(a)}<span class="muted">${a.email}</span><button class="link">Выйти</button></form>
</header>`
        : ''}
<main class="${a ? '' : 'narrow'}">
${flash ? html`<div class="flash">${flash}</div>` : ''}
${body}
</main>
</body>
</html>`.value;
}
