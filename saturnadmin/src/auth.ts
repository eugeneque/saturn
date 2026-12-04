import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';
import { one, run } from './db.ts';
import { HttpError } from './http.ts';
import { codeMail, sendMail } from './mail.ts';

export type Purpose = 'app' | 'admin';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const CODE_TTL = 10 * MIN;
const RESEND_AFTER = MIN;
const MAX_ATTEMPTS = 5;
const SESSION_TTL: Record<Purpose, number> = { app: 365 * DAY, admin: 7 * DAY };

/** Секрет для хэшей кодов: при утечке базы 6 цифр не перебрать без него. */
const secretPath = join(config.dataDir, 'secret');
if (!existsSync(secretPath)) writeFileSync(secretPath, randomBytes(32).toString('hex'), { mode: 0o600 });
const secret = readFileSync(secretPath, 'utf8').trim();

const codeHash = (email: string, code: string) => createHmac('sha256', secret).update(`${email}:${code}`).digest('hex');
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');

export async function requestCode(email: string, purpose: Purpose) {
    await sendMail(codeMail(email, issueCode(email, purpose), purpose === 'admin'));
}

/** Новый код вместо старого. Письмо отправляет вызывающий: приложению в нём нужна ещё и ссылка. */
export function issueCode(email: string, purpose: Purpose, force = false) {
    const now = Date.now();
    const prev = one<{ sent_at: number }>('SELECT sent_at FROM login_codes WHERE email = ? AND purpose = ?', email, purpose);
    if (!force && prev && now - prev.sent_at < RESEND_AFTER) throw new HttpError(429, 'Код уже отправлен — новый можно запросить через минуту');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    run(
        `INSERT INTO login_codes (email, purpose, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, ?, 0, ?)
         ON CONFLICT (email, purpose) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`,
        email, purpose, codeHash(email, code), now + CODE_TTL, now,
    );
    return code;
}

/** Бросает HttpError, если код не подошёл; удачный код сразу гасится. */
export function verifyCode(email: string, purpose: Purpose, code: string) {
    const row = one<{ code_hash: string; expires_at: number; attempts: number }>(
        'SELECT code_hash, expires_at, attempts FROM login_codes WHERE email = ? AND purpose = ?', email, purpose,
    );
    if (!row || row.expires_at < Date.now()) throw new HttpError(400, 'Код устарел — запросите новый');
    if (row.attempts >= MAX_ATTEMPTS) {
        run('DELETE FROM login_codes WHERE email = ? AND purpose = ?', email, purpose);
        throw new HttpError(429, 'Слишком много попыток — запросите новый код');
    }
    const ok = /^\d{6}$/.test(code) && timingSafeEqual(Buffer.from(codeHash(email, code)), Buffer.from(row.code_hash));
    if (!ok) {
        run('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ? AND purpose = ?', email, purpose);
        throw new HttpError(400, 'Неверный код');
    }
    run('DELETE FROM login_codes WHERE email = ? AND purpose = ?', email, purpose);
    // Вошли по коду — ссылка из того же письма больше не нужна.
    if (purpose === 'app') run('DELETE FROM login_links WHERE email = ?', email);
}

export interface LoginLink {
    email: string;
    device: string;
    expires_at: number;
    approved_at: number | null;
}

/**
 * Вход кнопкой в письме. `link` уходит в письмо, `poll` — приложению: оно опрашивает сервер,
 * пока человек не подтвердит вход по ссылке (на этом же Mac или на телефоне). Ожидающий вход на почту — один.
 */
export function createLoginLink(email: string, device: string, platform: string) {
    const link = randomToken();
    const poll = randomToken();
    const now = Date.now();
    run('DELETE FROM login_links WHERE email = ? OR expires_at < ?', email, now);
    run(
        'INSERT INTO login_links (link_hash, poll_hash, email, device, platform, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        tokenHash(link), tokenHash(poll), email, device, platform, now, now + CODE_TTL,
    );
    return { link, poll };
}

export function findLoginLink(link: string) {
    const row = one<LoginLink>('SELECT email, device, expires_at, approved_at FROM login_links WHERE link_hash = ?', tokenHash(link));
    return row && row.expires_at > Date.now() ? row : null;
}

/** Нажали «Войти» на странице из письма. Подтверждённому входу даём ещё минуту, чтобы приложение успело его забрать. */
export function approveLoginLink(link: string) {
    const now = Date.now();
    return run(
        'UPDATE login_links SET approved_at = ?, expires_at = MAX(expires_at, ?) WHERE link_hash = ? AND expires_at > ?',
        now, now + MIN, tokenHash(link), now,
    ).changes > 0;
}

/** Почта, если вход подтвердили (запись сразу гасится), null — ещё ждём. */
export function takeLoginLink(poll: string) {
    const row = one<LoginLink>('SELECT email, device, expires_at, approved_at FROM login_links WHERE poll_hash = ?', tokenHash(poll));
    if (!row || row.expires_at < Date.now()) throw new HttpError(410, 'Ссылка из письма устарела — запросите вход заново', 'login_expired');
    if (!row.approved_at) return null;
    run('DELETE FROM login_links WHERE poll_hash = ?', tokenHash(poll));
    run("DELETE FROM login_codes WHERE email = ? AND purpose = 'app'", row.email);
    return row.email;
}

export interface Session {
    token_hash: string;
    kind: Purpose;
    subject: string;
    device: string;
    platform: string;
    csrf: string;
    created_at: number;
    last_used_at: number;
    expires_at: number;
}

export function createSession(kind: Purpose, subject: string, device = '', platform = '') {
    const token = randomToken();
    const now = Date.now();
    run(
        'INSERT INTO sessions (token_hash, kind, subject, device, platform, csrf, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        tokenHash(token), kind, subject, device, platform, randomToken(), now, now, now + SESSION_TTL[kind],
    );
    return token;
}

export function findSession(token: string | undefined, kind: Purpose) {
    if (!token) return null;
    const s = one<Session>('SELECT * FROM sessions WHERE token_hash = ? AND kind = ?', tokenHash(token), kind);
    const now = Date.now();
    if (!s || s.expires_at < now) return null;
    if (now - s.last_used_at > MIN) run('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?', now, s.token_hash);
    return s;
}

export const deleteSession = (token: string) => run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token));

export function bearer(header: string | undefined) {
    return header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
}

/** Подпись короткоживущих ссылок на файлы: HMAC от секрета сервера. */
export const signValue = (value: string) => createHmac('sha256', secret).update('sig:' + value).digest('base64url').slice(0, 32);
