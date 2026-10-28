import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturnadmin-'));
process.env.ADMIN_EMAILS = 'boss@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { outbox } = await import('../src/mail.ts');

const server = createApp();
let base = '';
before(() => new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r()))));
after(() => server.close());

const lastCode = (to: string) => outbox.filter((m) => m.to === to).at(-1)!.subject.slice(0, 6);
const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const form = (path: string, body: Record<string, string>, cookie: string) =>
    fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams(body) });

let appToken = '';

test('вход в приложение по коду и заявка на тест', async () => {
    assert.equal((await post('/v1/auth/request', { email: 'Tester@Mail.test' })).status, 200);
    assert.equal((await post('/v1/auth/request', { email: 'tester@mail.test' })).status, 429, 'повторный код раньше минуты');

    const bad = await post('/v1/auth/verify', { email: 'tester@mail.test', code: '000000' });
    assert.equal(bad.status, 400);

    const ok = await post('/v1/auth/verify', { email: 'tester@mail.test', code: lastCode('tester@mail.test'), platform: 'macos', appVersion: '0.1', device: 'MacBook' });
    const me = await ok.json();
    assert.equal(ok.status, 200);
    assert.equal(me.beta, 'none');
    assert.equal(me.plan.plan, 'free');
    appToken = me.token;

    const r = await post('/v1/beta/apply', { comment: 'Хочу тестить встречи', platform: 'macos' }, { authorization: `Bearer ${appToken}` });
    assert.deepEqual(await r.json(), { status: 'waiting' });
});

test('заявка с сайта без входа', async () => {
    const r = await post('/v1/beta/apply', { email: 'site@mail.test', name: 'Аня', platform: 'ios' });
    assert.deepEqual(await r.json(), { ok: true });
});

test('админка: вход, одобрение с Pro, продление и отзыв; приложение видит подписку', async () => {
    assert.equal((await fetch(base + '/admin/requests', { redirect: 'manual' })).headers.get('location'), '/admin/login');

    // Чужой почте код не уходит.
    const before = outbox.length;
    await form('/admin/login', { email: 'stranger@mail.test' }, '');
    assert.equal(outbox.length, before);

    await form('/admin/login', { email: 'boss@saturn.test' }, '');
    const login = await form('/admin/login/verify', { email: 'boss@saturn.test', code: lastCode('boss@saturn.test') }, '');
    assert.equal(login.status, 303);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];

    const list = await (await fetch(base + '/admin/requests', { headers: { cookie } })).text();
    assert.match(list, /tester@mail\.test/);
    assert.match(list, /site@mail\.test/);
    assert.match(list, /Хочу тестить встречи/);
    const csrf = /name="_csrf" value="([^"]+)"/.exec(list)![1];
    const reqId = /\/admin\/requests\/(\d+)\/approve/.exec(list)![1];

    // Без CSRF-токена и с чужого Origin — отказ.
    assert.equal((await form(`/admin/requests/${reqId}/approve`, { days: '30' }, cookie)).status, 403);
    const foreign = await fetch(base + `/admin/requests/${reqId}/approve`, {
        method: 'POST', redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded', cookie, origin: 'https://evil.test' },
        body: new URLSearchParams({ _csrf: csrf, days: '30' }),
    });
    assert.equal(foreign.status, 403);

    assert.equal((await form(`/admin/requests/${reqId}/approve`, { _csrf: csrf, days: '30' }, cookie)).status, 303);
    assert.match(outbox.at(-1)!.subject, /бете/);

    const me1 = await (await fetch(base + '/v1/me', { headers: { authorization: `Bearer ${appToken}` } })).json();
    assert.equal(me1.beta, 'approved');
    assert.equal(me1.plan.plan, 'pro');
    const days = (me1.plan.until - Date.now()) / 86400_000;
    assert.ok(days > 29.9 && days <= 30, `Pro на 30 дней, а не ${days}`);

    // Подпись токена проверяется публичным ключом из API.
    const { key } = await (await fetch(base + '/v1/license/public-key')).json();
    const [body, sig] = me1.license.split('.');
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(key, 'base64')]);
    assert.ok(verify(null, Buffer.from(body), createPublicKey({ key: spki, format: 'der', type: 'spki' }), Buffer.from(sig, 'base64url')));
    assert.equal(JSON.parse(Buffer.from(body, 'base64url').toString()).plan, 'pro');

    // Продление встаёт в конец текущего срока.
    const userId = me1.user.id;
    await form(`/admin/users/${userId}/grant`, { _csrf: csrf, plan: 'pro', days: '30', note: 'за баг-репорт' }, cookie);
    const me2 = await (await fetch(base + '/v1/me', { headers: { authorization: `Bearer ${appToken}` } })).json();
    assert.ok(Math.abs(me2.plan.until - me1.plan.until - 30 * 86400_000) < 5000);

    const card = await (await fetch(base + `/admin/users/${userId}`, { headers: { cookie } })).text();
    assert.match(card, /за баг-репорт/);
    assert.match(card, /MacBook/);
    for (const id of [...card.matchAll(/\/admin\/entitlements\/(\d+)\/revoke/g)].map((m) => m[1])) {
        await form(`/admin/entitlements/${id}/revoke`, { _csrf: csrf }, cookie);
    }
    const me3 = await (await fetch(base + '/v1/me', { headers: { authorization: `Bearer ${appToken}` } })).json();
    assert.equal(me3.plan.plan, 'free');

    // Блокировка рвёт сеансы приложения.
    await form(`/admin/users/${userId}/block`, { _csrf: csrf, blocked: '1' }, cookie);
    assert.equal((await fetch(base + '/v1/me', { headers: { authorization: `Bearer ${appToken}` } })).status, 401);

    const log = await (await fetch(base + '/admin/audit', { headers: { cookie } })).text();
    assert.match(log, /Выдана подписка/);
    assert.match(log, /Заблокирован/);
});

test('HTML в данных экранируется', async () => {
    const { html } = await import('../src/admin/html.ts');
    assert.equal(html`<b title="${'"x'}">${'<script>'}</b>`.value, '<b title="&quot;x">&lt;script&gt;</b>');
});
