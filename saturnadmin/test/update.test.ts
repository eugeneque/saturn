import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const data = mkdtempSync(join(tmpdir(), 'saturn-update-')), state = mkdtempSync(join(tmpdir(), 'saturn-update-state-'));
Object.assign(process.env, { DATA_DIR: data, UPDATE_STATE_DIR: state, ADMIN_EMAILS: 'boss@saturn.test', ADMIN_PASSWORD: 'boss-password' });
delete process.env.LDAP_URL;
const { createApp } = await import('../src/app.ts');

const server = createApp();
let base = '';
before(() => new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r()))));
after(() => server.close());

test('обновление из админки: запрос кладёт только админ и только один раз', async () => {
    const request = join(data, 'update-request');
    const form = (path: string, body: Record<string, string>, cookie = '') =>
        fetch(base + path, { method: 'POST', redirect: 'manual', headers: { cookie }, body: new URLSearchParams(body) });
    assert.equal((await form('/admin/update', {})).headers.get('location'), '/admin/login');
    assert.equal(existsSync(request), false);

    const cookie = (await form('/admin/login', { login: 'boss@saturn.test', password: 'boss-password' })).headers.get('set-cookie')!.split(';')[0];
    const get = async () => { const r = await fetch(base + '/admin/update', { headers: { cookie } }); return { text: await r.text(), refresh: r.headers.get('refresh') }; };
    writeFileSync(join(state, 'version'), 'abc1234 · 25.12.2026 · <b>Версия</b>\n');
    const first = await get();
    assert.match(first.text, /abc1234 · 25\.12\.2026 · &lt;b&gt;/);
    const _csrf = /name="_csrf" value="([^"]+)"/.exec(first.text)![1];

    assert.equal((await form('/admin/update', {}, cookie)).status, 403, 'без CSRF-токена');
    assert.equal(existsSync(request), false);
    assert.equal((await form('/admin/update', { _csrf }, cookie)).status, 303);
    assert.equal(existsSync(request), true);
    assert.equal((await form('/admin/update', { _csrf }, cookie)).status, 409);
    assert.equal((await get()).refresh, '4');

    rmSync(request);
    writeFileSync(join(state, 'state'), `state=updated\nstarted=1\nfinished=${Math.floor(Date.now() / 1000)}\n`);
    const done = await get();
    assert.match(done.text, /Установлена новая версия/);
    assert.equal(done.refresh, null);
});
