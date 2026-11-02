import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-beta-api-'));
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { outbox } = await import('../src/mail.ts');
const { run } = await import('../src/db.ts');

test('веб-заявители: ссылка, ограничения, отклонение и блокировка', async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const post = (path: string, body: object, token = '') => fetch(origin + path, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: token ? `Bearer ${token}` : '' }, body: JSON.stringify(body),
    });
    try {
        const email = 'pending@example.test';
        await post('/v1/beta/apply', { name: 'Pending', email, consent: true });
        assert.equal((await post('/v1/auth/request', { email, platform: 'macos' })).status, 403);
        assert.equal((await post('/v1/auth/request', { email: 'unknown@example.test', platform: 'web' })).status, 403);
        const request = await post('/v1/auth/request', { email, platform: 'web' });
        assert.equal(request.status, 200);
        const { poll } = await request.json();
        assert.deepEqual(await (await post('/v1/auth/poll', { poll, platform: 'web' })).json(), { pending: true });
        const link = new URL(outbox.at(-1)!.text.match(/https?:\/\/\S+\/auth\/\S+/)![0]).pathname;
        assert.equal((await fetch(origin + link, { method: 'POST', headers: { origin } })).status, 200);
        const result = await (await post('/v1/auth/poll', { poll, platform: 'web' })).json();
        assert.equal(result.beta, 'waiting');
        assert.ok(result.token);
        const headers = { authorization: `Bearer ${result.token}` };
        assert.equal((await fetch(origin + '/v1/w/bootstrap', { headers })).status, 403);
        assert.equal((await post('/v1/me/profile', { name: 'Pending', nickname: 'pending' }, result.token)).status, 403);
        assert.equal((await post('/v1/auth/poll', { poll, platform: 'web' })).status, 410);
        run("UPDATE beta_requests SET status = 'rejected' WHERE user_id = ?", result.user.id);
        assert.equal((await (await fetch(origin + '/v1/me', { headers })).json()).beta, 'rejected');
        assert.equal((await fetch(origin + '/v1/w/bootstrap', { headers })).status, 403);
        run('UPDATE users SET blocked = 1 WHERE id = ?', result.user.id);
        const blocked = await post('/v1/auth/request', { email, platform: 'web' });
        assert.equal((await blocked.json()).code, 'blocked');
        assert.equal((await fetch(origin + '/v1/me', { headers })).status, 403);
    } finally {
        await new Promise<void>(r => server.close(() => r()));
    }
});
