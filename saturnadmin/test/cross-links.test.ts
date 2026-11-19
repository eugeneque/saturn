import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-crosslinks-'));
process.env.ADMIN_EMAILS = 'owner@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const { signBody } = await import('../src/workitems.ts');

const server = createApp();
let base = '';
let owner = '', dev = '', mod = '';

async function call(path: string, body?: object, auth = owner) {
    const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
    return data;
}
const put = (id: string, data: object, auth = owner) => call('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', projectId: 'meter', ...data } }, auth);
const task = async (id: string, auth = owner) => (await call('/v1/w/bootstrap', undefined, auth)).task.find((t: any) => t.id === id);

function signup(id: string, email: string, name: string) {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, name, Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
    return createSession('app', id, '', 'web');
}

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    owner = signup('owner', 'owner@saturn.test', 'Анна Архитектор');
    dev = signup('dev', 'ivan@saturn.test', 'Иван Разработчик');
    mod = signup('mod', 'olga@saturn.test', 'Ольга Модератор');
    await call('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Миртек', type: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'meter', data: { spaceId: 'team', parentId: null, name: 'Счётчик', type: 'project', code: 'MTR' } });
    await call('/v1/w/records', { kind: 'folder', id: 'other', data: { spaceId: 'team', parentId: null, name: 'Модем', type: 'project', code: 'MDM' } });
    for (const [token, email] of [[dev, 'ivan@saturn.test'], [mod, 'olga@saturn.test']]) {
        await call('/v1/w/invites', { spaceId: 'team', email });
        const invite = (await call('/v1/w/invites', undefined, token)).invitations[0];
        await call(`/v1/w/invites/${invite.id}/respond`, { action: 'accept' }, token);
    }
    await call('/v1/w/spaces/team/role', { userId: 'mod', role: 'moderator' });
});
after(() => server.close());


const put2 = (id: string, projectId: string, data: object, auth = owner) => call('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', type: 'task', title: id, ...data, projectId } }, auth);

test('связь между проектами: видна с обеих сторон, в истории обоих, переживает перенос', async () => {
    await put2('req', 'meter', { type: 'task', title: 'Требование' });
    await put2('tst', 'other', { type: 'task', title: 'Прогон', relations: [{ type: 'relates', to: 'req' }] });
    const req = await task('req');
    // История цели: событие связи без названия второго элемента.
    const ev = req.history.find((e: any) => e.type === 'link');
    assert.ok(ev && ev.item === 'tst' && ev.rel === 'relates' && !('title' in ev));
    // Обратная сторона отдаётся сервером с проектом.
    const links = (await call('/v1/w/items/MTR-1/links')).links;
    assert.deepEqual(links.map((l: any) => [l.direction, l.projectCode, l.accessible]), [['in', 'MDM', true]]);
    // Перенос элемента в другой проект связь не теряет.
    await put2('tst', 'meter', { ...(await task('tst')) });
    assert.equal((await call('/v1/w/items/req/links')).links[0].projectCode, 'MTR');
    await put2('tst', 'other', { ...(await task('tst')) });
    // Снятие связи пишется в историю обоих.
    await put2('tst', 'other', { ...(await task('tst')), relations: [] });
    assert.ok((await task('req')).history.some((e: any) => e.type === 'link.removed'));
    assert.deepEqual((await call('/v1/w/items/req/links')).links, []);
});

test('фильтры и матрица трассировки по нескольким проектам', async () => {
    await put2('r2', 'meter', { type: 'task', title: 'Без прогона' });
    await put2('t2', 'other', { type: 'task', title: 'Прогон 2', relations: [{ type: 'relates', to: 'req' }, { type: 'blocks', to: 'r2' }], versionId: null });
    const keys = async (qs: string) => (await call('/v1/w/items?' + qs)).items.map((i: any) => i.id).sort();
    assert.deepEqual(await keys('project=MTR&noLink=any'), []);
    assert.deepEqual(await keys('project=MTR&noLink=blocked-by'), ['req']);
    assert.deepEqual(await keys('hasLink=blocks'), ['t2']);
    assert.deepEqual(await keys('project=MTR&hasLink=relates:task'), ['req']);
    await assert.rejects(call('/v1/w/items?hasLink=nope'), { status: 400 });
    const trace = await call('/v1/w/trace?from=MTR&to=MDM');
    const row = trace.rows.find((r: any) => r.item.id === 'req');
    assert.deepEqual(row.links.map((l: any) => [l.id, l.direction]), [['t2', 'in']]);
    const csv = await (await fetch(base + '/v1/w/trace?from=MTR&format=csv', { headers: { authorization: `Bearer ${owner}` } })).text();
    assert.match(csv, /Ключ,Название/);
});

test('закрытый проект: связь видна как факт, содержимое не раскрывается, новую связь не поставить', async () => {
    await call('/v1/w/projects/other/access', { userId: 'dev', permission: 'none' });
    // dev не видит проект «Модем»: связь req ← t2 есть, но без содержимого.
    const links = (await call('/v1/w/items/req/links', undefined, dev)).links;
    assert.deepEqual(links.map((l: any) => ({ ...l })), [{ type: 'relates', direction: 'in', accessible: false }]);
    const closed = (await call('/v1/w/bootstrap', undefined, dev)).closedLinks;
    assert.deepEqual(closed.req, [{ type: 'relates' }]);
    const hist = (await call('/v1/w/items/req/history', undefined, dev)).history.filter((e: any) => e.type === 'link');
    assert.ok(hist.length && hist.every((e: any) => e.item === null && e.accessible === false));
    // Поставить связь на недоступный проект нельзя; ответ не отличается от «не найден».
    await assert.rejects(put2('r2', 'meter', { ...(await task('r2', dev)), relations: [{ type: 'relates', to: 't2' }] }, dev), /Связанный элемент не найден/);
    // Прежняя связь у недоступного элемента сохраняется при правке видимого.
    await put2('req', 'meter', { ...(await task('req', dev)), title: 'Требование 2' }, dev);
    assert.deepEqual((await call('/v1/w/items/req/links')).links.map((l: any) => [l.id, l.accessible]), [['t2', true]]);
});

test('группы проектов: создаёт владелец, удаление возвращает проекты в общий список', async () => {
    await call('/v1/w/records', { kind: 'pgroup', id: 'g1', data: { spaceId: 'team', name: 'Изделия' } });
    await assert.rejects(call('/v1/w/records', { kind: 'pgroup', id: 'g2', data: { spaceId: 'team', name: 'Чужая' } }, mod), { status: 403 });
    const meter = (await call('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'meter');
    await call('/v1/w/records', { kind: 'folder', id: 'meter', data: { ...meter, groupId: 'g1' } });
    const boot = await call('/v1/w/bootstrap');
    assert.equal(boot.folder.find((f: any) => f.id === 'meter').groupId, 'g1');
    assert.deepEqual(boot.pgroup.map((g: any) => g.name), ['Изделия']);
    // Группа неизвестного проекта не появляется у участника без доступа к её проектам.
    await call('/v1/w/projects/meter/access', { userId: 'dev', permission: 'none' });
    assert.deepEqual((await call('/v1/w/bootstrap', undefined, dev)).pgroup, []);
    await call('/v1/w/records/delete', { kind: 'pgroup', id: 'g1' });
    const after = (await call('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'meter');
    assert.equal(after.groupId, undefined);
});
