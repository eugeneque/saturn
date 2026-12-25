import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'saturn-migrate-'));
process.env.DATA_DIR = dir;
process.env.ADMIN_EMAILS = 'boss@saturn.test';

// База прежней версии: вход по письму и закрытая бета.
const old = new DatabaseSync(join(dir, 'saturn.sqlite'));
old.exec(`
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
    verified_at INTEGER, last_seen_at INTEGER, platform TEXT NOT NULL DEFAULT '', app_version TEXT NOT NULL DEFAULT '', os_version TEXT NOT NULL DEFAULT '', blocked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE beta_requests (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, status TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE login_codes (email TEXT, purpose TEXT);
CREATE TABLE login_links (link_hash TEXT);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT NOT NULL, device TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT '',
    csrf TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE w_mcp_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL);
INSERT INTO users (id, email, created_at) VALUES ('ok', 'ok@saturn.test', 1), ('no', 'no@saturn.test', 1), ('boss', 'boss@saturn.test', 1);
INSERT INTO beta_requests (user_id, status, created_at) VALUES ('ok', 'approved', 1), ('no', 'rejected', 1);
INSERT INTO sessions (token_hash, kind, subject, created_at, last_used_at, expires_at) VALUES ('s1', 'app', 'ok', 1, 1, 9e15), ('s2', 'app', 'no', 1, 1, 9e15);
INSERT INTO w_mcp_tokens VALUES ('t1', 'ok', 1), ('t2', 'no', 1), ('t3', 'boss', 1);
`);
old.close();

const { all, dropMailLogin, one, run } = await import('../src/db.ts');

test('старая база: сеансы и токены недопущенных погашены, пользователи и заявки на месте', () => {
    assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM users')!.n, 3);
    assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM beta_requests')!.n, 2);
    assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM sessions')!.n, 0);
    assert.deepEqual(all<{ user_id: string }>('SELECT user_id FROM w_mcp_tokens ORDER BY user_id').map((r) => r.user_id), ['boss', 'ok']);
    assert.deepEqual(all("SELECT name FROM sqlite_master WHERE name LIKE 'login_%'"), []);

    // Повторный запуск новые сеансы не трогает.
    run("INSERT INTO sessions (token_hash, kind, subject, created_at, last_used_at, expires_at) VALUES ('new', 'app', 'ok', 1, 1, 1)");
    dropMailLogin();
    assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM sessions')!.n, 1);
});
