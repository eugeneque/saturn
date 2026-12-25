import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
// @ts-expect-error у ldapjs нет типов; он нужен только здесь — как настоящий LDAP-сервер.
import ldap from 'ldapjs';

const BASE = 'dc=corp,dc=test';
// displayname строчными, хотя запрашивается displayName: каталог вправе вернуть имя атрибута в своём регистре.
const people: Record<string, { password: string; attributes: Record<string, string> }> = {
    anna: { password: 'anna-pass', attributes: { objectClass: 'person', uid: 'anna', mail: 'Anna@Corp.test', displayname: 'Анна Орлова' } },
    boss: { password: 'boss-pass', attributes: { objectClass: 'person', uid: 'boss', mail: 'boss@corp.test', displayname: 'Босс' } },
    nomail: { password: 'nomail-pass', attributes: { objectClass: 'person', uid: 'nomail', displayname: 'Без почты' } },
};
const dnOf = (uid: string) => ldap.parseDN(`uid=${uid},ou=people,${BASE}`).toString();
const directory = ldap.createServer();
directory.bind('cn=service,' + BASE, (req: any, res: any, next: any) => {
    if (req.credentials !== 'service-pass') return next(new ldap.InvalidCredentialsError());
    res.end();
    return next();
});
directory.bind('ou=people,' + BASE, (req: any, res: any, next: any) => {
    const person = Object.entries(people).find(([uid]) => dnOf(uid) === req.dn.toString())?.[1];
    // Как настоящие каталоги: пустой пароль — «успешное» анонимное подключение.
    if (req.credentials !== '' && person?.password !== req.credentials) return next(new ldap.InvalidCredentialsError());
    res.end();
    return next();
});
directory.search(BASE, (req: any, res: any, next: any) => {
    if (!req.connection.ldap.bindDN.toString().includes('service')) return next(new ldap.InsufficientAccessRightsError());
    res.attributes = res.attributes.map((a: string) => a.toLowerCase());
    for (const [uid, p] of Object.entries(people)) {
        // Настоящие каталоги сравнивают uid и mail без учёта регистра, ldapjs — с учётом.
        const lower = Object.fromEntries(Object.entries(p.attributes).map(([k, v]) => [k, v.toLowerCase()]));
        if (req.filter.matches(lower)) res.send({ dn: dnOf(uid), attributes: p.attributes });
    }
    res.end();
    return next();
});
await new Promise<void>((r) => directory.listen(0, '127.0.0.1', () => r()));

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-ldap-'));
process.env.ADMIN_EMAILS = 'boss@corp.test,root@corp.test';
process.env.ADMIN_PASSWORD = 'break-glass';
process.env.LDAP_URL = `ldap://127.0.0.1:${directory.address().port}`;
process.env.LDAP_BASE_DN = BASE;
process.env.LDAP_BIND_DN = 'cn=service,' + BASE;
process.env.LDAP_BIND_PASSWORD = 'service-pass';
delete process.env.LDAP_USER_FILTER;

const { createApp } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { all, run } = await import('../src/db.ts');
const { setPassword } = await import('../src/auth.ts');
const server = createApp();
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => { server.close(); directory.close(); });

const login = (who: string, password: string) => fetch(base + '/v1/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: who, password, platform: 'web' }),
});
const form = (path: string, body: Record<string, string>, cookie = '') => fetch(base + path, {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams(body),
});

test('вход по логину и по почте: аккаунт создаётся один раз, имя и почта — из каталога', async () => {
    const first = await login('anna', 'anna-pass');
    assert.equal(first.status, 200);
    const me = await first.json();
    assert.equal(me.user.email, 'anna@corp.test');
    assert.equal(me.user.name, 'Анна Орлова');
    const second = await (await login('anna@corp.test', 'anna-pass')).json();
    assert.equal(second.user.id, me.user.id);
    assert.equal((await fetch(base + '/v1/w/bootstrap', { headers: { authorization: `Bearer ${me.token}` } })).status, 200);
});

test('неверный и пустой пароль, чужой логин и подстановка в фильтр не пускают', async () => {
    assert.equal((await login('anna', 'wrong')).status, 401);
    assert.equal((await login('anna', '')).status, 400);
    assert.equal((await login('nobody', 'anna-pass')).status, 401);
    assert.equal((await login('ann*', 'anna-pass')).status, 401);
    assert.equal((await login('anna)(uid=*', 'anna-pass')).status, 401);
    const { ldapLogin } = await import('../src/ldap.ts');
    assert.equal(await ldapLogin('anna', ''), null, 'анонимное подключение — не вход');
    const nomail = await login('nomail', 'nomail-pass');
    assert.equal((await nomail.json()).code, 'ldap_no_email');
});

test('локальный пароль при настроенном LDAP не действует; заблокированного не пускает', async () => {
    const { id } = all<{ id: string }>("SELECT id FROM users WHERE email = 'anna@corp.test'")[0];
    await setPassword(id, 'local-password');
    assert.equal((await login('anna@corp.test', 'local-password')).status, 401);
    run('UPDATE users SET blocked = 1 WHERE id = ?', id);
    assert.equal((await (await login('anna', 'anna-pass')).json()).code, 'blocked');
    run('UPDATE users SET blocked = 0 WHERE id = ?', id);
});

test('админка: вход через каталог, ручного добавления нет', async () => {
    assert.equal((await form('/admin/login', { login: 'anna', password: 'anna-pass' })).status, 401, 'не админ');
    const ok = await form('/admin/login', { login: 'boss', password: 'boss-pass' });
    assert.equal(ok.status, 303);
    const cookie = ok.headers.get('set-cookie')!.split(';')[0];
    const page = await (await fetch(base + '/admin/users', { headers: { cookie } })).text();
    assert.match(page, /через LDAP/);
    assert.doesNotMatch(page, /name="password"/);
    const _csrf = /name="_csrf" value="([^"]+)"/.exec(page)![1];
    assert.equal((await form('/admin/users', { _csrf, email: 'x@corp.test', password: 'long-enough' }, cookie)).status, 409);
    const { id } = all<{ id: string }>("SELECT id FROM users WHERE email = 'anna@corp.test'")[0];
    assert.equal((await form(`/admin/users/${id}/password`, { _csrf, password: 'long-enough' }, cookie)).status, 409);
});

test('каталог настроен неверно или недоступен: 503, но запасной пароль админа работает', async () => {
    const good = config.ldap!.bindPassword;
    config.ldap!.bindPassword = 'wrong';
    assert.equal((await login('anna', 'anna-pass')).status, 503, 'ошибка служебной записи — не «неверный пароль»');
    config.ldap!.bindPassword = good;
    const url = config.ldap!.url;
    config.ldap!.url = 'ldap://127.0.0.1:1';
    const down = await login('anna', 'anna-pass');
    assert.equal(down.status, 503);
    assert.equal((await down.json()).code, 'ldap_unavailable');
    assert.equal((await form('/admin/login', { login: 'root@corp.test', password: 'break-glass' })).status, 303);
    config.ldap!.url = url;
});
