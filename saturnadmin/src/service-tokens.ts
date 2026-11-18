import { all, db, one, run } from './db.ts';
import { randomToken, tokenHash } from './auth.ts';
import { HttpError } from './http.ts';

/**
 * Сервисные токены для интеграций (сервер сборки, синхронизация с внешними системами): не привязаны к сеансу
 * сотрудника, ограничены правом (read — только чтение, write — чтение и запись) и сроком, отзываются отдельно.
 * Токен действует от имени пользователя, который его выпустил, — с его правами в пространствах и проектах.
 * Хранится только хэш; сам токен показывается один раз.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS w_service_tokens (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    token_hash   TEXT NOT NULL UNIQUE,
    scope        TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at   INTEGER
);
CREATE INDEX IF NOT EXISTS w_service_tokens_user ON w_service_tokens(user_id);
`);

export const SERVICE_PREFIX = 'sat_';
export const SERVICE_SCOPES = ['read', 'write'] as const;
export type ServiceScope = (typeof SERVICE_SCOPES)[number];
const DAY = 86_400_000;
export const MAX_SERVICE_DAYS = 365;
const MAX_PER_USER = 20;

export interface ServiceToken { id: string; user_id: string; name: string; scope: ServiceScope; created_at: number; expires_at: number; last_used_at: number | null; revoked_at: number | null }

export function createServiceToken(userId: string, name: string, scope: ServiceScope, days: number) {
    const active = one<{ n: number }>('SELECT COUNT(*) AS n FROM w_service_tokens WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?', userId, Date.now())!.n;
    if (active >= MAX_PER_USER) throw new HttpError(400, `Не больше ${MAX_PER_USER} действующих токенов — отзовите ненужные`);
    const token = SERVICE_PREFIX + randomToken();
    const id = randomToken().slice(0, 16);
    const now = Date.now();
    run('INSERT INTO w_service_tokens (id, user_id, name, token_hash, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, userId, name, tokenHash(token), scope, now, now + days * DAY);
    return { id, token, name, scope, createdAt: now, expiresAt: now + days * DAY };
}

export function findServiceToken(token: string): ServiceToken | null {
    const t = one<ServiceToken>('SELECT id, user_id, name, scope, created_at, expires_at, last_used_at, revoked_at FROM w_service_tokens WHERE token_hash = ?', tokenHash(token));
    if (!t || t.revoked_at || t.expires_at < Date.now()) return null;
    if (!t.last_used_at || Date.now() - t.last_used_at > 60_000) run('UPDATE w_service_tokens SET last_used_at = ? WHERE id = ?', Date.now(), t.id);
    return t;
}

export const listServiceTokens = (userId: string) =>
    all<ServiceToken>('SELECT id, user_id, name, scope, created_at, expires_at, last_used_at, revoked_at FROM w_service_tokens WHERE user_id = ? ORDER BY created_at DESC', userId)
        .map((t) => ({ id: t.id, name: t.name, scope: t.scope, createdAt: t.created_at, expiresAt: t.expires_at, lastUsedAt: t.last_used_at, revokedAt: t.revoked_at }));

export const revokeServiceToken = (userId: string, id: string) =>
    run('UPDATE w_service_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL', Date.now(), id, userId).changes > 0;

/** Методы, которые сервисному токену доступны: данные рабочего пространства и файлы. Почта, секреты, ИИ, MCP и выпуск токенов — только сеанс. */
const SERVICE_PATHS = /^\/v1\/(w\/(items|bootstrap|changes|records|batch|pages|search|tasks|comments|files|trash|projects\/[^/]+\/activity)(\/|$)|f\/)/;

export function checkServiceAccess(t: ServiceToken, method: string, pathname: string) {
    if (!SERVICE_PATHS.test(pathname)) throw new HttpError(403, 'Этот метод недоступен сервисному токену', 'service_forbidden');
    if (t.scope === 'read' && method !== 'GET') throw new HttpError(403, 'Токен только для чтения', 'service_read_only');
}
