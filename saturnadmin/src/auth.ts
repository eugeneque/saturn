import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { config, isAdminEmail } from './config.ts';
import { one, run } from './db.ts';
import { HttpError, limit, str } from './http.ts';
import { ldapLogin, type Identity } from './ldap.ts';

export type Purpose = 'app' | 'admin';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** С LDAP сеанс короче: уволенный из каталога не должен оставаться в приложении до года. */
const SESSION_TTL: Record<Purpose, number> = { app: (config.ldap ? 30 : 365) * DAY, admin: 7 * DAY };

/** Секрет сервера: им подписываются короткоживущие ссылки на файлы. */
const secretPath = join(config.dataDir, 'secret');
if (!existsSync(secretPath)) writeFileSync(secretPath, randomBytes(32).toString('hex'), { mode: 0o600 });
const secret = readFileSync(secretPath, 'utf8').trim();

export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');

const MIN_PASSWORD = 8;
const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

async function hashPassword(password: string) {
    const salt = randomBytes(16);
    return `scrypt:${salt.toString('base64url')}:${(await scryptAsync(password.normalize('NFKC'), salt, 32)).toString('base64url')}`;
}

/** Для несуществующего пользователя считаем такой же хэш: по времени ответа нельзя узнать, есть ли аккаунт. */
async function passwordMatches(password: string, stored: string | undefined) {
    const [, salt, hash] = (stored ?? `scrypt:${'A'.repeat(22)}:${'A'.repeat(43)}`).split(':');
    const expected = Buffer.from(hash, 'base64url');
    const actual = await scryptAsync(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), expected.length);
    return timingSafeEqual(actual, expected) && stored !== undefined;
}

export function checkNewPassword(password: string) {
    if (password.length < MIN_PASSWORD) throw new HttpError(400, `Пароль — не короче ${MIN_PASSWORD} символов`);
}

/** Пароль, который задал админ. Прежние сеансы приложений завершаются. */
export async function setPassword(userId: string, password: string) {
    checkNewPassword(password);
    const hash = await hashPassword(password);
    run('INSERT INTO user_passwords (user_id, hash, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET hash = excluded.hash, updated_at = excluded.updated_at',
        userId, hash, Date.now());
    run("DELETE FROM sessions WHERE kind = 'app' AND subject = ?", userId);
}

export const hasPassword = (userId: string) => one('SELECT 1 FROM user_passwords WHERE user_id = ?', userId) !== undefined;

const sameSecret = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/**
 * Кто входит. Настроен LDAP — проверяет каталог, иначе — пароль, заданный в админке.
 * Администраторам из ADMIN_EMAILS в обоих случаях подходит ещё и ADMIN_PASSWORD.
 */
export async function authenticate(rawLogin: unknown, rawPassword: unknown, ip: string): Promise<Identity> {
    const login = str(rawLogin, 254).toLowerCase();
    // Пробелы по краям — часть пароля, поэтому не str().
    const password = typeof rawPassword === 'string' ? rawPassword : '';
    if (!login || !password || password.length > 1000) throw new HttpError(400, 'Введите логин и пароль');
    limit(`login:ip:${ip}`, 30, 10 * MIN);
    limit(`login:${ip}:${login}`, 10, 10 * MIN);
    if (config.adminPassword && isAdminEmail(login) && sameSecret(password, config.adminPassword)) return { email: login, name: '' };
    let found: Identity | null;
    if (config.ldap) {
        found = await ldapLogin(login, password);
    } else {
        const row = one<Identity & { hash: string }>(
            'SELECT u.email, u.name, p.hash FROM users u JOIN user_passwords p ON p.user_id = u.id WHERE u.email = ?', login);
        found = await passwordMatches(password, row?.hash) ? { email: row!.email, name: row!.name } : null;
    }
    if (!found) throw new HttpError(401, 'Неверный логин или пароль', 'bad_credentials');
    return found;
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
