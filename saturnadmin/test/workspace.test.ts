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
    await call('/v1/w/tasks', { pageId: 'p1', block: tasks[0].block, path: tasks[0].path, title: tasks[0].title, done: true });
    const page = await call('/v1/w/pages/p1');
    assert.equal(JSON.parse(page.content).blocks[1].data.items[0].meta.checked, true);
    const inserted = JSON.parse(page.content);
    inserted.blocks[1].data.items.unshift({ content: 'Новый первый пункт', meta: { checked: false }, items: [] });
    await call('/v1/w/pages/p1', { content: JSON.stringify(inserted) });
    await assert.rejects(call('/v1/w/tasks', { pageId: 'p1', block: tasks[0].block, path: tasks[0].path, title: tasks[0].title, done: false }), { status: 409 });
    assert.equal(JSON.parse((await call('/v1/w/pages/p1')).content).blocks[1].data.items[0].meta.checked, false);

    await call('/v1/w/pages/p1/append', { markdown: '- [ ] Новая задача', heading: 'Задачи · Claude' });
    assert.equal((await call('/v1/w/tasks')).tasks.length, 3);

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

    const nativeId = '0B6C0A49-36D5-4C46-9153-E2A0B3DD97E0.png';
    const uploadNative = (bytes: number[]) => fetch(base + '/v1/w/files?id=' + encodeURIComponent(nativeId) + '&name=' + encodeURIComponent(nativeId), {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'image/png' }, body: new Uint8Array(bytes),
    });
    const first = await uploadNative([6, 7, 8]);
    assert.equal(first.status, 200);
    assert.equal((await first.json()).id, nativeId);
    const repeated = await uploadNative([6, 7, 8]);
    assert.equal(repeated.status, 200);
    const changed = await uploadNative([6, 7, 9]);
    assert.equal(changed.status, 409);
    const downloaded = await fetch(base + '/v1/f/' + encodeURIComponent(nativeId));
    assert.equal(downloaded.headers.get('content-type'), 'image/png');
    assert.deepEqual([...new Uint8Array(await downloaded.arrayBuffer())], [6, 7, 8]);
});

test('MCP: токен, инструменты, запрет записи по умолчанию', async () => {
    const { token: mcpToken } = await call('/v1/w/mcp/token', {});
    const rpc = (method: string, params: object = {}) => fetch(base + '/v1/mcp', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${mcpToken}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }).then((r) => r.json());

    assert.equal((await rpc('initialize', { clientInfo: { name: 'test' } })).result.serverInfo.name, 'saturn');
    assert.equal((await rpc('tools/list')).result.tools.length, 18);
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


test('приглашение открывает только выбранное пространство', async () => {
    const { run } = await import('../src/db.ts');
    const { createSession } = await import('../src/auth.ts');
    run("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)", 'collab', 'collab@test.local', Date.now());
    run("INSERT INTO beta_requests (user_id, status, created_at) VALUES (?, 'approved', ?)", 'collab', Date.now());
    const guest = createSession('app', 'collab', '', 'web');
    await call('/v1/w/records', {kind: 'space', id: 'shared-test', data: {name: 'Команда'}});
    await call('/v1/w/pages/shared-page', {spaceId: 'shared-test', title: 'Общее'});
    await call('/v1/w/records', {kind: 'space', id: 'private-test', data: {name: 'Личное'}});
    await call('/v1/w/pages/private-page', {spaceId: 'private-test', title: 'Секрет'});
    await assert.rejects(call('/v1/w/pages/shared-page', undefined, guest), {status: 404});
    await call('/v1/w/invites', {spaceId: 'shared-test', email: 'COLLAB@test.local'});
    await assert.rejects(call('/v1/w/invites', {spaceId: 'shared-test', email: 'collab@test.local'}), {status: 409});
    let pending = (await call('/v1/w/invites', undefined, guest)).invitations;
    assert.equal(pending.length, 1);
    assert.equal(pending[0].spaceName, 'Команда');
    await assert.rejects(call(`/v1/w/invites/${pending[0].id}/respond`, {action: 'accept'}), {status: 404});
    await call(`/v1/w/invites/${pending[0].id}/respond`, {action: 'decline'}, guest);
    await assert.rejects(call('/v1/w/pages/shared-page', undefined, guest), {status: 404});
    await call('/v1/w/invites', {spaceId: 'shared-test', email: 'collab@test.local'});
    pending = (await call('/v1/w/invites', undefined, guest)).invitations;
    await call(`/v1/w/invites/${pending[0].id}/respond`, {action: 'accept'}, guest);
    await assert.rejects(call(`/v1/w/invites/${pending[0].id}/respond`, {action: 'accept'}, guest), {status: 404});
    // Приглашать людей может только создатель пространства.
    await assert.rejects(call('/v1/w/invites', {spaceId: 'shared-test', email: 'future@test.local'}, guest), {status: 403});
    await call('/v1/w/invites', {spaceId: 'shared-test', email: 'future@test.local'});
    run("INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)", 'future', 'future@test.local', Date.now());
    run("INSERT INTO beta_requests (user_id, status, created_at) VALUES (?, 'approved', ?)", 'future', Date.now());
    const future = createSession('app', 'future', '', 'web');
    const futureInvite = (await call('/v1/w/invites', undefined, future)).invitations[0];
    assert.notEqual(futureInvite.senderEmail, 'collab@test.local');
    await call(`/v1/w/invites/${futureInvite.id}/respond`, {action: 'accept'}, future);
    assert.equal((await call('/v1/w/pages/shared-page', undefined, future)).title, 'Общее');
    const boot = await call('/v1/w/bootstrap', undefined, guest);
    assert.ok(boot.space.some((s: any) => s.id === 'shared-test' && s.shared));
    assert.ok(!boot.space.some((s: any) => s.id === 'private-test'));
    assert.deepEqual(boot.team, ['shared-test']);
    const ownerBoot = await call('/v1/w/bootstrap');
    assert.ok(ownerBoot.team.includes('shared-test') && !ownerBoot.team.includes('private-test'));
    assert.ok((await call('/v1/w/changes?since=0')).team.includes('shared-test'));
    const ownerSession = 'owner-presence-session-123';
    const guestSession = 'guest-presence-session-123';
    await call('/v1/w/pages/shared-page/presence', {session: ownerSession, block: 'block-1'});
    const presence = await call('/v1/w/pages/shared-page/presence', {session: guestSession, block: 'block-2'}, guest);
    assert.equal(presence.participants.length, 1);
    assert.equal(presence.participants[0].block, 'block-1');
    await assert.rejects(call('/v1/w/pages/private-page/presence', {session: guestSession}, guest), {status: 404});
    await call('/v1/w/pages/shared-page/presence', {session: guestSession, leave: true}, guest);
    assert.equal((await call('/v1/w/pages/shared-page/presence', {session: ownerSession})).participants.length, 0);
    const sharedText = JSON.stringify({blocks: [{id:'x', type:'paragraph', data:{text:'первая'}}, {id:'y', type:'paragraph', data:{text:'вторая'}}]});
    await call('/v1/w/pages/shared-page/merge', {base: await call('/v1/w/pages/shared-page'), patch: {content: sharedText}});
    const sharedBase = await call('/v1/w/pages/shared-page', undefined, guest);
    const ownerEdit = JSON.parse(sharedText), guestEdit = JSON.parse(sharedText);
    ownerEdit.blocks[0].data.text = 'первая правка'; guestEdit.blocks[1].data.text = 'вторая правка';
    await call('/v1/w/pages/shared-page/merge', {base: sharedBase, patch: {content: JSON.stringify(ownerEdit)}});
    const mergedShared = await call('/v1/w/pages/shared-page/merge', {base: sharedBase, patch: {content: JSON.stringify(guestEdit)}}, guest);
    assert.deepEqual(JSON.parse(mergedShared.content).blocks.map((b: any) => b.data.text), ['первая правка', 'вторая правка']);
    const changes = await call('/v1/w/changes?since=' + Date.now(), undefined, guest);
    assert.ok(changes.records.some((r: any) => r.id === 'shared-test' && r.shared));
    assert.ok(changes.pages.some((p: any) => p.id === 'shared-page'));
    assert.ok(!changes.pages.some((p: any) => p.id === 'private-page'));
    await call('/v1/w/sync', {ops: [{kind: 'page', id: 'native-page', data: {spaceId: 'shared-test', title: 'С Mac', updated: Date.now()}}]}, guest);
    assert.equal((await call('/v1/w/pages/native-page')).title, 'С Mac');
    await call('/v1/w/sync', {ops: [{kind: 'page', id: 'native-page', deleted: true}]}, guest);
    await assert.rejects(call('/v1/w/pages/native-page'), {status: 404});
    await assert.rejects(call('/v1/w/pages/shared-page', {title: 'Старый клиент'}, guest), {status:409});
    await assert.rejects(call('/v1/w/sync', {ops:[{kind:'page',id:'shared-page',data:{spaceId:'shared-test',title:'Старый клиент',updated:Date.now()+10000}}]}, guest), {status:409});
    await assert.rejects(call('/v1/w/batch', {ops:[{id:'shared-page',page:{title:'Старый клиент'}}]}), {status:409});
    await assert.rejects(call('/v1/w/batch', {ops:[{id:'shared-page',page:{title:'Не должно стать копией'}}]}, guest), {status:409});
    assert.equal((await call('/v1/w/bootstrap', undefined, guest)).pages.filter((p: any) => p.id === 'shared-page').length, 1);
    await call('/v1/w/batch', {ops:[{id:'batch-shared-page',page:{spaceId:'shared-test',title:'Новая общая'}}]}, guest);
    assert.equal((await call('/v1/w/pages/batch-shared-page')).title, 'Новая общая');
    await call('/v1/w/pages/shared-page/merge', {base: await call('/v1/w/pages/shared-page', undefined, guest), patch:{title: 'Изменено'}}, guest);
    assert.equal((await call('/v1/w/pages/shared-page')).title, 'Изменено');
    await assert.rejects(call('/v1/w/pages/private-page', undefined, guest), {status: 404});
    await assert.rejects(call('/v1/w/pages/private-page/recover', {recoveryId:'forbidden',local:{title:'Copy',content:''}}, guest), {status:404});
    await assert.rejects(call('/v1/w/pages/private-page/merge', {base: {title: 'Секрет'}, patch: {title: 'Подмена'}}, guest), {status: 404});
    await assert.rejects(call('/v1/w/pages/private-page', {spaceId: 'shared-test', title: 'Подмена'}, guest), {status: 404});
    await assert.rejects(call('/v1/w/records/delete', {kind: 'space', id: 'shared-test'}, guest), {status: 403});
    await call('/v1/w/records/delete', {kind: 'space', id: 'shared-test'});
    assert.equal((await call('/v1/w/invites', undefined, guest)).invitations.length, 0);
    const removed = await call('/v1/w/changes?since=0', undefined, guest);
    assert.ok(removed.deleted.some((d: any) => d.kind === 'space' && d.id === 'shared-test'));
});

test('локальную правку удалённой на сервере страницы можно восстановить', async () => {
    const initial = { spaceId: 's1', title: 'Удалят во время ввода', content: doc([]) };
    await call('/v1/w/pages/deleted-source', initial);
    await call('/v1/w/pages/deleted-source/delete', {});
    const local = { ...initial, title: 'Офлайн-правка' };
    const recovered = await call('/v1/w/pages/deleted-source/recover', { recoveryId: 'deleted-recovery', local });
    assert.equal(recovered.page.title, local.title);
    assert.equal(recovered.copy.title, local.title + ' — восстановленная копия');
    assert.equal((await call('/v1/w/pages/deleted-source')).title, local.title);
    const repeated = await call('/v1/w/pages/deleted-source/recover', { recoveryId: 'deleted-recovery', local });
    assert.equal(repeated.copy.id, recovered.copy.id);
});

test('трёхстороннее объединение сохраняет независимые правки и отклоняет конфликт', async () => {
    const initial = JSON.stringify({ blocks: [
        { id: 'a', type: 'paragraph', data: { text: 'один два' } },
        { id: 'b', type: 'paragraph', data: { text: 'другой' } },
    ] });
    await call('/v1/w/pages/merge-test', { spaceId: 's1', title: 'Совместная', content: initial });
    const base = await call('/v1/w/pages/merge-test');
    const first = JSON.stringify({ blocks: [
        { id: 'a', type: 'paragraph', data: { text: 'ОДИН два' } },
        { id: 'b', type: 'paragraph', data: { text: 'другой' } },
    ] });
    const second = JSON.stringify({ blocks: [
        { id: 'a', type: 'paragraph', data: { text: 'один два' } },
        { id: 'b', type: 'paragraph', data: { text: 'изменён' } },
    ] });
    await call('/v1/w/pages/merge-test/merge', { base, patch: { content: first } });
    const merged = await call('/v1/w/pages/merge-test/merge', { base, patch: { content: second } });
    assert.deepEqual(JSON.parse(merged.content).blocks.map((b: any) => b.data.text), ['ОДИН два', 'изменён']);
    const conflicting = JSON.stringify({ blocks: [
        { id: 'a', type: 'paragraph', data: { text: 'ИНАЧЕ два' } },
        { id: 'b', type: 'paragraph', data: { text: 'другой' } },
    ] });
    // Одно и то же слово заменили по-разному: сохраняются оба варианта, правка не отклоняется.
    const both = await call('/v1/w/pages/merge-test/merge', { base, patch: { content: conflicting } });
    assert.deepEqual(JSON.parse(both.content).blocks.map((b: any) => b.data.text), ['ОДИНИНАЧЕ два', 'изменён']);
    // Параллельное перемещение блоков по-прежнему не угадывается.
    const swapped = JSON.stringify({ blocks: [...JSON.parse(base.content).blocks].reverse() });
    const moved = await call('/v1/w/pages/merge-test/merge', { base: both, patch: { content: JSON.stringify({ blocks: [...JSON.parse(both.content).blocks].reverse() }) } });
    await assert.rejects(call('/v1/w/pages/merge-test/merge', { base, patch: { content: swapped.replace('один два', 'один два!') } }), { status: 409 });
    assert.equal((await call('/v1/w/pages/merge-test')).content, moved.content);
    const disjointBase = await call('/v1/w/pages/merge-test/merge', { base: moved, patch: { content: merged.content } });
    const changeStart = JSON.parse(merged.content), changeEnd = JSON.parse(merged.content);
    changeStart.blocks[0].data.text = 'НОВЫЙ ' + changeStart.blocks[0].data.text;
    changeEnd.blocks[0].data.text += ' конец';
    await call('/v1/w/pages/merge-test/merge', { base: disjointBase, patch: { content: JSON.stringify(changeStart) } });
    const combined = await call('/v1/w/pages/merge-test/merge', { base: disjointBase, patch: { content: JSON.stringify(changeEnd) } });
    assert.equal(JSON.parse(combined.content).blocks[0].data.text, 'НОВЫЙ ОДИН два конец');
});

// These are the production browser queues with independent client identities and a real HTTP server.
// @ts-expect-error Browser module has no declaration file.
const { PageSync } = await import('../../saturnweb/src/page-sync.js');
function memoryStorage() {
    const values = new Map<string, string>();
    return { get length() { return values.size; }, key: (i: number) => [...values.keys()][i],
        getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) };
}
test('два клиента: одновременный ввод, offline, reconnect и изоляция черновиков', async () => {
    const content = (a: string, b: string) => JSON.stringify({ blocks: [
        { id: 'a', type: 'paragraph', data: { text: a } }, { id: 'b', type: 'paragraph', data: { text: b } }
    ] });
    await call('/v1/w/pages/two-clients', { spaceId: 's1', title: 'Sync', content: content('A', 'B') });
    const storage = memoryStorage(); let offline = false;
    const a = new PageSync({ request: call, storage, scope: 'user', clientId: 'tab-a' });
    const b = new PageSync({ request: (path: string, body?: object) => {
        if (offline) return Promise.reject(Object.assign(new Error('offline'), { status: 0 })); return call(path, body);
    }, storage, scope: 'user', clientId: 'tab-b' });
    await Promise.all([a.load('two-clients'), b.load('two-clients')]);
    a.edit('two-clients', { content: content('A1', 'B') }); b.edit('two-clients', { content: content('A', 'B1') });
    assert.equal(storage.length, 2);
    await Promise.all([a.flush('two-clients'), b.flush('two-clients')]);
    assert.equal((await call('/v1/w/pages/two-clients')).content, content('A1', 'B1'));
    await Promise.all([a.load('two-clients'), b.load('two-clients')]);
    offline = true;
    b.edit('two-clients', { content: content('A1', 'B2 offline') }); await b.flush('two-clients');
    assert.equal(b.state('two-clients').status, 'offline');
    a.edit('two-clients', { content: content('A2 online', 'B1') }); await a.flush('two-clients');
    assert.equal(storage.length, 1); // A cannot erase B's draft.
    const reloaded = new PageSync({ request: call, storage, scope: 'user', clientId: 'tab-after-restart' });
    await reloaded.load('two-clients'); assert.equal(reloaded.busy('two-clients'), false);
    assert.equal(reloaded.drafts('two-clients').length, 1);
    offline = false; await b.flush('two-clients');
    assert.equal((await call('/v1/w/pages/two-clients')).content, content('A2 online', 'B2 offline'));
    assert.equal(storage.length, 0);
});

test('черновики других вкладок: уже сохранённый удаляется сам, восстановленный — исчезает', async () => {
    await call('/v1/w/pages/stale-draft', { spaceId: 's1', title: 'Base', content: '' });
    const storage = memoryStorage();
    // Вкладка закрылась, не успев убрать запись, хотя правка дошла до сервера.
    const closed = new PageSync({ request: call, storage, scope: 'u', clientId: 'closed' });
    await closed.load('stale-draft'); closed.edit('stale-draft', { title: 'Saved' });
    const leftover = storage.getItem(closed.key('stale-draft'));
    await closed.flush('stale-draft'); storage.setItem(closed.key('stale-draft'), leftover!);
    const fresh = new PageSync({ request: call, storage, scope: 'u', clientId: 'fresh' });
    await fresh.load('stale-draft');
    assert.equal(fresh.drafts('stale-draft').length, 0); assert.equal(storage.length, 0);
    // Настоящий несохранённый черновик виден, после восстановления исходная запись удаляется.
    const offline = new PageSync({ request: () => Promise.reject(Object.assign(new Error('offline'), { status: 0 })), storage, scope: 'u', clientId: 'offline' });
    offline.seed('stale-draft', await call('/v1/w/pages/stale-draft')); offline.edit('stale-draft', { title: 'Unsaved' });
    const drafts = fresh.drafts('stale-draft'); assert.equal(drafts.length, 1);
    fresh.restore('stale-draft', drafts[0]); await fresh.flush('stale-draft');
    assert.equal((await call('/v1/w/pages/stale-draft')).title, 'Unsaved');
    assert.equal(fresh.drafts('stale-draft').length, 0); assert.equal(storage.length, 0);
});

test('конфликт восстанавливается идемпотентной копией, исходная страница не меняется', async () => {
    await call('/v1/w/pages/recovery-source', { spaceId: 's1', title: 'Base', content: '' });
    const storage = memoryStorage(), a = new PageSync({ request: call, storage, scope: 'u', clientId: 'a' });
    const b = new PageSync({ request: call, storage, scope: 'u', clientId: 'b' });
    await Promise.all([a.load('recovery-source'), b.load('recovery-source')]);
    // Значок не склеивается и не выбирается молча: одновременная смена — конфликт.
    a.edit('recovery-source', { title: 'First', icon: '🍎' }); b.edit('recovery-source', { title: 'Second', icon: '🍌' });
    await a.flush('recovery-source'); await b.flush('recovery-source');
    assert.equal(b.state('recovery-source').status, 'conflict');
    const recovered = await b.recover('recovery-source', 'recovery-operation');
    assert.equal(recovered.copy.title, 'Second — восстановленная копия');
    assert.equal(b.state('recovery-source').base.title, 'First');
    assert.equal(b.visible('recovery-source').title, 'First');
    assert.deepEqual(b.state('recovery-source').patch, {});
    const again = await call('/v1/w/pages/recovery-source/recover', { recoveryId: 'recovery-operation', local: {title:'Do not duplicate',content:''} });
    assert.equal(again.copy.id, recovered.copy.id);
    assert.equal((await call('/v1/w/pages/recovery-source')).title, 'First');
    assert.equal(b.busy('recovery-source'), false);
});

test('новый ввод во время запроса и потерянный ответ не теряют правки', async () => {
    await call('/v1/w/pages/delayed', { spaceId:'s1', title:'Base', content:'' });
    let release: () => void = () => {}, captured: () => void = () => {};
    const started = new Promise<void>(r => captured = r), gate = new Promise<void>(r => release = r);
    let delay = true;
    const a = new PageSync({ storage: memoryStorage(), scope:'u', clientId:'a', request: async (path: string, body?: object) => {
        const result = await call(path, body);
        if (body && delay) { delay = false; captured(); await gate; }
        return result;
    }});
    await a.load('delayed'); a.edit('delayed', {title:'First'});
    const sending = a.flush('delayed'); await started;
    a.edit('delayed', {title:'First plus typing'}); release(); await sending;
    assert.equal((await call('/v1/w/pages/delayed')).title, 'First plus typing');
    let lose = true;
    const b = new PageSync({ storage: memoryStorage(), scope:'u', clientId:'b', request: async (path: string, body?: object) => {
        const result = await call(path, body);
        if (body && lose) { lose = false; throw new Error('response lost'); } return result;
    }});
    await b.load('delayed'); b.edit('delayed', {title:'Final'}); await b.flush('delayed');
    assert.equal(b.state('delayed').status, 'offline'); await b.flush('delayed');
    assert.equal((await call('/v1/w/pages/delayed')).title, 'Final'); assert.equal(b.busy('delayed'), false);
});

test('публичная ссылка: просмотр без входа, обновление и отзыв', async () => {
    await call('/v1/w/pages/public-test', { spaceId: 's1', title: 'Открытая', content: doc([]) });
    assert.equal((await call('/v1/w/pages/public-test/public')).token, null);
    const { token: link } = await call('/v1/w/pages/public-test/public', {});
    assert.equal((await call('/v1/w/pages/public-test/public', {})).token, link);
    assert.equal((await call('/v1/w/public/' + link, undefined, '')).title, 'Открытая');
    // Как в приложении: на всю ширину по умолчанию, узкая — только если владелец выключил.
    assert.equal((await call('/v1/w/public/' + link, undefined, '')).wide, true);
    await call('/v1/w/records', { kind: 'setting', id: 'page.public-test.wide', data: { value: '0' } });
    assert.equal((await call('/v1/w/public/' + link, undefined, '')).wide, false);
    await call('/v1/w/records', { kind: 'setting', id: 'page.public-test.wide', data: { value: '1' } });
    assert.equal((await call('/v1/w/public/' + link, undefined, '')).wide, true);
    await call('/v1/w/pages/public-test', { title: 'Изменена' });
    assert.equal((await call('/v1/w/public/' + link, undefined, '')).title, 'Изменена');
    const commented = JSON.stringify({ blocks: [{ id: 'b1', type: 'paragraph', data: { text: 'Итог <ins class="saturn-comment" data-comment="c1">30</ins> задач' } }],
        comments: [{ id: 'c1', author: { id: 'u', name: 'Анна' }, text: 'Проверьте', at: 1, replies: [] }] });
    await call('/v1/w/pages/public-test', { content: commented });
    const shown = JSON.parse((await call('/v1/w/public/' + link, undefined, '')).content);
    assert.equal(shown.comments, undefined);
    assert.equal(shown.blocks[0].data.text, 'Итог 30 задач');
    await call('/v1/w/pages/public-test/public', { revoke: true });
    await assert.rejects(call('/v1/w/public/' + link, undefined, ''), { status: 404 });
    const next = (await call('/v1/w/pages/public-test/public', {})).token;
    assert.notEqual(next, link);
    await call('/v1/w/pages/public-test/delete', {});
    await assert.rejects(call('/v1/w/public/' + next, undefined, ''), { status: 404 });
});

test('задачи как отдельные записи kind=task: запись, чтение, удаление', async () => {
    const due = Date.now() + 86400000;
    await call('/v1/w/records', { kind: 'task', id: 't1', data: { title: 'Купить молоко', notes: '', done: false, due, priority: 'high', spaceId: 's1', pageId: null }, sort: 1 });
    await call('/v1/w/records', { kind: 'task', id: 't2', data: { title: 'Без срока', notes: 'потом', done: false, due: null, priority: 'none', spaceId: 's1', pageId: null }, sort: 2 });
    let boot = await call('/v1/w/bootstrap');
    assert.equal(boot.task.length, 2);
    assert.equal(boot.task[0].title, 'Купить молоко');
    assert.equal(boot.task[0].priority, 'high');
    assert.equal(boot.task[0].due, due);

    await call('/v1/w/records', { kind: 'task', id: 't1', data: { title: 'Купить молоко', notes: '', done: true, due, priority: 'high', spaceId: 's1', pageId: null }, sort: 1 });
    boot = await call('/v1/w/bootstrap');
    assert.equal(boot.task.find((t: any) => t.id === 't1').done, true);

    await call('/v1/w/records/delete', { kind: 'task', id: 't1' });
    boot = await call('/v1/w/bootstrap');
    assert.equal(boot.task.length, 1);
    assert.equal(boot.task[0].id, 't2');
});
