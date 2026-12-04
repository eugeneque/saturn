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
let cookie = '';
let csrf = '';

const apply = (body: object) => post('/v1/beta/apply', body);

test('анкета с сайта: обязательные поля, ловушка для ботов', async () => {
    assert.equal((await apply({ email: 'tester@mail.test', consent: true })).status, 400, 'без имени');
    assert.equal((await apply({ email: 'tester@mail.test', name: 'Тестер' })).status, 400, 'без согласия');

    const r = await apply({
        email: 'Tester@Mail.test', name: 'Тестер', occupation: 'Продакт в стартапе', contact: '@tester',
        comment: 'Хочу тестить встречи', platform: 'macos', consent: true,
    });
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal((await apply({ email: 'site@mail.test', name: 'Аня', platform: 'ios', consent: 'on' })).status, 200);

    // Бот заполнил скрытое поле: отвечаем «ок», но заявку не создаём.
    assert.equal((await apply({ email: 'bot@mail.test', name: 'Bot', consent: true, website: 'http://spam' })).status, 200);
});

test('до одобрения код не уходит, вход закрыт', async () => {
    const before = outbox.length;
    const waiting = await post('/v1/auth/request', { email: 'tester@mail.test' });
    assert.equal(waiting.status, 403);
    assert.equal((await waiting.json()).code, 'beta_waiting');

    const stranger = await post('/v1/auth/request', { email: 'nobody@mail.test' });
    assert.equal((await stranger.json()).code, 'beta_none');
    assert.equal(outbox.length, before, 'писем с кодом нет');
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
    cookie = login.headers.get('set-cookie')!.split(';')[0];

    const list = await (await fetch(base + '/admin/requests', { headers: { cookie } })).text();
    assert.match(list, /tester@mail\.test/);
    assert.match(list, /site@mail\.test/);
    assert.match(list, /Хочу тестить встречи/);
    assert.match(list, /Продакт в стартапе/);
    assert.match(list, /@tester/);
    assert.doesNotMatch(list, /bot@mail\.test/);
    csrf = /name="_csrf" value="([^"]+)"/.exec(list)![1];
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
    assert.match(outbox.at(-1)!.text, /download\/Saturn\.dmg/);

    // Теперь пускает: код, вход, профиль из онбординга.
    assert.equal((await post('/v1/auth/request', { email: 'Tester@Mail.test' })).status, 200);
    assert.equal((await post('/v1/auth/request', { email: 'tester@mail.test' })).status, 429, 'повторный код раньше минуты');
    assert.equal((await post('/v1/auth/verify', { email: 'tester@mail.test', code: '000000' })).status, 400);
    const ok = await post('/v1/auth/verify', { email: 'tester@mail.test', code: lastCode('tester@mail.test'), platform: 'macos', appVersion: '0.1', device: 'MacBook' });
    const me0 = await ok.json();
    assert.equal(ok.status, 200);
    assert.equal(me0.user.onboarded, false);
    appToken = me0.token;
    const auth = { authorization: `Bearer ${appToken}` };

    assert.equal((await post('/v1/me/profile', { name: 'Тест', nickname: 'no' }, auth)).status, 400, 'короткий никнейм');
    const prof = await post('/v1/me/profile', { name: 'Тестер Т.', nickname: '@Tester.One' }, auth);
    const meP = await prof.json();
    assert.equal(meP.user.nickname, 'tester.one');
    assert.equal(meP.user.onboarded, true);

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
    assert.match(card, /@tester\.one/);
    for (const id of [...card.matchAll(/\/admin\/entitlements\/(\d+)\/revoke/g)].map((m) => m[1])) {
        await form(`/admin/entitlements/${id}/revoke`, { _csrf: csrf }, cookie);
    }
    const me3 = await (await fetch(base + '/v1/me', { headers: { authorization: `Bearer ${appToken}` } })).json();
    assert.equal(me3.plan.plan, 'free');

    // Вернули в ожидание: сеанс жив, но приложение видит, что доступа нет.
    await form(`/admin/users/${userId}/beta`, { _csrf: csrf, status: 'waiting' }, cookie);
    assert.equal((await (await fetch(base + '/v1/me', { headers: { authorization: `Bearer ${appToken}` } })).json()).beta, 'waiting');
    await form(`/admin/users/${userId}/beta`, { _csrf: csrf, status: 'approved' }, cookie);

    // Блокировка рвёт сеансы приложения.
    await form(`/admin/users/${userId}/block`, { _csrf: csrf, blocked: '1' }, cookie);
    assert.equal((await fetch(base + '/v1/me', { headers: { authorization: `Bearer ${appToken}` } })).status, 401);

    const log = await (await fetch(base + '/admin/audit', { headers: { cookie } })).text();
    assert.match(log, /Выдана подписка/);
    assert.match(log, /Заблокирован/);
});

test('никнейм уникален; ручное добавление сразу пускает', async () => {
    const add = await form('/admin/users', { _csrf: csrf, email: 'friend@mail.test', approve: '1' }, cookie);
    assert.equal(add.status, 303);
    assert.equal((await post('/v1/auth/request', { email: 'friend@mail.test' })).status, 200);
    const me = await (await post('/v1/auth/verify', { email: 'friend@mail.test', code: lastCode('friend@mail.test') })).json();
    const taken = await post('/v1/me/profile', { nickname: 'tester.one' }, { authorization: `Bearer ${me.token}` });
    assert.equal(taken.status, 409);
    assert.equal((await taken.json()).code, 'nickname_taken');
});

test('код входа из админки, когда письмо не дошло: без письма, сразу после запроса, один раз', async () => {
    await form('/admin/users', { _csrf: csrf, email: 'bounced@mail.test', approve: '1' }, cookie);
    assert.equal((await post('/v1/auth/request', { email: 'bounced@mail.test' })).status, 200);
    const sent = outbox.length;
    const userId = /href="\/admin\/users\/([^"]+)">bounced@mail.test/.exec(await (await fetch(base + '/admin/users?q=bounced', { headers: { cookie } })).text())![1];
    const page = await form(`/admin/users/${userId}/code`, { _csrf: csrf }, cookie);
    assert.equal(page.status, 200);
    const code = /<code>(\d{6})<\/code>/.exec(await page.text())![1];
    assert.equal(outbox.length, sent, 'код не уходит письмом');
    assert.equal((await post('/v1/auth/verify', { email: 'bounced@mail.test', code: lastCode('bounced@mail.test') })).status, 400, 'код из письма заменён');
    assert.equal((await post('/v1/auth/verify', { email: 'bounced@mail.test', code })).status, 200);
    assert.notEqual((await post('/v1/auth/verify', { email: 'bounced@mail.test', code })).status, 200, 'код одноразовый');
    assert.match(await (await fetch(base + `/admin/users/${userId}`, { headers: { cookie } })).text(), /Выдан код входа вручную/);
});

test('HTML в данных экранируется', async () => {
    const { html } = await import('../src/admin/html.ts');
    assert.equal(html`<b title="${'"x'}">${'<script>'}</b>`.value, '<b title="&quot;x">&lt;script&gt;</b>');
});

test('вход кнопкой в письме: открытие ссылки не входит, нажатие — входит', async () => {
    const r = await post('/v1/auth/request', { email: 'friend@mail.test', device: 'MacBook <Ани>', platform: 'macos' });
    const { poll } = await r.json();
    assert.ok(poll);
    const mail = outbox.at(-1)!;
    assert.match(mail.subject, /^\d{6} — вход в Artifact$/);
    assert.match(mail.html!, /MacBook &lt;Ани&gt;/);
    const url = /(https?:\/\/\S+\/auth\/\S+)/.exec(mail.text)![1];
    const path = new URL(url).pathname;

    const pending = await (await post('/v1/auth/poll', { poll })).json();
    assert.deepEqual(pending, { pending: true });

    // Сканер почты открыл ссылку — это ещё не вход.
    const page = await fetch(base + path);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /friend@mail\.test/);
    assert.deepEqual(await (await post('/v1/auth/poll', { poll })).json(), { pending: true });

    const approve = await fetch(base + path, { method: 'POST', headers: { origin: base } });
    assert.equal(approve.status, 200);
    assert.match(await approve.text(), /Готово/);

    const me = await (await post('/v1/auth/poll', { poll, platform: 'macos', device: 'MacBook' })).json();
    assert.ok(me.token);
    assert.equal(me.user.email, 'friend@mail.test');
    assert.equal((await fetch(base + '/v1/me', { headers: { authorization: `Bearer ${me.token}` } })).status, 200);

    // Одноразово: ни ссылка, ни опрос, ни код из того же письма больше не работают.
    const again = await post('/v1/auth/poll', { poll });
    assert.equal(again.status, 410);
    assert.equal((await again.json()).code, 'login_expired');
    assert.equal((await fetch(base + path)).status, 410);
    assert.equal((await post('/v1/auth/verify', { email: 'friend@mail.test', code: mail.subject.slice(0, 6) })).status, 400);
    assert.equal((await post('/v1/auth/poll', { poll: 'выдумка' })).status, 410);
});

test('админ входит в приложение без заявки', async () => {
    assert.equal((await post('/v1/auth/request', { email: 'boss@saturn.test' })).status, 200);
    const me = await (await post('/v1/auth/verify', { email: 'boss@saturn.test', code: lastCode('boss@saturn.test'), platform: 'macos' })).json();
    assert.equal(me.beta, 'approved');
});
