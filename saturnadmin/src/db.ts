import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { config } from './config.ts';

mkdirSync(config.dataDir, { recursive: true });

export const db = new DatabaseSync(join(config.dataDir, 'saturn.sqlite'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

// Все времена — миллисекунды Unix.
db.exec(`
CREATE TABLE IF NOT EXISTS users (
    id           TEXT PRIMARY KEY,
    email        TEXT NOT NULL UNIQUE,
    name         TEXT NOT NULL DEFAULT '',
    note         TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    verified_at  INTEGER,
    last_seen_at INTEGER,
    platform     TEXT NOT NULL DEFAULT '',
    app_version  TEXT NOT NULL DEFAULT '',
    os_version   TEXT NOT NULL DEFAULT '',
    blocked      INTEGER NOT NULL DEFAULT 0
);

-- Подписка — набор периодов. ends_at NULL — бессрочно. Продление — новый период с конца предыдущего.
CREATE TABLE IF NOT EXISTS entitlements (
    id         INTEGER PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan       TEXT NOT NULL,
    starts_at  INTEGER NOT NULL,
    ends_at    INTEGER,
    source     TEXT NOT NULL,
    note       TEXT NOT NULL DEFAULT '',
    granted_by TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER,
    revoked_by TEXT
);
CREATE INDEX IF NOT EXISTS entitlements_user ON entitlements(user_id);

-- Пароли пользователей, заведённых в админке (когда LDAP не настроен). Отдельно от users, чтобы хэш не попадал в выборки.
CREATE TABLE IF NOT EXISTS user_passwords (
    user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    hash       TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

-- kind = app (subject — users.id) или admin (subject — почта админа). Хранится только хэш токена.
CREATE TABLE IF NOT EXISTS sessions (
    token_hash   TEXT PRIMARY KEY,
    kind         TEXT NOT NULL,
    subject      TEXT NOT NULL,
    device       TEXT NOT NULL DEFAULT '',
    platform     TEXT NOT NULL DEFAULT '',
    csrf         TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    expires_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_subject ON sessions(kind, subject);

CREATE TABLE IF NOT EXISTS audit (
    id      INTEGER PRIMARY KEY,
    at      INTEGER NOT NULL,
    actor   TEXT NOT NULL,
    action  TEXT NOT NULL,
    user_id TEXT,
    details TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_user ON audit(user_id);
`);

/** Колонки, появившиеся после первого запуска: в старой базе их добавляем, в новой — тоже здесь. */
export function addColumn(table: string, column: string, def: string) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}
// Профиль, который человек заполняет при первом входе в приложение.
addColumn('users', 'nickname', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'onboarded_at', 'INTEGER');
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_nickname ON users(nickname) WHERE nickname != ''");

export const one = <T>(sql: string, ...params: SQLInputValue[]) => db.prepare(sql).get(...params) as T | undefined;
export const all = <T>(sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params) as T[];
export const run = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).run(...params);

export function tx<T>(fn: () => T): T {
    db.exec('BEGIN');
    try {
        const r = fn();
        db.exec('COMMIT');
        return r;
    } catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
}

/**
 * Переход со входа по письму (коды и ссылки) на LDAP и пароли — один раз, пока в базе есть таблица кодов.
 * Все прежние сеансы завершаются. Среди них были и сеансы ожидания: их владельцев в бету не пускали,
 * а проверки беты больше нет — по той же причине гасим токены тех, чью заявку не одобрили.
 * Таблица заявок (beta_requests) остаётся как архив, сервер её больше не читает.
 */
export function dropMailLogin() {
    const has = (table: string) => one("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table) !== undefined;
    if (!has('login_codes')) return;
    tx(() => {
        run('DELETE FROM sessions');
        if (has('beta_requests')) {
            const denied = all<{ id: string; email: string }>(
                "SELECT id, email FROM users WHERE id NOT IN (SELECT user_id FROM beta_requests WHERE status = 'approved')")
                .filter((u) => !config.adminEmails.includes(u.email));
            for (const table of ['w_mcp_tokens', 'w_service_tokens', 'w_oauth_clients'].filter(has)) {
                for (const u of denied) run(`DELETE FROM ${table} WHERE user_id = ?`, u.id);
            }
        }
        db.exec('DROP TABLE login_codes; DROP TABLE IF EXISTS login_links');
    });
}
dropMailLogin();
