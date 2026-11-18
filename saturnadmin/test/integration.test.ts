import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-integration-'));
process.env.ADMIN_EMAILS = 'owner@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

const server = createApp();
let base = '', owner = '', other = '';

async function raw(path: string, token: string, body?: object, headers: Record<string, string> = {}) {
    return fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...headers }, body: body ? JSON.stringify(body) : undefined });
}
async function call(path: string, token: string, body?: object) {
    const r = await raw(path, token, body);
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status, code: data.code });
    return data;
}
function signup(id: string, email: string, name: string) {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, name, Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
    return createSession('app', id, '', 'web');
}

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    owner = signup('owner', 'owner@saturn.test', 'Анна Архитектор');
    other = signup('other', 'other@saturn.test', 'Пётр Посторонний');
    await call('/v1/w/records', owner, { kind: 'space', id: 'team', data: { name: 'Миртек', type: 'team' } });
    await call('/v1/w/records', owner, { kind: 'folder', id: 'meter', data: { spaceId: 'team', parentId: null, name: 'Счётчик', type: 'project', code: 'MTR',
        types: ['task', 'requirement'], fields: [{ id: 'ext', name: 'Внешний идентификатор', kind: 'text', types: ['requirement'] }] } });
});
after(() => server.close());

test('сервисный токен: выпуск, срок, право, отзыв и границы доступа', async () => {
    await assert.rejects(call('/v1/w/service-tokens', owner, { name: '' }), { status: 400 });
    await assert.rejects(call('/v1/w/service-tokens', owner, { name: 'CI', days: 9999 }), { status: 400 });
    const ro = await call('/v1/w/service-tokens', owner, { name: 'Чтение', scope: 'read', days: 30 });
    const rw = await call('/v1/w/service-tokens', owner, { name: 'Запись', scope: 'write', days: 30 });
    assert.match(ro.token, /^sat_/);
    assert.ok(ro.expiresAt > Date.now());
    // Токен только для чтения не пишет, пишущий — пишет.
    await assert.rejects(call('/v1/w/items', ro.token, { project: 'MTR', title: 'x' }), { status: 403, code: 'service_read_only' });
    const item = await call('/v1/w/items', rw.token, { project: 'MTR', title: 'Точность 1.0', type: 'requirement', fields: { ext: 'REQ-001' } });
    assert.equal(item.key, 'MTR-1');
    assert.equal(item.fields.ext, 'REQ-001');
    assert.equal(item.author.id, 'owner');
    assert.ok(item.createdAt > 0 && item.updatedAt >= item.createdAt);
    assert.equal((await call('/v1/w/items/MTR-1', ro.token)).id, item.id);
    // Почта, секреты, MCP и выпуск токенов сервисному токену закрыты.
    for (const [path, body] of [['/v1/w/secrets/reveal', {}], ['/v1/w/mail/messages'], ['/v1/w/mcp'], ['/v1/w/service-tokens'], ['/v1/w/caldav', {}]] as [string, object?][]) {
        await assert.rejects(call(path, rw.token, body), { status: 403 }, path);
    }
    await assert.rejects(call('/v1/w/service-tokens', rw.token, { name: 'x' }), { status: 403 });
    assert.equal((await call('/v1/w/service-tokens', owner)).tokens.length, 2);
    // Отзыв действует сразу.
    await call(`/v1/w/service-tokens/${ro.id}/revoke`, owner, {});
    await assert.rejects(call('/v1/w/items', ro.token), { status: 401 });
    await assert.rejects(call(`/v1/w/service-tokens/${ro.id}/revoke`, owner, {}), { status: 404 });
    // Истёкший токен не принимается.
    run('UPDATE w_service_tokens SET expires_at = ? WHERE id = ?', Date.now() - 1, rw.id);
    await assert.rejects(call('/v1/w/items', rw.token), { status: 401 });
});

test('выборка элементов: фильтры, сортировка, страницы, поля, история', async () => {
    const token = (await call('/v1/w/service-tokens', owner, { name: 'Синхронизация', scope: 'write' })).token;
    for (let i = 2; i <= 5; i++) await call('/v1/w/items', token, { project: 'meter', title: `Элемент ${i}`, type: i % 2 ? 'task' : 'requirement', fields: i % 2 ? undefined : { ext: `REQ-00${i}` } });
    const all = await call('/v1/w/items?project=MTR&sort=number', token);
    assert.equal(all.total, 5);
    assert.deepEqual(all.items.map((i: any) => i.key), ['MTR-1', 'MTR-2', 'MTR-3', 'MTR-4', 'MTR-5']);
    const page = await call('/v1/w/items?project=MTR&sort=-number&limit=2&offset=1', token);
    assert.deepEqual(page.items.map((i: any) => i.key), ['MTR-4', 'MTR-3']);
    assert.equal(page.total, 5);
    // Поиск по внешнему идентификатору и по типу.
    const byExt = await call('/v1/w/items?field.ext=REQ-004', token);
    assert.deepEqual(byExt.items.map((i: any) => i.key), ['MTR-4']);
    assert.equal((await call('/v1/w/items?type=task', token)).total, 2);
    assert.equal((await call('/v1/w/items?q=элемент 3', token)).items[0].key, 'MTR-3');
    assert.equal((await call(`/v1/w/items?updatedSince=${Date.now() + 1000}`, token)).total, 0);
    await assert.rejects(call('/v1/w/items?sort=bogus', token), { status: 400 });
    // Изменение и история.
    const upd = await call('/v1/w/items/MTR-4', token, { fields: { ext: 'REQ-004A' }, priority: 'high' });
    assert.equal(upd.fields.ext, 'REQ-004A');
    const { history } = await call('/v1/w/items/MTR-4/history', token);
    assert.ok(history.some((e: any) => e.type === 'created'));
    assert.ok(history.some((e: any) => e.type === 'field' && e.field === 'fields.ext' && e.from === 'REQ-004' && e.to === 'REQ-004A'));
    assert.ok(history.every((e: any) => e.at > 0 && e.by?.id));
    // Комментарий.
    const { comments } = await call('/v1/w/items/MTR-4/comments', token, { text: 'Уточнение из внешней системы' });
    assert.equal(comments.length, 1);
    assert.equal((await call('/v1/w/items/MTR-4', token)).commentsCount, 1);
    // Посторонний не видит чужие элементы.
    assert.equal((await call('/v1/w/items', other)).total, 0);
    await assert.rejects(call('/v1/w/items/MTR-4', other), { status: 404 });
});

test('вложения: подписанная ссылка и проверка права при FILES_SIGNED', async () => {
    const up = await fetch(`${base}/v1/w/files?name=log.txt`, { method: 'POST', headers: { authorization: `Bearer ${owner}`, 'content-type': 'text/plain' }, body: 'протокол' });
    const file = await up.json();
    assert.equal((await fetch(base + file.url)).status, 200);
    config.signedFiles = true;
    try {
        assert.equal((await fetch(base + file.url)).status, 401);
        assert.equal((await raw(file.url, other)).status, 403);
        assert.equal((await raw(file.url, owner)).status, 200);
        const link = await call(`/v1/w/files/${file.id}/link`, owner);
        assert.equal(await (await fetch(base + link.url)).text(), 'протокол');
        assert.equal((await fetch(base + link.url.replace(/sig=.{4}/, 'sig=AAAA'))).status, 401);
        await assert.rejects(call(`/v1/w/files/${file.id}/link`, other), { status: 403 });
    } finally { config.signedFiles = false; }
});

test('корзина: удалённая задача возвращается с ключом, историей и комментариями', async () => {
    const token = (await call('/v1/w/service-tokens', owner, { name: 'Корзина', scope: 'write' })).token;
    const t = await call('/v1/w/items', token, { project: 'MTR', title: 'Удаляемая' });
    await call(`/v1/w/items/${t.key}/comments`, token, { text: 'Важно' });
    await call('/v1/w/records/delete', owner, { kind: 'task', id: t.id });
    await assert.rejects(call(`/v1/w/items/${t.id}`, token), { status: 404 });
    const { items, retentionDays } = await call('/v1/w/trash', token);
    assert.equal(retentionDays, 30);
    const entry = items.find((i: any) => i.taskId === t.id);
    assert.equal(entry.key, t.key);
    assert.equal(entry.deletedBy.id, 'owner');
    assert.ok(entry.expiresAt > entry.deletedAt);
    assert.equal((await call('/v1/w/trash', other)).items.length, 0);
    await assert.rejects(call(`/v1/w/trash/${entry.id}/restore`, other, {}), { status: 404 });
    const back = await call(`/v1/w/trash/${entry.id}/restore`, token, {});
    assert.equal(back.key, t.key);
    assert.equal(back.commentsCount, 1);
    const { history } = await call(`/v1/w/items/${t.key}/history`, token);
    assert.ok(history.some((e: any) => e.type === 'created') && history.some((e: any) => e.type === 'restored'));
    assert.equal((await call('/v1/w/trash', token)).items.some((i: any) => i.taskId === t.id), false);
    // Окончательное удаление.
    await call('/v1/w/records/delete', owner, { kind: 'task', id: t.id });
    const again = (await call('/v1/w/trash', token)).items.find((i: any) => i.taskId === t.id);
    await call(`/v1/w/trash/${again.id}/purge`, owner, {});
    assert.equal((await call('/v1/w/trash', token)).items.some((i: any) => i.taskId === t.id), false);
});

test('задача ↔ страница: явная ссылка и упоминание #task: видны с обеих сторон', async () => {
    const token = (await call('/v1/w/service-tokens', owner, { name: 'Документация', scope: 'write' })).token;
    const t = await call('/v1/w/items', token, { project: 'MTR', title: 'Требование к точности' });
    const mention = await call('/v1/w/items', token, { project: 'MTR', title: 'Упомянутая в тексте' });
    await call('/v1/w/pages/spec', owner, { spaceId: 'team', title: 'ТЗ счётчика', content: '{}' });
    await call('/v1/w/pages/notes', owner, { spaceId: 'team', title: 'Заметки', content: `Смотри #task:${mention.key.toLowerCase()} и ${t.key}` });
    await assert.rejects(call(`/v1/w/items/${t.key}`, token, { pageLinks: ['nope'] }), { status: 400 });
    const upd = await call(`/v1/w/items/${t.key}`, token, { pageLinks: ['spec'] });
    assert.deepEqual(upd.pageLinks, ['spec']);
    assert.deepEqual((await call(`/v1/w/items/${t.key}/pages`, token)).pages.map((p: any) => [p.id, p.via]), [['spec', 'link']]);
    assert.deepEqual((await call(`/v1/w/items/${mention.key}/pages`, token)).pages.map((p: any) => [p.id, p.via]), [['notes', 'mention']]);
    // Со стороны страницы.
    assert.deepEqual((await call('/v1/w/pages/spec/tasks', token)).tasks.map((x: any) => [x.key, x.via]), [[t.key, 'link']]);
    assert.deepEqual((await call('/v1/w/pages/notes/tasks', token)).tasks.map((x: any) => x.key).sort(), [mention.key]);
    // Изменение ссылок попадает в историю.
    const { history } = await call(`/v1/w/items/${t.key}/history`, token);
    assert.ok(history.some((e: any) => e.type === 'field' && e.field === 'pageLinks'));
    // Посторонний не видит страницу и связи.
    await assert.rejects(call('/v1/w/pages/spec/tasks', other), { status: 404 });
});

test('корзина страниц: удалённая страница возвращается с содержимым на прежнее место', async () => {
    await call('/v1/w/records', owner, { kind: 'folder', id: 'docs', data: { spaceId: 'team', parentId: 'meter', name: 'Документы', type: 'folder' } });
    await call('/v1/w/pages/trashed', owner, { spaceId: 'team', folderId: 'docs', title: 'Методика', icon: '📘', content: '{"blocks":[]}' });
    await call('/v1/w/pages/trashed/delete', owner, {});
    const only = await call('/v1/w/trash?kind=page', owner);
    const entry = only.items.find((i: any) => i.itemId === 'trashed');
    assert.equal(entry.kind, 'page');
    assert.equal(entry.title, 'Методика');
    assert.equal(entry.project, 'meter');
    assert.equal((await call('/v1/w/trash?kind=task', owner)).items.some((i: any) => i.itemId === 'trashed'), false);
    await assert.rejects(call('/v1/w/trash?kind=x', owner), { status: 400 });
    // Посторонний не видит и не возвращает.
    assert.equal((await call('/v1/w/trash', other)).items.length, 0);
    await assert.rejects(call(`/v1/w/trash/${entry.id}/restore`, other, {}), { status: 404 });
    const back = await call(`/v1/w/trash/${entry.id}/restore`, owner, {});
    assert.equal(back.kind, 'page');
    const p = await call('/v1/w/pages/trashed', owner);
    assert.equal(p.title, 'Методика');
    assert.equal(p.icon, '📘');
    assert.equal(p.folderId, 'docs');
    assert.equal(p.content, '{"blocks":[]}');
    assert.equal((await call('/v1/w/trash?kind=page', owner)).items.some((i: any) => i.itemId === 'trashed'), false);
    // Папку удалили, пока страница в корзине — страница вернётся в корень проекта.
    await call('/v1/w/pages/trashed/delete', owner, {});
    await call('/v1/w/records/delete', owner, { kind: 'folder', id: 'docs' });
    const again = (await call('/v1/w/trash?kind=page', owner)).items.find((i: any) => i.itemId === 'trashed');
    await call(`/v1/w/trash/${again.id}/restore`, owner, {});
    assert.equal((await call('/v1/w/pages/trashed', owner)).folderId, 'meter');
    // Окончательное удаление.
    await call('/v1/w/pages/trashed/delete', owner, {});
    const last = (await call('/v1/w/trash?kind=page', owner)).items.find((i: any) => i.itemId === 'trashed');
    await call(`/v1/w/trash/${last.id}/purge`, owner, {});
    assert.equal((await call('/v1/w/trash?kind=page', owner)).items.some((i: any) => i.itemId === 'trashed'), false);
});
