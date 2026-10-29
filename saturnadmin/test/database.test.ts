import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturndb-'));
process.env.ADMIN_EMAILS = 'boss@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { outbox } = await import('../src/mail.ts');

const server = createApp();
let base = '';
let token = '';
let cookie = '';
let csrf = '';

const code = () => outbox.at(-1)!.subject.slice(0, 6);
const post = (path: string, body: object, auth = token) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` }, body: JSON.stringify(body) }).then((r) => r.json());
const get = (path: string) => fetch(base + path, { headers: { authorization: `Bearer ${token}` } }).then((r) => r.json());
const page = (path: string) => fetch(base + path, { headers: { cookie } }).then((r) => r.text());
const form = (path: string, body: Record<string, string>) =>
    fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams({ _csrf: csrf, ...body }) });
/** Все поля формы строки как есть — админ меняет только нужные. */
const fieldsOf = (h: string) => {
    const out: Record<string, string> = {};
    const un = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    for (const m of h.matchAll(/<input (?:type="hidden" )?name="([^"]+)" value="([^"]*)"/g)) out[m[1]] = un(m[2]);
    for (const m of h.matchAll(/<textarea name="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g)) out[m[1]] = un(m[2]);
    for (const m of h.matchAll(/name="(null_[^"]+)" value="1" checked/g)) out[m[1]] = '1';
    delete out._csrf;
    return out;
};

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    await post('/v1/auth/request', { email: 'boss@saturn.test' }, '');
    token = (await post('/v1/auth/verify', { email: 'boss@saturn.test', code: code(), platform: 'macos' }, '')).token;
    await form('/admin/login', { email: 'boss@saturn.test' });
    const login = await form('/admin/login/verify', { email: 'boss@saturn.test', code: code() });
    cookie = login.headers.get('set-cookie')!.split(';')[0];
    csrf = /name="_csrf" value="([^"]+)"/.exec(await page('/admin/db'))![1];
});
after(() => server.close());

test('база: таблицы, правка страницы доходит до приложения, удаление — в deleted', async () => {
    await post('/v1/w/sync', { ops: [
        { kind: 'space', id: 's1', data: { name: 'Личное' } },
        { kind: 'page', id: 'p1', data: { spaceId: 's1', title: 'Было', content: JSON.stringify({ blocks: [] }), updated: Date.now() - 60_000 } },
    ] });
    const t0 = (await get('/v1/w/changes?since=' + Date.now())).now;

    const list = await page('/admin/db');
    assert.match(list, /w_pages/);
    assert.match(list, /users/);
    const table = await page('/admin/db/w_pages?q=Было');
    assert.match(table, /Было/);

    const rowLink = /href="(\/admin\/db\/w_pages\/row\?key=[^"]+)"/.exec(table)![1].replace(/&amp;/g, '&');
    const fields = fieldsOf(await page(rowLink));
    const content = JSON.stringify({ blocks: [{ type: 'paragraph', data: { text: 'Правка админа' } }] });

    assert.equal((await form('/admin/db/w_pages/row', { ...fields, v_content: '{сломано' })).status, 400, 'JSON проверяется');
    assert.equal((await form('/admin/db/w_pages/row', { ...fields, v_sort: 'abc' })).status, 400, 'число проверяется');
    assert.equal((await form('/admin/db/w_pages/row', { ...fields, v_title: 'Стало', v_content: content })).status, 303);
    assert.equal((await form('/admin/db/w_pages/row', { ...fields, v_title: 'Ещё раз' })).status, 409, 'форма устарела');

    const ch = await get('/v1/w/changes?since=' + t0);
    const p = ch.pages.find((x: any) => x.id === 'p1');
    assert.equal(p.title, 'Стало');
    assert.ok(p.updated >= t0, 'метка правки сдвинулась — приложение не отбросит');
    assert.match((await page('/admin/db/w_pages?q=Правка')), /Правка админа/, 'plain пересчитан для поиска');

    // Запись: новое имя пространства уходит в синхронизацию.
    const recLink = /href="(\/admin\/db\/w_records\/row\?key=[^"]+)"/.exec(await page('/admin/db/w_records?q=s1'))![1].replace(/&amp;/g, '&');
    const rec = fieldsOf(await page(recLink));
    assert.equal((await form('/admin/db/w_records/row', { ...rec, v_data: JSON.stringify({ name: 'Работа' }) })).status, 303);
    assert.equal((await get('/v1/w/changes?since=' + t0)).records.find((x: any) => x.id === 's1').name, 'Работа');

    // Новая строка и удаление.
    const users = await page('/admin/db/w_records');
    const uid = /\/admin\/users\/(u_[^"]+)"/.exec(users)![1];
    const added = await form('/admin/db/w_records/new', { v_user_id: uid, v_kind: 'folder', v_id: 'f9', v_data: '{"name":"Из админки","spaceId":"s1"}', v_sort: '1', v_updated_at: '' });
    assert.equal(added.status, 303);
    assert.ok((await get('/v1/w/changes?since=' + t0)).records.some((x: any) => x.id === 'f9'));

    const fresh = fieldsOf(await page(rowLink));
    assert.equal((await form('/admin/db/w_pages/row/delete', { key: fresh.key })).status, 303);
    const after = await get('/v1/w/changes?since=' + t0);
    assert.ok(after.deleted.some((d: any) => d.kind === 'page' && d.id === 'p1'));

    assert.match(await page('/admin/audit'), /Изменена строка в базе/);
    assert.equal((await fetch(base + '/admin/db/sqlite_master', { headers: { cookie } })).status, 404);
});
