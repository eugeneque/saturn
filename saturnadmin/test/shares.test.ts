import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-shares-'));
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
    if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
    return data;
}

function signup(id: string, email: string, name: string) {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, name, Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
    return createSession('app', id, '', 'web');
}

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    boss = signup('boss', 'boss@saturn.test', 'Босс');
    guest = signup('guest', 'guest@test.local', 'Гость');
});
after(() => server.close());

const doc = (blocks: object[]) => JSON.stringify({ blocks });

test('шара страницы по email: доступ, правка, отзыв', async () => {
    await call('/v1/w/records', { kind: 'space', id: 'personal', data: { name: 'Личное', type: 'personal' } });
    await call('/v1/w/pages/secret', { spaceId: 'personal', title: 'План запуска', content: doc([{ type: 'paragraph', data: { text: 'Тайна' } }]) });

    // Нельзя поделиться с несуществующим пользователем и с самим собой.
    await assert.rejects(call('/v1/w/pages/secret/share', { email: 'nobody@test.local' }), { status: 404 });
    await assert.rejects(call('/v1/w/pages/secret/share', { email: 'BOSS@saturn.test' }), { status: 400 });

    // Владелец открывает страницу гостю (email регистронезависим).
    await call('/v1/w/pages/secret/share', { email: 'GUEST@test.local' });
    const shares = (await call('/v1/w/pages/secret/shares')).shares;
    assert.equal(shares.length, 1);
    assert.equal(shares[0].email, 'guest@test.local');

    // У гостя страница в «Сторонних» вместе с данными владельца.
    const boot = await call('/v1/w/bootstrap', undefined, guest);
    assert.equal(boot.sharedPages.length, 1);
    assert.equal(boot.sharedPages[0].id, 'secret');
    assert.equal(boot.sharedPages[0].title, 'План запуска');
    assert.equal(boot.sharedPages[0].owner.email, 'boss@saturn.test');
    // В собственный список страниц гостю страница не попадает.
    assert.equal(boot.pages.filter((p: any) => p.id === 'secret').length, 0);

    // Гость читает страницу. Прямая правка без объединения отклоняется (409) — клиент проходит
    // через POST pages/:id/merge, это покрыто e2e-сценарием.
    assert.equal((await call('/v1/w/pages/secret', undefined, guest)).title, 'План запуска');
    await assert.rejects(call('/v1/w/pages/secret', { title: 'План запуска v2' }, guest), { status: 409 });

    // …но не управляет доступом и публичной ссылкой.
    await assert.rejects(call('/v1/w/pages/secret/shares', undefined, guest), { status: 403 });
    await assert.rejects(call('/v1/w/pages/secret/share', { email: 'boss@saturn.test' }, guest), { status: 403 });
    await assert.rejects(call(`/v1/w/pages/secret/public`, { revoke: false }, guest), { status: 403 });

    // Отзыв шары: доступ исчезает полностью.
    await call('/v1/w/pages/secret/share/delete', { email: 'guest@test.local' });
    await assert.rejects(call('/v1/w/pages/secret', undefined, guest), { status: 404 });
    assert.equal((await call('/v1/w/bootstrap', undefined, guest)).sharedPages.length, 0);
});

test('командное пространство: участники в bootstrap, проект только в корне', async () => {
    await call('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' } });
    await call('/v1/w/invites', { spaceId: 'team', email: 'guest@test.local' });
    const pending = (await call('/v1/w/invites', undefined, guest)).invitations;
    await call(`/v1/w/invites/${pending[0].id}/respond`, { action: 'accept' }, guest);

    // У обоих участников в bootstrap есть список участников пространства (исполнители задач).
    for (const auth of [boss, guest]) {
        const members = (await call('/v1/w/bootstrap', undefined, auth)).members.team;
        assert.ok(members.some((m: any) => m.email === 'boss@saturn.test'));
        assert.ok(members.some((m: any) => m.email === 'guest@test.local'));
    }

    // Проект нельзя создать внутри папки — только в корне пространства; папку в проекте — можно.
    await call('/v1/w/records', { kind: 'folder', id: 'fold1', data: { spaceId: 'team', parentId: null, name: 'Папка', type: 'folder' } });
    await assert.rejects(
        call('/v1/w/records', { kind: 'folder', id: 'proj1', data: { spaceId: 'team', parentId: 'fold1', name: 'Проект', type: 'project' } }),
        { status: 400 });
    await call('/v1/w/records', { kind: 'folder', id: 'proj1', data: { spaceId: 'team', parentId: null, name: 'Проект', type: 'project' } });
    await call('/v1/w/records', { kind: 'folder', id: 'fold2', data: { spaceId: 'team', parentId: 'proj1', name: 'Внутри проекта', type: 'folder' } });
});
