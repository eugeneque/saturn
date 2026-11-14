import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-query-'));
process.env.ADMIN_EMAILS = 'boss@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

const server = createApp();
let base = '';
let boss = '';
let guest = '';

async function call(path: string, body?: object, auth = boss) {
    const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status, message: data.error });
    return data;
}

function signup(id: string, email: string, name: string) {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, name, Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
    return createSession('app', id, '', 'web');
}

const query = (sql: string, auth = boss) => call('/v1/w/query', { sql }, auth);

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    boss = signup('boss', 'boss@saturn.test', 'Босс');
    guest = signup('guest', 'guest@test.local', 'Гость');
});
after(() => server.close());

const doc = (blocks: object[]) => JSON.stringify({ blocks });

test('виджетные представления: задачи, страницы, участники, ключи проекта', async () => {
    await call('/v1/w/batch', { ops: [
        { kind: 'space', id: 's1', data: { name: 'Работа', icon: '💼', type: 'team' }, sort: 1 },
        { kind: 'folder', id: 'f1', data: { spaceId: 's1', parentId: null, name: 'Синетрон', type: 'project', code: 'SINT' }, sort: 1 },
        { kind: 'task', id: 't1', data: { type: 'defect', title: 'Починить вход', status: 'new', priority: 'high', done: false, spaceId: 's1', projectId: 'f1', assignee: 'boss', created: Date.now() }, sort: 1 },
        { kind: 'task', id: 't2', data: { type: 'task', title: 'Сверстать отчёт', status: 'done', done: true, spaceId: 's1', projectId: 'f1', created: Date.now() }, sort: 2 },
    ] });
    await call('/v1/w/pages/p1', { spaceId: 's1', title: 'План', content: doc([{ type: 'paragraph', data: { text: 'Привет' } }]) });

    const open = await query('SELECT count(*) AS n FROM tasks WHERE done = 0');
    assert.equal(open.rows[0].n, 1);

    const list = await query("SELECT (SELECT f.code FROM folders f WHERE f.id = t.project_id) || '-' || t.number AS key, status, priority FROM tasks t ORDER BY created");
    assert.deepEqual(list.rows.map((r: any) => r.key), ['SINT-1', 'SINT-2']);
    assert.equal(list.rows[0].status, 'new');
    assert.equal(list.rows[0].priority, 'high');

    const mine = await query("SELECT title FROM tasks t WHERE t.type = 'defect'");
    assert.deepEqual(mine.rows.map((r: any) => r.title), ['Починить вход']);

    const pages = await query('SELECT title, chars > 0 AS has_text FROM pages');
    assert.equal(pages.rows[0].title, 'План');
    assert.equal(pages.rows[0].has_text, 1);

    const who = await query('SELECT name FROM members ORDER BY name');
    assert.deepEqual(who.rows.map((r: any) => r.name), ['Босс']);

    const custom = await query("SELECT json_extract(data,'$.priority') AS p FROM tasks WHERE id = 't1'");
    assert.equal(custom.rows[0].p, 'high');
});

test('изоляция: у другого пользователя данных нет', async () => {
    const foreign = await query('SELECT count(*) AS n FROM tasks', guest);
    assert.equal(foreign.rows[0].n, 0);
    const pages = await query('SELECT count(*) AS n FROM pages', guest);
    assert.equal(pages.rows[0].n, 0);
    const members = await query('SELECT count(*) AS n FROM members', guest);
    assert.equal(members.rows[0].n, 1); // только он сам
});

test('защита: не-SELECT, несколько запросов, ATTACH и настоящие таблицы', async () => {
    await assert.rejects(query('DELETE FROM tasks'), /только запросы SELECT/i);
    await assert.rejects(query('SELECT 1; SELECT 2'), /один запрос/i);
    await assert.rejects(query("ATTACH DATABASE '/tmp/x' AS x"), /SELECT|недоступна/i);
    const shadow = await query('SELECT count(*) AS n FROM w_records');
    assert.equal(shadow.rows[0].n, 0);
    const secrets = await query('SELECT count(*) AS n FROM w_secrets');
    assert.equal(secrets.rows[0].n, 0);
    const self = await query('SELECT email FROM users');
    assert.deepEqual(self.rows.map((r: any) => r.email), ['boss@saturn.test']);
    await assert.rejects(query('PRAGMA table_info(tasks)'), /только запросы SELECT/i);
    await assert.rejects(query(''), /пустой запрос/i);
});

test('лимит строк и пустой результат', async () => {
    for (let i = 0; i < 5; i++) await call('/v1/w/records', { kind: 'task', id: 'many' + i, data: { type: 'task', title: 'Номер ' + i, status: 'todo', done: false, created: Date.now() } });
    const all = await query('SELECT title FROM tasks');
    assert.equal(all.rows.length, 7); // 2 + 5, лимит 200 не задет
    const limited = await query('SELECT title FROM tasks LIMIT 3');
    assert.equal(limited.rows.length, 3);
    const none = await query("SELECT * FROM tasks WHERE title = 'нет такой'");
    assert.deepEqual(none.rows, []);
    assert.deepEqual(none.columns, ['id', 'number', 'type', 'title', 'status', 'done', 'priority', 'due', 'start', 'assignee', 'creator', 'project_id', 'parent_id', 'space_id', 'page_id', 'tags', 'created', 'sort', 'updated', 'data']);
});

test('без входа запрос не выполняется', async () => {
    await assert.rejects(call('/v1/w/query', { sql: 'SELECT 1' }, ''), { status: 401 });
});

test('SQL видит только изолированный снимок без исходной базы и служебных данных', async () => {
    const databases = await query('SELECT name FROM pragma_database_list');
    assert.ok(databases.rows.every((r: any) => ['main', 'temp'].includes(r.name)));
    await assert.rejects(query('SELECT * FROM source.users'), /no such table/i);
    const self = await query('SELECT * FROM users');
    assert.deepEqual(self.columns, ['id', 'name', 'nickname', 'email']);
    await assert.rejects(query('WITH x AS (SELECT 1) DELETE FROM tasks'), /SQL/i);
});

test('внешний лимит не меняет строки SQL и вложенные LIMIT', async () => {
    const literal = await query("SELECT 'LIMIT 999; pragma' AS text");
    assert.equal(literal.rows[0].text, 'LIMIT 999; pragma');
    const numbers = 'WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<250)';
    for (const ending of ['', ' LIMIT -1', ' LIMIT 0, 250']) {
        const result = await query(`${numbers} SELECT x FROM n${ending}`);
        assert.equal(result.rows.length, 200);
        assert.equal(result.truncated, true);
    }
    const zero = await query('SELECT 1 LIMIT 0');
    assert.deepEqual(zero.rows, []);
    const exact = await query(`${numbers} SELECT x FROM n LIMIT 200`);
    assert.equal(exact.truncated, false);
    const nested = await query(`${numbers} SELECT (SELECT x FROM n LIMIT 1) AS first, x FROM n`);
    assert.equal(nested.rows.length, 200);
});

test('долгий SQL прерывается, пока сервер обслуживает другие запросы', { timeout: 12_000 }, async () => {
    const slow = assert.rejects(query('WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n) SELECT sum(x) FROM n'), /время выполнения/i);
    const fast = await query('SELECT 42 AS answer');
    assert.equal(fast.rows[0].answer, 42);
    await slow;
    assert.equal((await query('SELECT 7 AS answer')).rows[0].answer, 7);
});
