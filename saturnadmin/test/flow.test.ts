import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturnadmin-'));
process.env.ADMIN_EMAILS = 'boss@saturn.test';
process.env.ADMIN_PASSWORD = 'boss-password';
delete process.env.LDAP_URL;

const { createApp } = await import('../src/app.ts');

const server = createApp();
let base = '';
before(() => new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r()))));
after(() => server.close());

const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const form = (path: string, body: Record<string, string>, cookie: string, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie, ...headers }, body: new URLSearchParams(body) });
const login = (who: string, password: string, extra: object = {}) => post('/v1/auth/login', { login: who, password, ...extra });
const adminPage = async (path: string) => (await fetch(base + path, { headers: { cookie } })).text();

let cookie = '';
let csrf = '';

test('прежних способов входа и регистрации нет', async () => {
    for (const path of ['/v1/auth/request', '/v1/auth/verify', '/v1/auth/poll', '/v1/beta/apply']) {
        assert.equal((await post(path, { email: 'boss@saturn.test' })).status, 404, path);
    }
    assert.equal((await fetch(base + '/auth/token')).status, 404);
});

test('админка: вход по паролю, только для ADMIN_EMAILS', async () => {
    assert.equal((await fetch(base + '/admin/users', { redirect: 'manual' })).headers.get('location'), '/admin/login');
    assert.equal((await form('/admin/login', { login: 'boss@saturn.test', password: 'wrong' }, '')).status, 401);
    assert.equal((await form('/admin/login', { login: 'stranger@mail.test', password: 'boss-password' }, '')).status, 401);
    const ok = await form('/admin/login', { login: 'Boss@Saturn.test', password: 'boss-password' }, '');
    assert.equal(ok.status, 303);
    cookie = ok.headers.get('set-cookie')!.split(';')[0];
    csrf = /name="_csrf" value="([^"]+)"/.exec(await adminPage('/admin/users'))![1];
});

test('пользователь из админки: пароль, профиль, подписка, блокировка', async () => {
    const add = { email: 'Tester@Mail.test', name: 'Тестер', password: 'tester-pass' };
    // Без CSRF-токена, с чужого Origin и с коротким паролем — отказ.
    assert.equal((await form('/admin/users', add, cookie)).status, 403);
    assert.equal((await form('/admin/users', { ...add, _csrf: csrf }, cookie, { origin: 'https://evil.test' })).status, 403);
    assert.equal((await form('/admin/users', { ...add, _csrf: csrf, password: 'short' }, cookie)).status, 400);
    const created = await form('/admin/users', { ...add, _csrf: csrf }, cookie);
    assert.equal(created.status, 303);
    assert.equal((await form('/admin/users', { ...add, _csrf: csrf, password: 'another-pass' }, cookie)).status, 409, 'повтор не меняет пароль');

    const wrong = await login('tester@mail.test', 'wrong-pass');
    assert.equal(wrong.status, 401);
    const unknown = await login('nobody@mail.test', 'wrong-pass');
    assert.deepEqual(await wrong.json(), await unknown.json(), 'ответ не выдаёт, есть ли аккаунт');
    assert.equal((await login('tester@mail.test', '')).status, 400);

    const ok = await login('TESTER@mail.test', 'tester-pass', { platform: 'macos', appVersion: '0.1', device: 'MacBook' });
    assert.equal(ok.status, 200);
    const me0 = await ok.json();
    assert.equal(me0.beta, 'approved');
    assert.equal(me0.user.onboarded, false);
    const auth = { authorization: `Bearer ${me0.token}` };
    const me = async () => (await fetch(base + '/v1/me', { headers: auth })).json();
    assert.equal((await fetch(base + '/v1/w/bootstrap', { headers: auth })).status, 200);

    assert.equal((await post('/v1/me/profile', { name: 'Тест', nickname: 'no' }, auth)).status, 400, 'короткий никнейм');
    const meP = await (await post('/v1/me/profile', { name: 'Тестер Т.', nickname: '@Tester.One' }, auth)).json();
    assert.equal(meP.user.nickname, 'tester.one');
    assert.equal(meP.user.onboarded, true);

    const userId = me0.user.id;
    await form(`/admin/users/${userId}/grant`, { _csrf: csrf, plan: 'pro', days: '30', note: '' }, cookie);
    const me1 = await me();
    assert.equal(me1.plan.plan, 'pro');
    const days = (me1.plan.until - Date.now()) / 86400_000;
    assert.ok(days > 29.9 && days <= 30, `Pro на 30 дней, а не ${days}`);

    // Подпись токена проверяется публичным ключом из API.
    const { key } = await (await fetch(base + '/v1/license/public-key')).json();
    const [body, sig] = me1.license.split('.');
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(key, 'base64')]);
    assert.ok(verify(null, Buffer.from(body), createPublicKey({ key: spki, format: 'der', type: 'spki' }), Buffer.from(sig, 'base64url')));
    const license = JSON.parse(Buffer.from(body, 'base64url').toString());
    assert.equal(license.plan, 'pro');
    assert.equal(license.beta, 'approved', 'установленные приложения открываются только с approved');

    // Продление встаёт в конец текущего срока.
    await form(`/admin/users/${userId}/grant`, { _csrf: csrf, plan: 'pro', days: '30', note: 'за баг-репорт' }, cookie);
    assert.ok(Math.abs((await me()).plan.until - me1.plan.until - 30 * 86400_000) < 5000);

    const card = await adminPage(`/admin/users/${userId}`);
    assert.match(card, /за баг-репорт/);
    assert.match(card, /MacBook/);
    assert.match(card, /@tester\.one/);
    for (const id of [...card.matchAll(/\/admin\/entitlements\/(\d+)\/revoke/g)].map((m) => m[1])) {
        await form(`/admin/entitlements/${id}/revoke`, { _csrf: csrf }, cookie);
    }
    assert.equal((await me()).plan.plan, 'free');

    // Новый пароль завершает сеансы и отменяет прежний.
    assert.equal((await form(`/admin/users/${userId}/password`, { _csrf: csrf, password: 'second-pass' }, cookie)).status, 303);
    assert.equal((await fetch(base + '/v1/me', { headers: auth })).status, 401);
    assert.equal((await login('tester@mail.test', 'tester-pass')).status, 401);
    const again = await (await login('tester@mail.test', 'second-pass')).json();

    // Блокировка рвёт сеансы и не пускает заново.
    await form(`/admin/users/${userId}/block`, { _csrf: csrf, blocked: '1' }, cookie);
    assert.equal((await fetch(base + '/v1/me', { headers: { authorization: `Bearer ${again.token}` } })).status, 401);
    const blocked = await login('tester@mail.test', 'second-pass');
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).code, 'blocked');

    const log = await adminPage('/admin/audit');
    assert.match(log, /Выдана подписка/);
    assert.match(log, /Задан пароль/);
    assert.match(log, /Заблокирован/);
    assert.doesNotMatch(log, /second-pass/);
});

test('обычный пользователь с верным паролем в админку не попадает; никнейм уникален', async () => {
    await form('/admin/users', { _csrf: csrf, email: 'friend@mail.test', password: 'friend-pass' }, cookie);
    assert.equal((await form('/admin/login', { login: 'friend@mail.test', password: 'friend-pass' }, '')).status, 401);
    const me = await (await login('friend@mail.test', 'friend-pass')).json();
    const taken = await post('/v1/me/profile', { nickname: 'tester.one' }, { authorization: `Bearer ${me.token}` });
    assert.equal(taken.status, 409);
    assert.equal((await taken.json()).code, 'nickname_taken');
});

test('HTML в данных экранируется', async () => {
    const { html } = await import('../src/admin/html.ts');
    assert.equal(html`<b title="${'"x'}">${'<script>'}</b>`.value, '<b title="&quot;x">&lt;script&gt;</b>');
});

test('перебор пароля упирается в лимит', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await login('victim@mail.test', `guess-${i}`)).status);
    assert.deepEqual(statuses, [...Array(10).fill(401), 429]);
});
