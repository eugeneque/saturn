import { randomBytes } from 'node:crypto';
import { all, one, run, tx } from './db.ts';
import { HttpError } from './http.ts';

export const PLANS: Record<string, string> = { pro: 'Pro' };
export const BETA_STATUSES: Record<string, string> = { waiting: 'Ждёт', approved: 'Пущен', rejected: 'Отклонён' };
const DAY = 24 * 3600_000;

export interface User {
    id: string;
    email: string;
    name: string;
    note: string;
    created_at: number;
    verified_at: number | null;
    last_seen_at: number | null;
    platform: string;
    app_version: string;
    os_version: string;
    blocked: number;
    nickname: string;
    onboarded_at: number | null;
}

export interface BetaRequest {
    id: number;
    user_id: string;
    status: string;
    source: string;
    platform: string;
    comment: string;
    occupation: string;
    contact: string;
    consent_at: number | null;
    created_at: number;
    decided_at: number | null;
    decided_by: string | null;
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

// ── Бета ──────────────────────────────────────────────────────────

export const betaRequest = (userId: string) => one<BetaRequest>('SELECT * FROM beta_requests WHERE user_id = ?', userId);

export interface BetaForm { source: string; platform: string; comment: string; occupation?: string; contact?: string; consent?: boolean }

/** Повторная заявка ничего не сбрасывает: решение уже принятой остаётся, у ждущей обновляются заполненные поля анкеты. */
export function applyBeta(userId: string, f: BetaForm) {
    const existing = betaRequest(userId);
    const consentAt = f.consent ? Date.now() : null;
    if (existing) {
        if (existing.status === 'waiting') {
            run(`UPDATE beta_requests SET comment = COALESCE(NULLIF(?, ''), comment), occupation = COALESCE(NULLIF(?, ''), occupation),
                    contact = COALESCE(NULLIF(?, ''), contact), platform = COALESCE(NULLIF(?, ''), platform), consent_at = COALESCE(consent_at, ?)
                 WHERE id = ?`,
                f.comment, f.occupation ?? '', f.contact ?? '', f.platform, consentAt, existing.id);
        }
        return betaRequest(userId)!;
    }
    run('INSERT INTO beta_requests (user_id, status, source, platform, comment, occupation, contact, consent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        userId, 'waiting', f.source, f.platform, f.comment, f.occupation ?? '', f.contact ?? '', consentAt, Date.now());
    audit(f.source, 'beta.apply', userId, f.platform);
    return betaRequest(userId)!;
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

export function setBetaStatus(userId: string, status: string, actor: string) {
    if (!BETA_STATUSES[status]) throw new HttpError(400, 'Неизвестный статус');
    if (!betaRequest(userId)) run('INSERT INTO beta_requests (user_id, status, source, created_at) VALUES (?, ?, ?, ?)', userId, 'waiting', 'admin', Date.now());
    run('UPDATE beta_requests SET status = ?, decided_at = ?, decided_by = ? WHERE user_id = ?',
        status, status === 'waiting' ? null : Date.now(), status === 'waiting' ? null : actor, userId);
    audit(actor, `beta.${status}`, userId);
}

export const betaById = (id: number) =>
    one<BetaRequest & { email: string }>('SELECT b.*, u.email FROM beta_requests b JOIN users u ON u.id = b.user_id WHERE b.id = ?', id);

export function betaCounts() {
    const counts: Record<string, number> = { waiting: 0, approved: 0, rejected: 0 };
    for (const r of all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM beta_requests GROUP BY status')) counts[r.status] = r.n;
    return counts;
}

export function betaList(status: string) {
    return all<BetaRequest & { email: string; name: string }>(
        `SELECT b.*, u.email, u.name FROM beta_requests b JOIN users u ON u.id = b.user_id
         ${status === 'all' ? '' : 'WHERE b.status = ?'} ORDER BY b.created_at ${status === 'waiting' ? 'ASC' : 'DESC'} LIMIT 500`,
        ...(status === 'all' ? [] : [status]),
    );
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
    return all<User & { beta: string | null }>(
        `SELECT u.*, b.status AS beta FROM users u LEFT JOIN beta_requests b ON b.user_id = u.id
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
