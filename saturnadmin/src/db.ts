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

-- Одна заявка на пользователя: waiting → approved | rejected.
CREATE TABLE IF NOT EXISTS beta_requests (
    id         INTEGER PRIMARY KEY,
    user_id    TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    status     TEXT NOT NULL DEFAULT 'waiting',
    source     TEXT NOT NULL DEFAULT '',
    platform   TEXT NOT NULL DEFAULT '',
    comment    TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    decided_at INTEGER,
    decided_by TEXT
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

CREATE TABLE IF NOT EXISTS login_codes (
    email      TEXT NOT NULL,
    purpose    TEXT NOT NULL,
    code_hash  TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0,
    sent_at    INTEGER NOT NULL,
    PRIMARY KEY (email, purpose)
);

-- Вход кнопкой в письме: ссылка уходит на почту, секрет опроса остаётся у приложения. Храним только хэши.
CREATE TABLE IF NOT EXISTS login_links (
    link_hash   TEXT PRIMARY KEY,
    poll_hash   TEXT NOT NULL UNIQUE,
    email       TEXT NOT NULL,
    device      TEXT NOT NULL DEFAULT '',
    platform    TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL,
    approved_at INTEGER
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
// Анкета с сайта: чем занимается, как связаться, согласие на обработку данных.
addColumn('beta_requests', 'occupation', "TEXT NOT NULL DEFAULT ''");
addColumn('beta_requests', 'contact', "TEXT NOT NULL DEFAULT ''");
addColumn('beta_requests', 'consent_at', 'INTEGER');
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
