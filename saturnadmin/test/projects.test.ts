import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-projects-'));
process.env.ADMIN_EMAILS = 'owner@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

const server = createApp();
let base = '';
let owner = '';
let guest = '';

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

async function mcp(auth: string, name: string, args: object = {}) {
    const r = await fetch(base + '/v1/mcp', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return (await r.json()).result.content[0].text as string;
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
});
after(() => server.close());

test('проекты: коды, номера задач и доступ участника к выбранным проектам', async () => {
    await call('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'syn', data: { spaceId: 'team', parentId: null, name: 'Синетрон', type: 'project', code: 'synt' } });
    await call('/v1/w/records', { kind: 'folder', id: 'kar', data: { spaceId: 'team', parentId: null, name: 'Карат', type: 'project', code: 'KART' } });
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'dup', data: { spaceId: 'team', parentId: null, name: 'Дубль', type: 'project', code: 'SYNT' } }), { status: 409 });
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'bad', data: { spaceId: 'team', parentId: null, name: 'Плохой', type: 'project', code: 'TOOLONG' } }), { status: 400 });
    await call('/v1/w/records', { kind: 'folder', id: 'syn-docs', data: { spaceId: 'team', parentId: 'syn', name: 'Документы' } });
    await call('/v1/w/pages/syn-page', { spaceId: 'team', folderId: 'syn-docs', title: 'ТЗ Синетрона' });
    await call('/v1/w/pages/kar-page', { spaceId: 'team', folderId: 'kar', title: 'ТЗ Карата' });
    await call('/v1/w/pages/root-page', { spaceId: 'team', title: 'Общая страница' });

    // Номера задач — свои в каждом проекте, назначает сервер; повторное сохранение номер не меняет.
    const t1 = await call('/v1/w/records', { kind: 'task', id: 't1', data: { title: 'Первая', spaceId: 'team', projectId: 'syn' } });
    const t2 = await call('/v1/w/records', { kind: 'task', id: 't2', data: { title: 'Вторая', spaceId: 'team', projectId: 'syn' } });
    const k1 = await call('/v1/w/records', { kind: 'task', id: 'k1', data: { title: 'Карат', spaceId: 'team', projectId: 'kar' } });
    assert.deepEqual([t1.number, t2.number, k1.number], [1, 2, 1]);
    assert.equal((await call('/v1/w/records', { kind: 'task', id: 't1', data: { title: 'Первая!', spaceId: 'team', projectId: 'syn' } })).number, 1);
    const fresh = (await call('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'syn');
    assert.equal(fresh.code, 'SYNT');

    // Гость приглашён только в «Синетрон».
    await call('/v1/w/invites', { spaceId: 'team', email: 'guest@saturn.test', projects: ['syn'] });
    const invite = (await call('/v1/w/invites', undefined, guest)).invitations[0];
    await call(`/v1/w/invites/${invite.id}/respond`, { action: 'accept' }, guest);
    let b = await call('/v1/w/bootstrap', undefined, guest);
    assert.deepEqual(b.pages.filter((p: any) => p.spaceId === 'team').map((p: any) => p.id), ['syn-page']);
    assert.deepEqual(b.folder.filter((f: any) => f.spaceId === 'team').map((f: any) => f.id).sort(), ['syn', 'syn-docs']);
    assert.deepEqual(b.task.map((t: any) => t.id).sort(), ['t1', 't2']);
    await assert.rejects(call('/v1/w/pages/kar-page', undefined, guest), { status: 404 });
    await assert.rejects(call('/v1/w/pages/root-page', undefined, guest), { status: 404 });
    assert.equal((await call('/v1/w/pages/syn-page', undefined, guest)).title, 'ТЗ Синетрона');
    assert.deepEqual((await call('/v1/w/search?q=ТЗ', undefined, guest)).hits.map((h: any) => h.page.id), ['syn-page']);

    // Гость пишет только внутри своего проекта и не управляет пространством.
    await assert.rejects(call('/v1/w/pages/g-root', { spaceId: 'team', title: 'Мимо' }, guest), { status: 403 });
    await call('/v1/w/pages/g-in', { spaceId: 'team', folderId: 'syn', title: 'Заметка гостя' }, guest);
    await assert.rejects(call('/v1/w/records', { kind: 'task', id: 'gk', data: { title: 'Чужой проект', spaceId: 'team', projectId: 'kar' } }, guest), { status: 403 });
    assert.equal((await call('/v1/w/records', { kind: 'task', id: 'g1', data: { title: 'От гостя', spaceId: 'team', projectId: 'syn' } }, guest)).number, 3);
    await assert.rejects(call('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Захват' } }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/records/delete', { kind: 'folder', id: 'syn' }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'g-proj', data: { spaceId: 'team', parentId: null, name: 'Мой', type: 'project' } }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/spaces/team/access', undefined, guest), { status: 403 });

    // Создатель расширяет доступ — гость видит всё пространство.
    const access = await call('/v1/w/spaces/team/access');
    assert.deepEqual(access.members.map((m: any) => [m.email, m.projects]), [['guest@saturn.test', ['syn']]]);
    await call('/v1/w/spaces/team/access', { userId: 'guest', projects: null });
    b = await call('/v1/w/bootstrap', undefined, guest);
    assert.equal(b.pages.filter((p: any) => p.spaceId === 'team').length, 4);

    // Исключённый участник теряет доступ.
    await call('/v1/w/spaces/team/members/remove', { userId: 'guest' });
    await assert.rejects(call('/v1/w/pages/syn-page', undefined, guest), { status: 404 });
});

test('Artifact MCP: создатель закрывает пространство, проект или страницу', async () => {
    await call('/v1/w/records', { kind: 'space', id: 'm', data: { name: 'Знания', type: 'personal' } });
    await call('/v1/w/records', { kind: 'folder', id: 'mp', data: { spaceId: 'm', parentId: null, name: 'Секретный', type: 'project', code: 'SEC' } });
    await call('/v1/w/pages/m-open', { spaceId: 'm', title: 'Открытая заметка' });
    await call('/v1/w/pages/m-page', { spaceId: 'm', title: 'Закрытая заметка' });
    await call('/v1/w/pages/m-proj', { spaceId: 'm', folderId: 'mp', title: 'Заметка проекта' });
    const { token } = await call('/v1/w/mcp/token', {});
    assert.match(await mcp(token, 'read_page', { id: 'm-proj' }), /Заметка проекта/);

    await call('/v1/w/records', { kind: 'space', id: 'm', data: { name: 'Знания', type: 'personal', mcp: { projects: ['mp'], pages: ['m-page'] } } });
    assert.match(await mcp(token, 'read_page', { id: 'm-proj' }), /закрыта для агентов/);
    assert.match(await mcp(token, 'read_page', { id: 'm-page' }), /закрыта для агентов/);
    assert.match(await mcp(token, 'read_page', { id: 'm-open' }), /Открытая заметка/);
    const found = await mcp(token, 'search', { query: 'заметка' });
    assert.match(found, /m-open/);
    assert.doesNotMatch(found, /m-page|m-proj/);

    await call('/v1/w/records', { kind: 'space', id: 'm', data: { name: 'Знания', type: 'personal', mcp: { off: true } } });
    assert.match(await mcp(token, 'read_page', { id: 'm-open' }), /закрыта для агентов/);
    assert.doesNotMatch(await mcp(token, 'list_spaces'), /Знания/);
});

test('запись встречи, упомянутая на странице пространства: чтение и комментарии участникам', async () => {
    const reader = signup('reader', 'reader@saturn.test');
    await call('/v1/w/records', { kind: 'space', id: 'office', data: { name: 'Офис', type: 'team' } });
    await call('/v1/w/invites', { spaceId: 'office', email: 'reader@saturn.test' });
    const invite = (await call('/v1/w/invites', undefined, reader)).invitations[0];
    await call(`/v1/w/invites/${invite.id}/respond`, { action: 'accept' }, reader);

    await call('/v1/w/records', { kind: 'space', id: 'meet', data: { name: 'Встречи', type: 'meetings' } });
    await call('/v1/w/pages/rec', { spaceId: 'meet', title: 'Созвон по проекту' });
    await call('/v1/w/pages/note', { spaceId: 'meet', title: 'Не встреча' });
    await call('/v1/w/records', { kind: 'meeting', id: 'mt', data: { pageId: 'rec', started: Date.now() } });
    await assert.rejects(call('/v1/w/pages/rec', undefined, reader), { status: 404 });
    await assert.rejects(call('/v1/w/pages/note/grant', { spaceId: 'office' }), { status: 400 });
    await assert.rejects(call('/v1/w/pages/rec/grant', { spaceId: 'office' }, reader), { status: 404 });

    await call('/v1/w/pages/rec/grant', { spaceId: 'office' });
    const page = await call('/v1/w/pages/rec', undefined, reader);
    assert.equal(page.title, 'Созвон по проекту');
    assert.equal(page.readOnly, true);
    assert.deepEqual((await call('/v1/w/bootstrap', undefined, reader)).linkedPages.map((p: any) => p.id), ['rec']);
    await assert.rejects(call('/v1/w/pages/rec', { title: 'Правка' }, reader));
    await assert.rejects(call('/v1/w/pages/rec/delete', {}, reader), { status: 404 });
    await assert.rejects(call('/v1/w/pages/rec/public', {}, reader), { status: 403 });

    await call('/v1/w/pages/rec/grant/delete', {});
    await assert.rejects(call('/v1/w/pages/rec', undefined, reader), { status: 404 });
});

test('задачи из приложения: синхронизация, номер от сервера, участник видит задачи пространства', async () => {
    const mate = signup('mate', 'mate@saturn.test');
    await call('/v1/w/records', { kind: 'space', id: 'sync-team', data: { name: 'Синк', type: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'sp', data: { spaceId: 'sync-team', parentId: null, name: 'Проект', type: 'project', code: 'PRJ' } });
    await call('/v1/w/invites', { spaceId: 'sync-team', email: 'mate@saturn.test' });
    const inv = (await call('/v1/w/invites', undefined, mate)).invitations[0];
    await call(`/v1/w/invites/${inv.id}/respond`, { action: 'accept' }, mate);

    await call('/v1/w/sync', { ops: [{ kind: 'task', id: 'mac-1', data: { title: 'С Mac', spaceId: 'sync-team', projectId: 'sp', status: 'todo' } }] }, mate);
    let ch = await call('/v1/w/changes?since=0', undefined, mate);
    const t = ch.records.find((r: any) => r.kind === 'task' && r.id === 'mac-1');
    assert.equal(t.number, 1);
    assert.equal(ch.members['sync-team'].length, 2);
    // Владелец видит задачу участника.
    assert.ok((await call('/v1/w/changes?since=0')).records.some((r: any) => r.kind === 'task' && r.id === 'mac-1'));
    // Правка не меняет номер; удаление доходит до участника.
    await call('/v1/w/sync', { ops: [{ kind: 'task', id: 'mac-1', data: { status: 'done' } }] }, mate);
    ch = await call('/v1/w/changes?since=0', undefined, mate);
    const after = ch.records.find((r: any) => r.id === 'mac-1');
    assert.deepEqual([after.number, after.status, after.title], [1, 'done', 'С Mac']);
    const since = Date.now();
    await call('/v1/w/sync', { ops: [{ kind: 'task', id: 'mac-1', deleted: true }] });
    ch = await call(`/v1/w/changes?since=${since}`, undefined, mate);
    assert.ok(ch.deleted.some((d: any) => d.kind === 'task' && d.id === 'mac-1'));
});

test('онлайн в пространстве: видны другие участники и их задача, посторонним — 404', async () => {
    const mate = signup('online-mate', 'online-mate@saturn.test');
    const stranger = signup('online-stranger', 'online-stranger@saturn.test');
    await call('/v1/w/records', { kind: 'space', id: 'online-team', data: { name: 'Онлайн', type: 'team' } });
    await call('/v1/w/invites', { spaceId: 'online-team', email: 'online-mate@saturn.test' });
    const inv = (await call('/v1/w/invites', undefined, mate)).invitations[0];
    await call(`/v1/w/invites/${inv.id}/respond`, { action: 'accept' }, mate);

    const session = 'owner-session-0000000001', mateSession = 'mate-session-00000000001';
    assert.deepEqual((await call('/v1/w/spaces/online-team/presence', { session })).online, []);
    const seen = await call('/v1/w/spaces/online-team/presence', { session: mateSession, task: 't-42' }, mate);
    assert.deepEqual(seen.online.map((u: any) => u.userId), ['owner']);
    const back = await call('/v1/w/spaces/online-team/presence', { session });
    assert.deepEqual(back.online.map((u: any) => [u.userId, u.task]), [['online-mate', 't-42']]);
    await assert.rejects(call('/v1/w/spaces/online-team/presence', { session: 'stranger-session-0000001' }, stranger), { status: 404 });
    await call('/v1/w/spaces/online-team/presence', { session: mateSession, leave: true }, mate);
    assert.deepEqual((await call('/v1/w/spaces/online-team/presence', { session })).online, []);
});

test('главная проекта: одна на проект, участник получает её у владельца, повтор не затирает', async () => {
    const mate = signup('home-mate', 'home-mate@saturn.test');
    await call('/v1/w/records', { kind: 'space', id: 'home-team', data: { name: 'Дом', type: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'hp', data: { spaceId: 'home-team', parentId: null, name: 'Главный', type: 'project', code: 'HOME' } });
    await call('/v1/w/invites', { spaceId: 'home-team', email: 'home-mate@saturn.test' });
    const inv = (await call('/v1/w/invites', undefined, mate)).invitations[0];
    await call(`/v1/w/invites/${inv.id}/respond`, { action: 'accept' }, mate);

    assert.equal((await call('/v1/w/projects/hp/home', {}, mate)).id, 'home-hp');
    const page = await call('/v1/w/pages/home-hp', undefined, mate);
    assert.equal(page.title, 'Главный');
    assert.ok(page.content.includes('"polygon"'));
    // Правка владельца не пропадает от повторного запроса участника.
    run("UPDATE w_pages SET content = ? WHERE id = 'home-hp'", JSON.stringify({ blocks: [{ type: 'paragraph', data: { text: 'Своё' } }] }));
    await call('/v1/w/projects/hp/home', {}, mate);
    assert.ok((await call('/v1/w/pages/home-hp', undefined, mate)).content.includes('Своё'));
    await assert.rejects(call('/v1/w/projects/hp/home', {}, signup('home-stranger', 'home-stranger@saturn.test')), { status: 404 });
});

test('совместная правка: «редактирует», разные цвета флажков, сохранение с соавтором', async () => {
    const mate = signup('edit-mate', 'edit-mate@saturn.test');
    await call('/v1/w/records', { kind: 'space', id: 'edit-team', data: { name: 'Правка', type: 'team' } });
    await call('/v1/w/invites', { spaceId: 'edit-team', email: 'edit-mate@saturn.test' });
    const inv = (await call('/v1/w/invites', undefined, mate)).invitations[0];
    await call(`/v1/w/invites/${inv.id}/respond`, { action: 'accept' }, mate);
    await call('/v1/w/pages/edit-page', { spaceId: 'edit-team', title: 'Общая' });

    const a = 'owner-edit-session-000001', b = 'mate-edit-session-0000001';
    await call('/v1/w/pages/edit-page/presence', { session: a, block: 'x', editing: true, edited: true });
    const seen = await call('/v1/w/pages/edit-page/presence', { session: b, block: 'y', editing: 'true', edited: 'true' }, mate);
    const back = await call('/v1/w/pages/edit-page/presence', { session: a, block: 'x', editing: true });
    assert.equal(seen.participants[0].editing, true);
    assert.notEqual(seen.participants[0].color, back.participants[0].color);
    assert.equal(back.lastEdit.userId, 'edit-mate');

    const saved = await call('/v1/w/pages/edit-page/saved', { edited: false }, mate);
    assert.equal(saved.lastSave.name, 'edit-mate');
    assert.deepEqual(saved.lastSave.editors.map((e: any) => e.userId).sort(), ['edit-mate', 'owner']);
    // Следующее сохранение без новых правок не создаёт пустой записи.
    const again = await call('/v1/w/pages/edit-page/saved', {});
    assert.equal(again.lastSave.at, saved.lastSave.at);
});
