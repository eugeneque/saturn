import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-wiki-'));
process.env.ADMIN_EMAILS = 'owner@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const { wikiLinks } = await import('../src/wiki.ts');

const server = createApp();
let base = '', owner = '', guest = '', outsider = '';

async function call(path: string, body?: object, auth = owner) {
    const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
    return data;
}
function signup(id: string, email: string) {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, id, Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
    return createSession('app', id, '', 'web');
}

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    owner = signup('owner', 'owner@saturn.test');
    guest = signup('guest', 'guest@saturn.test');
    outsider = signup('outsider', 'outsider@saturn.test');
    await call('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Team', type: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'proj', data: { name: 'Project', type: 'project', code: 'WIKI', spaceId: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'other', data: { name: 'Other', type: 'project', code: 'OTH', spaceId: 'team' } });
    run('INSERT INTO w_space_members(owner_id, space_id, user_id, projects) VALUES(?,?,?,?)', 'owner', 'team', 'guest', JSON.stringify(['proj']));
});
after(() => server.close());

test('wiki pages keep only known blocks: no comments, no widgets, safe images', async () => {
    await call('/v1/w/records', { kind: 'wiki', id: 'w1', data: { name: 'Справочник', spaceId: 'team', projectId: 'proj', comments: [{ text: 'x' }] } });
    const page = await call('/v1/w/records', { kind: 'wikiPage', id: 'p1', data: {
        wikiId: 'w1', spaceId: 'team', title: 'Начало', tags: ['Основы', 'Основы', ''], comments: [{ id: 'c', text: 'нельзя' }], widgets: [{ kind: 'metric' }],
        blocks: [
            { id: 'a', type: 'text', text: 'См. [другую](wiki:p2)' },
            { id: 'b', type: 'widget', kind: 'metric' },
            { id: 'c', type: 'image', url: 'javascript:alert(1)', caption: 'x' },
            { id: 'd', type: 'image', url: '/v1/f/abc', size: 'huge' },
            { id: 'e', type: 'faq', items: [{ q: 'Вопрос?', a: 'Ответ', comments: ['x'] }] },
            { id: 'f', type: 'cards', pages: ['p3'] },
            { id: 'g', type: 'table', rows: [['Роль', 'Права'], ['Участник', 'см. [права](wiki:p4)', 'лишняя'], 'не строка'], header: true, comments: ['x'] },
        ],
    } });
    assert.equal(page.projectId, 'proj');
    assert.equal(page.comments, undefined);
    assert.equal(page.widgets, undefined);
    assert.deepEqual(page.tags, ['Основы']);
    assert.deepEqual(page.blocks.map((b: any) => b.type), ['text', 'image', 'image', 'faq', 'cards', 'table']);
    assert.equal(page.blocks[1].url, '');
    assert.equal(page.blocks[2].url, '/v1/f/abc');
    assert.equal(page.blocks[2].size, 'normal');
    assert.deepEqual(page.blocks[3].items[0], { id: page.blocks[3].items[0].id, q: 'Вопрос?', a: 'Ответ' });
    assert.deepEqual(page.blocks[5].rows, [['Роль', 'Права', ''], ['Участник', 'см. [права](wiki:p4)', 'лишняя'], ['', '', '']]);
    assert.equal(page.blocks[5].comments, undefined);
    assert.deepEqual(wikiLinks(page).sort(), ['p2', 'p3', 'p4']);
    const wiki = (await call('/v1/w/bootstrap')).wiki.find((w: any) => w.id === 'w1');
    assert.equal(wiki.comments, undefined);
});

test('wiki access follows project permissions; place is fixed after creation', async () => {
    await call('/v1/w/records', { kind: 'wiki', id: 'w-other', data: { name: 'Чужая', spaceId: 'team', projectId: 'other' } });
    await call('/v1/w/records', { kind: 'wiki', id: 'w-space', data: { name: 'Пространство', spaceId: 'team' } });
    const boot = await call('/v1/w/bootstrap', undefined, guest);
    assert.deepEqual(boot.wiki.map((w: any) => w.id).sort(), ['w1']);
    assert.equal(boot.wiki[0].readOnly, false);
    assert.deepEqual(boot.wikiPage.map((p: any) => p.id), ['p1']);
    // Участник проекта пишет в вики проекта, но не в вики другого проекта и не в вики пространства.
    await call('/v1/w/records', { kind: 'wikiPage', id: 'p2', data: { wikiId: 'w1', spaceId: 'team', parentId: 'p1', title: 'Дальше' } }, guest);
    await assert.rejects(call('/v1/w/records', { kind: 'wikiPage', id: 'x', data: { wikiId: 'w-other', spaceId: 'team', title: 'X' } }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/records', { kind: 'wiki', id: 'w-new', data: { name: 'X', spaceId: 'team' } }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/records', { kind: 'wiki', id: 'w1', data: { name: 'X' } }, outsider), { status: 404 });
    // Перенос в другой проект или вики игнорируется.
    const moved = await call('/v1/w/records', { kind: 'wikiPage', id: 'p2', data: { wikiId: 'w-other', spaceId: 'team', projectId: 'other', parentId: 'p1', title: 'Дальше' } }, guest);
    assert.equal(moved.wikiId, 'w1');
    assert.equal(moved.projectId, 'proj');
    assert.equal(moved.createdBy, 'guest');
    // Цикл вложенности запрещён.
    await assert.rejects(call('/v1/w/records', { kind: 'wikiPage', id: 'p1', data: { wikiId: 'w1', spaceId: 'team', parentId: 'p2', title: 'Начало' } }), { status: 400 });
    // Только чтение в проекте — правка запрещена, флаг readOnly приходит в bootstrap.
    await call('/v1/w/projects/proj/access', { userId: 'guest', permission: 'read' });
    assert.equal((await call('/v1/w/bootstrap', undefined, guest)).wiki[0].readOnly, true);
    await assert.rejects(call('/v1/w/records', { kind: 'wikiPage', id: 'p2', data: { wikiId: 'w1', spaceId: 'team', title: 'Нет' } }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/records/delete', { kind: 'wikiPage', id: 'p2' }, guest), { status: 403 });
    // Через пакетную запись вики не сохранить.
    await assert.rejects(call('/v1/w/batch', { ops: [{ kind: 'wiki', id: 'w9', data: { name: 'X', spaceId: 'team' } }] }), { status: 400 });
});

test('deleting a page removes its subpages; deleting a wiki removes all pages', async () => {
    await call('/v1/w/records', { kind: 'wikiPage', id: 'p3', data: { wikiId: 'w1', spaceId: 'team', parentId: 'p2', title: 'Глубже' } });
    await call('/v1/w/records/delete', { kind: 'wikiPage', id: 'p2' });
    let boot = await call('/v1/w/bootstrap');
    assert.deepEqual(boot.wikiPage.filter((p: any) => p.wikiId === 'w1').map((p: any) => p.id), ['p1']);
    await call('/v1/w/records/delete', { kind: 'wiki', id: 'w1' });
    boot = await call('/v1/w/bootstrap');
    assert.equal(boot.wikiPage.filter((p: any) => p.wikiId === 'w1').length, 0);
    assert.ok(!boot.wiki.some((w: any) => w.id === 'w1'));
});
