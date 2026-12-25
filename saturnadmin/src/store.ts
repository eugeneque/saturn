import { randomBytes } from 'node:crypto';
import { all, one, run, tx } from './db.ts';
import { HttpError } from './http.ts';

export const PLANS: Record<string, string> = { pro: 'Pro' };
const DAY = 24 * 3600_000;

export interface User {
    id: string;
    email: string;
    name: string;
    note: string;
    created_at: number;
    /** Первый вход. */
    verified_at: number | null;
    last_seen_at: number | null;
    platform: string;
    app_version: string;
    os_version: string;
    blocked: number;
    nickname: string;
    onboarded_at: number | null;
}

export interface Entitlement {
    id: number;
    user_id: string;
    plan: string;
    starts_at: number;
    ends_at: number | null;
    source: string;
    note: string;
    granted_by: string;
    created_at: number;
    revoked_at: number | null;
    revoked_by: string | null;
}

export interface PlanStatus { plan: string; until: number | null }

export const audit = (actor: string, action: string, userId: string | null, details = '') =>
    run('INSERT INTO audit (at, actor, action, user_id, details) VALUES (?, ?, ?, ?, ?)', Date.now(), actor, action, userId, details);

export const getUser = (id: string) => one<User>('SELECT * FROM users WHERE id = ?', id);
export const userByEmail = (email: string) => one<User>('SELECT * FROM users WHERE email = ?', email);

export function ensureUser(email: string, name = '') {
    const existing = userByEmail(email);
    if (existing && name && !existing.name) run('UPDATE users SET name = ? WHERE id = ?', name, existing.id);
    if (existing) return getUser(existing.id)!;
    const id = 'u_' + randomBytes(9).toString('base64url');
    run('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)', id, email, name, Date.now());
    return getUser(id)!;
}

export function touchUser(id: string, info: { platform?: string; appVersion?: string; osVersion?: string }, verified = false) {
    const now = Date.now();
    run(
        `UPDATE users SET last_seen_at = ?,
            platform = COALESCE(NULLIF(?, ''), platform), app_version = COALESCE(NULLIF(?, ''), app_version), os_version = COALESCE(NULLIF(?, ''), os_version),
            verified_at = CASE WHEN ? THEN COALESCE(verified_at, ?) ELSE verified_at END
         WHERE id = ?`,
        now, info.platform ?? '', info.appVersion ?? '', info.osVersion ?? '', verified ? 1 : 0, now, id,
    );
}

/** Никнейм: латиница, цифры, точка и подчёркивание, 3–24 символа; уникален без учёта регистра (храним в нижнем). */
export function setProfile(userId: string, f: { name: string; nickname: string }) {
    const nick = f.nickname.replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_.]{3,24}$/.test(nick)) throw new HttpError(400, 'Никнейм — 3–24 символа: латиница, цифры, точка или подчёркивание', 'nickname_invalid');
    const taken = one<{ id: string }>('SELECT id FROM users WHERE nickname = ? AND id != ?', nick, userId);
    if (taken) throw new HttpError(409, `@${nick} уже занят — попробуйте другой`, 'nickname_taken');
    const before = getUser(userId)!;
    run('UPDATE users SET name = COALESCE(NULLIF(?, \'\'), name), nickname = ?, onboarded_at = COALESCE(onboarded_at, ?) WHERE id = ?', f.name, nick, Date.now(), userId);
    if (before.nickname !== nick || (f.name && before.name !== f.name)) audit('app', 'user.profile', userId, `@${nick}${f.name ? ' · ' + f.name : ''}`);
    return getUser(userId)!;
}

// ── Подписки ──────────────────────────────────────────────────────

export const entitlements = (userId: string) =>
    all<Entitlement>('SELECT * FROM entitlements WHERE user_id = ? ORDER BY starts_at DESC, id DESC', userId);

/**
 * Текущая подписка: идём по периодам от «сейчас», склеивая те, что стыкуются или пересекаются.
 * Так «Pro до 1 марта» + продление на месяц дают «Pro до 1 апреля». Разрыв обрывает цепочку.
 */
export function planStatus(userId: string, at = Date.now()): PlanStatus | null {
    const rows = all<Entitlement>(
        'SELECT * FROM entitlements WHERE user_id = ? AND revoked_at IS NULL AND (ends_at IS NULL OR ends_at > ?) ORDER BY starts_at',
        userId, at,
    );
    let cursor = at;
    let plan: string | null = null;
    for (const r of rows) {
        if (r.starts_at > cursor) break;
        plan = r.plan;
        if (r.ends_at === null) return { plan, until: null };
        cursor = Math.max(cursor, r.ends_at);
    }
    return plan ? { plan, until: cursor } : null;
}

/** days = null — бессрочно. Новый срок встаёт в конец текущего, т.е. «выдать» на действующей подписке = продлить. */
export function grant(userId: string, f: { plan: string; days: number | null; until?: number; note: string; source: string }, actor: string) {
    if (!PLANS[f.plan]) throw new HttpError(400, 'Неизвестный план');
    const now = Date.now();
    let start = now;
    let end: number | null;
    if (f.until !== undefined) {
        if (f.until <= now) throw new HttpError(400, 'Дата окончания уже прошла');
        end = f.until;
    } else if (f.days === null) {
        end = null;
    } else {
        if (!(f.days > 0)) throw new HttpError(400, 'Укажите срок');
        const current = planStatus(userId, now);
        if (current?.until) start = current.until;
        end = start + f.days * DAY;
    }
    return tx(() => {
        run('INSERT INTO entitlements (user_id, plan, starts_at, ends_at, source, note, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            userId, f.plan, start, end, f.source, f.note, actor, now);
        audit(actor, 'plan.grant', userId, `${f.plan} ${end === null ? 'бессрочно' : 'до ' + new Date(end).toISOString().slice(0, 10)}${f.note ? ' · ' + f.note : ''}`);
        return planStatus(userId);
    });
}

export function revoke(entitlementId: number, actor: string) {
    const e = one<Entitlement>('SELECT * FROM entitlements WHERE id = ?', entitlementId);
    if (!e) throw new HttpError(404, 'Период не найден');
    if (e.revoked_at) return e;
    run('UPDATE entitlements SET revoked_at = ?, revoked_by = ? WHERE id = ?', Date.now(), actor, entitlementId);
    audit(actor, 'plan.revoke', e.user_id, `#${e.id} ${e.plan}`);
    return e;
}

// ── Списки для админки ────────────────────────────────────────────

export function searchUsers(q: string) {
    const like = `%${q.replace(/[%_]/g, (c) => '\\' + c)}%`;
    return all<User>(
        `SELECT u.* FROM users u
         WHERE ? = '' OR u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR u.id = ?
         ORDER BY COALESCE(u.last_seen_at, u.created_at) DESC LIMIT 300`,
        q, like, like, q,
    );
}

export const userSessions = (userId: string) =>
    all<{ token_hash: string; device: string; platform: string; created_at: number; last_used_at: number }>(
        "SELECT token_hash, device, platform, created_at, last_used_at FROM sessions WHERE kind = 'app' AND subject = ? AND expires_at > ? ORDER BY last_used_at DESC",
        userId, Date.now(),
    );

export const auditLog = (userId?: string, limitRows = 200) =>
    all<{ id: number; at: number; actor: string; action: string; user_id: string | null; details: string; email: string | null }>(
        `SELECT a.*, u.email FROM audit a LEFT JOIN users u ON u.id = a.user_id ${userId ? 'WHERE a.user_id = ?' : ''} ORDER BY a.id DESC LIMIT ?`,
        ...(userId ? [userId, limitRows] : [limitRows]),
    );
