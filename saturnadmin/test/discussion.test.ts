import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-discussion-'));
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

const server = createApp();
let base = '', owner = '', guest = '', stranger = '';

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
function signup(id: string, email: string, name: string) {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, name, Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
    return createSession('app', id, '', 'web');
}

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    owner = signup('owner', 'owner@test.local', 'Анна');
    guest = signup('guest', 'guest@test.local', 'Борис');
    stranger = signup('stranger', 'stranger@test.local', 'Чужой');
    await call('/v1/w/records', { kind: 'space', id: 'personal', data: { name: 'Личное' } });
    await call('/v1/w/pages/doc', { spaceId: 'personal', title: 'Поход', content: JSON.stringify({ blocks: [] }) });
    await call('/v1/w/pages/doc/share', { email: 'guest@test.local' });
});
after(() => server.close());

test('комментарии, ответы, реакции и уведомление об ответе', async () => {
    const first = await call('/v1/w/pages/doc/comments', { text: '  Камни слишком геометричные  ' });
    assert.equal(first.comments.length, 1);
    assert.equal(first.comments[0].text, 'Камни слишком геометричные');
    assert.equal(first.comments[0].author.name, 'Анна');
    assert.equal(first.comments[0].author.email, undefined);

    // Чужой не видит обсуждение и не может писать.
    await assert.rejects(call('/v1/w/pages/doc/comments', undefined, stranger), { status: 404 });
    await assert.rejects(call('/v1/w/pages/doc/comments', { text: 'привет' }, stranger), { status: 404 });
    await assert.rejects(call(`/v1/w/comments/${first.id}/react`, { emoji: '👍' }, stranger), { status: 404 });

    // Гость отвечает — владельцу приходит уведомление.
    const reply = await call('/v1/w/pages/doc/comments', { text: 'Согласен', replyTo: first.id }, guest);
    const r1 = reply.comments.find((c: any) => c.id === reply.id);
    assert.equal(r1.parentId, first.id);
    let inbox = await call('/v1/w/notifications');
    assert.equal(inbox.unread, 1);
    assert.equal(inbox.notifications[0].kind, 'reply');
    assert.equal(inbox.notifications[0].actor.name, 'Борис');
    assert.equal(inbox.notifications[0].pageTitle, 'Поход');
    assert.equal(inbox.notifications[0].preview, 'Согласен');
    assert.equal((await call('/v1/w/notifications', undefined, guest)).unread, 0, 'себе за свои ответы не уведомляем');

    // Ответ на ответ: ветка та же, уведомление — автору ответа, с именем адресата.
    const deep = await call('/v1/w/pages/doc/comments', { text: 'Может, это стиль', replyTo: reply.id });
    const d = deep.comments.find((c: any) => c.id === deep.id);
    assert.equal(d.parentId, first.id);
    assert.equal(d.replyToName, 'Борис');
    assert.equal((await call('/v1/w/notifications', undefined, guest)).unread, 1);

    // Реакции: переключаются, считаются по людям.
    await call(`/v1/w/comments/${first.id}/react`, { emoji: '👍' });
    let list = await call(`/v1/w/comments/${first.id}/react`, { emoji: '👍' }, guest);
    let top = list.comments.find((c: any) => c.id === first.id);
    assert.deepEqual(top.reactions.map((r: any) => [r.emoji, r.count, r.mine]), [['👍', 2, true]]);
    list = await call(`/v1/w/comments/${first.id}/react`, { emoji: '👍' }, guest);
    top = list.comments.find((c: any) => c.id === first.id);
    assert.deepEqual(top.reactions.map((r: any) => [r.emoji, r.count, r.mine]), [['👍', 1, false]]);
    await assert.rejects(call(`/v1/w/comments/${first.id}/react`, { emoji: 'abc' }), { status: 400 });
    await assert.rejects(call(`/v1/w/comments/${first.id}/react`, { emoji: '<b>' }), { status: 400 });

    // Прочитано.
    inbox = await call('/v1/w/notifications/read', {});
    assert.equal(inbox.unread, 0);

    // Править чужое нельзя; удалить своё — можно; владелец страницы удаляет любое.
    await assert.rejects(call(`/v1/w/comments/${first.id}`, { text: 'взлом' }, guest), { status: 403 });
    await call(`/v1/w/comments/${reply.id}`, { text: 'Полностью согласен' }, guest);
    list = await call('/v1/w/pages/doc/comments', undefined, guest);
    assert.ok(list.comments.find((c: any) => c.id === reply.id).edited);
    await assert.rejects(call(`/v1/w/comments/${deep.id}/delete`, {}, guest), { status: 403 });
    list = await call(`/v1/w/comments/${first.id}/delete`, {});
    const stub = list.comments.find((c: any) => c.id === first.id);
    assert.equal(stub.deleted, true, 'корень с ответами остаётся заглушкой');
    assert.equal(stub.text, '');
    list = await call(`/v1/w/comments/${reply.id}/delete`, {});
    list = await call(`/v1/w/comments/${deep.id}/delete`, {});
    assert.equal(list.comments.length, 0, 'без живых ответов заглушка пропадает');
    assert.equal((await call('/v1/w/notifications', undefined, guest)).notifications.length, 0, 'уведомления удалённых комментариев исчезают');

    // Отозванный доступ — обсуждение недоступно, уведомления скрыты.
    await call('/v1/w/pages/doc/comments', { text: 'Ещё мысль' }, guest);
    await call('/v1/w/pages/doc/share/delete', { email: 'guest@test.local' });
    await assert.rejects(call('/v1/w/pages/doc/comments', undefined, guest), { status: 404 });

    // Комментарии не попадают в публичную ссылку.
    const { token } = await call('/v1/w/pages/doc/public', {});
    const pub = await fetch(`${base}/v1/w/public/${token}`).then((r) => r.json());
    assert.ok(!JSON.stringify(pub).includes('Ещё мысль'));
});
