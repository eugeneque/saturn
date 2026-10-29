import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturnweb-'));
process.env.ADMIN_EMAILS = 'boss@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { outbox } = await import('../src/mail.ts');
const { parseFeed } = await import('../src/feeds.ts');

const server = createApp();
let base = '';
let token = '';
before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    await call('/v1/auth/request', { email: 'boss@saturn.test' });
    const code = outbox.at(-1)!.subject.slice(0, 6);
    token = (await call('/v1/auth/verify', { email: 'boss@saturn.test', code, platform: 'web' })).token;
});
after(() => server.close());

async function call(path: string, body?: object, auth = token) {
    const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
    return data;
}

const doc = (blocks: object[]) => JSON.stringify({ blocks });

test('без входа данных нет', async () => {
    await assert.rejects(call('/v1/w/bootstrap', undefined, ''), { status: 401 });
});

test('пространства, папки, страницы, поиск и каскадное удаление', async () => {
    await call('/v1/w/batch', { ops: [
        { kind: 'space', id: 's1', data: { name: 'Личное', icon: '🪐' }, sort: 1 },
        { kind: 'folder', id: 'f1', data: { spaceId: 's1', parentId: null, name: 'Идеи' } },
        { kind: 'folder', id: 'f2', data: { spaceId: 's1', parentId: 'f1', name: 'Вложенная' } },
        { kind: 'widget', id: 'w1', data: { kind: 'greeting', span: 2, config: 'color' } },
    ] });
    await call('/v1/w/pages/p1', { spaceId: 's1', folderId: 'f2', title: 'Список чтения', content: doc([
        { type: 'paragraph', data: { text: 'Прочитать <b>Солярис</b> Лема' } },
        { type: 'list', data: { style: 'checklist', items: [{ content: 'Купить книгу', meta: { checked: false }, items: [] }] } },
    ]) });
    await call('/v1/w/pages/p2', { spaceId: 's1', title: 'Другое', content: doc([]) });

    const boot = await call('/v1/w/bootstrap');
    assert.equal(boot.space[0].name, 'Личное');
    assert.equal(boot.pages.length, 2);
    assert.equal(boot.pages.find((p: any) => p.id === 'p1').folderId, 'f2');

    const { hits } = await call('/v1/w/search?q=' + encodeURIComponent('солярис'));
    assert.equal(hits[0].page.id, 'p1');
    assert.match(hits[0].snippet, /⟦Солярис⟧/);

    const { tasks } = await call('/v1/w/tasks');
    assert.equal(tasks[0].title, 'Купить книгу');
    await call('/v1/w/tasks', { pageId: 'p1', block: tasks[0].block, path: tasks[0].path, done: true });
    const page = await call('/v1/w/pages/p1');
    assert.equal(JSON.parse(page.content).blocks[1].data.items[0].meta.checked, true);

    await call('/v1/w/pages/p1/append', { markdown: '- [ ] Новая задача', heading: 'Задачи · Claude' });
    assert.equal((await call('/v1/w/tasks')).tasks.length, 2);

    // Папка уносит вложенную папку и её страницы; страница вне папки остаётся.
    await call('/v1/w/records/delete', { kind: 'folder', id: 'f1' });
    const after = await call('/v1/w/bootstrap');
    assert.deepEqual(after.folder, []);
    assert.deepEqual(after.pages.map((p: any) => p.id), ['p2']);
});

test('секреты пишутся, но не читаются', async () => {
    await call('/v1/w/secrets', { key: 'model/m1', value: 'sk-test' });
    const boot = await call('/v1/w/bootstrap');
    assert.deepEqual(boot.secrets, ['model/m1']);
    assert.ok(!JSON.stringify(boot).includes('sk-test'));
    await assert.rejects(call('/v1/w/secrets', { key: '../etc', value: 'x' }), { status: 400 });
});

test('файлы: загрузка и выдача по ссылке с Range', async () => {
    const r = await fetch(base + '/v1/w/files?name=' + encodeURIComponent('фото.png'), {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'image/png' }, body: new Uint8Array([1, 2, 3, 4, 5]),
    });
    const f = await r.json();
    assert.equal(f.size, 5);
    const part = await fetch(base + f.url, { headers: { range: 'bytes=1-2' } });
    assert.equal(part.status, 206);
    assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [2, 3]);
    assert.equal((await fetch(base + '/v1/f/nope')).status, 404);
});

test('MCP: токен, инструменты, запрет записи по умолчанию', async () => {
    const { token: mcpToken } = await call('/v1/w/mcp/token', {});
    const rpc = (method: string, params: object = {}) => fetch(base + '/v1/mcp', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${mcpToken}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }).then((r) => r.json());

    assert.equal((await rpc('initialize', { clientInfo: { name: 'test' } })).result.serverInfo.name, 'saturn');
    assert.equal((await rpc('tools/list')).result.tools.length, 6);
    const spaces = await rpc('tools/call', { name: 'list_spaces', arguments: {} });
    assert.match(spaces.result.content[0].text, /Личное/);
    const denied = await rpc('tools/call', { name: 'create_page', arguments: { space: 'Личное', title: 'x', markdown: 'y' } });
    assert.equal(denied.result.isError, true);

    await call('/v1/w/records', { kind: 'setting', id: 'mcp.write', data: { value: '1' } });
    const created = await rpc('tools/call', { name: 'create_page', arguments: { space: 'личное', title: 'От агента', markdown: '# Привет' } });
    assert.match(created.result.content[0].text, /создана/);
    assert.equal((await call('/v1/w/mcp')).log.length, 3, 'list_spaces, отказ и создание');

    const bad = await fetch(base + '/v1/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer nope' }, body: '{}' });
    assert.equal(bad.status, 401);
});

test('разбор RSS и Atom', () => {
    const rss = parseFeed(`<rss><channel><item><title><![CDATA[Новость &laquo;дня&raquo;]]></title><link>https://ria.ru/1</link>
        <pubDate>Wed, 28 Oct 2026 10:00:00 +0300</pubDate><enclosure url="https://ria.ru/i.jpg" type="image/jpeg"/>
        <description>&lt;p&gt;Текст&lt;/p&gt;</description></item></channel></rss>`, 'ria');
    assert.equal(rss[0].title, 'Новость «дня»');
    assert.equal(rss[0].image, 'https://ria.ru/i.jpg');
    assert.equal(rss[0].date, Date.UTC(2026, 9, 28, 7));
    const atom = parseFeed(`<feed><entry><title>Atom</title><link rel="alternate" href="https://x.test/a"/><updated>2026-10-28T07:00:00Z</updated></entry></feed>`, 'x');
    assert.equal(atom[0].link, 'https://x.test/a');
});

test('синхронизация с macOS: изменения, удаления, конфликт и пароли только приложениям', async () => {
    const t0 = (await call('/v1/w/changes?since=' + Date.now())).now;
    await call('/v1/auth/request', { email: 'boss@saturn.test' });
    const code = outbox.at(-1)!.subject.slice(0, 6);
    const mac = (await call('/v1/auth/verify', { email: 'boss@saturn.test', code, platform: 'macos' }, '')).token;

    // Mac присылает пространство, страницу и ящик с паролем.
    await call('/v1/w/sync', { ops: [
        { kind: 'space', id: 'ms', data: { name: 'С мака', icon: '' }, sort: 5 },
        { kind: 'page', id: 'mp', data: { spaceId: 'ms', folderId: null, title: 'Заметка', content: doc([]), updated: Date.now() } },
        { kind: 'mailAccount', id: 'ma', data: { email: 'me@ya.ru', provider: 'yandex', imapHost: 'imap.yandex.ru', imapPort: 993, username: 'me@ya.ru' } },
    ] }, mac);
    await call('/v1/w/secrets', { key: 'mailAccount/ma', value: 'pass' }, mac);
    const boot = await call('/v1/w/bootstrap');
    assert.ok(boot.space.some((s: any) => s.id === 'ms'));
    assert.equal(boot.pages.find((p: any) => p.id === 'mp').title, 'Заметка');
    assert.ok(boot.mailAccount[0].secretAt);

    // Пароль видит приложение, но не браузер.
    assert.equal((await call('/v1/w/secrets/reveal', { key: 'mailAccount/ma' }, mac)).value, 'pass');
    await assert.rejects(call('/v1/w/secrets/reveal', { key: 'mailAccount/ma' }), { status: 403 });

    // Веб правит страницу позже — старая правка с Mac её не затирает.
    await call('/v1/w/pages/mp', { title: 'Из веба' });
    const r = await call('/v1/w/sync', { ops: [{ kind: 'page', id: 'mp', data: { title: 'Старое с мака', updated: t0 - 1000 } }] }, mac);
    assert.deepEqual(r.skipped, ['mp']);

    // Записи дополняются: поля сервера (lastUid) остаются.
    await call('/v1/w/records', { kind: 'mailAccount', id: 'ma', data: { ...boot.mailAccount[0], lastUid: 42 } });
    await call('/v1/w/sync', { ops: [{ kind: 'mailAccount', id: 'ma', data: { name: 'Личная' } }] }, mac);
    const acc = (await call('/v1/w/bootstrap')).mailAccount[0];
    assert.equal(acc.name, 'Личная');
    assert.equal(acc.lastUid, 42);

    // Удаление пространства в вебе доходит до Mac вместе со страницами.
    await call('/v1/w/records/delete', { kind: 'space', id: 'ms' });
    const ch = await call('/v1/w/changes?since=' + t0, undefined, mac);
    assert.ok(ch.records.some((x: any) => x.kind === 'mailAccount' && x.id === 'ma'));
    assert.ok(ch.deleted.some((d: any) => d.kind === 'space' && d.id === 'ms'));
    assert.ok(ch.deleted.some((d: any) => d.kind === 'page' && d.id === 'mp'));
    assert.ok(!ch.pages.some((p: any) => p.id === 'mp'));
});
