import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-invite-links-'));
process.env.ADMIN_EMAILS = 'owner@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { one, run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

const server = createApp();
let base = '';
let owner = '';

async function call(path: string, body?: object, auth: string | null = owner) {
    const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status, code: data.code });
    return data;
}

function signup(id: string, email: string, beta = 'approved') {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, id, Date.now(), Date.now());
    if (beta) run('INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, ?, ?)', id, beta, Date.now());
    return createSession('app', id, '', 'web');
}

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    owner = signup('owner', 'owner@saturn.test');
    await call('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Team', icon: '🚀', type: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'proj', data: { name: 'Apollo', type: 'project', code: 'APO', spaceId: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'other', data: { name: 'Other', type: 'project', code: 'OTH', spaceId: 'team' } });
});
after(() => server.close());

test('links: ttl, several perpetual links, accept/decline tracking', async () => {
    await assert.rejects(call('/v1/w/invite-links', { spaceId: 'team', ttl: '2h' }), { status: 400 });
    const a = await call('/v1/w/invite-links', { spaceId: 'team', ttl: 'never' });
    const b = await call('/v1/w/invite-links', { spaceId: 'team', ttl: 'never' });
    const hour = await call('/v1/w/invite-links', { spaceId: 'team', ttl: '1h' });
    assert.equal(a.expiresAt, null);
    assert.ok(Math.abs(hour.expiresAt - Date.now() - 3600_000) < 5000);

    // Без входа видно, куда и кто зовёт.
    const info = await call(`/v1/w/join/${a.token}`, undefined, null);
    assert.equal(info.kind, 'space');
    assert.equal(info.space.name, 'Team');
    assert.equal(info.inviter.name, 'owner');
    assert.equal(info.me, null);

    const ann = signup('ann', 'ann@saturn.test');
    const bob = signup('bob', 'bob@saturn.test');
    assert.equal((await call(`/v1/w/join/${a.token}`, undefined, ann)).me.joined, false);
    await call(`/v1/w/join/${a.token}`, { action: 'accept' }, ann);
    await call(`/v1/w/join/${b.token}`, { action: 'decline' }, bob);
    assert.ok(one('SELECT 1 FROM w_space_members WHERE owner_id=? AND space_id=? AND user_id=?', 'owner', 'team', 'ann'));
    assert.ok(!one('SELECT 1 FROM w_space_members WHERE user_id=?', 'bob'));
    assert.equal((await call(`/v1/w/join/${a.token}`, undefined, ann)).me.joined, true);

    // Обе бессрочные ссылки остаются активными.
    const { links } = await call('/v1/w/invite-links?spaceId=team');
    assert.deepEqual(links.filter((l: any) => l.expiresAt === null).map((l: any) => l.state), ['active', 'active']);
    assert.equal(links.find((l: any) => l.id === a.id).uses[0].status, 'accepted');
    assert.equal(links.find((l: any) => l.id === b.id).uses[0].status, 'declined');

    // Участник без роли приглашать не может, отозванная и истёкшая ссылки не работают.
    await assert.rejects(call('/v1/w/invite-links', { spaceId: 'team', ttl: '1d' }, ann), { status: 403 });
    await call(`/v1/w/invite-links/${b.id}/revoke`, {});
    await assert.rejects(call(`/v1/w/join/${b.token}`, undefined, null), { status: 410, code: 'invite_revoked' });
    run('UPDATE w_invite_links SET expires_at=? WHERE id=?', Date.now() - 1, hour.id);
    await assert.rejects(call(`/v1/w/join/${hour.token}`, { action: 'accept' }, bob), { status: 410, code: 'invite_expired' });
});

test('project link: moderator invites, access limited to the project; registration admits to beta', async () => {
    const mod = signup('mod', 'mod@saturn.test');
    run("INSERT INTO w_space_members(owner_id, space_id, user_id, role) VALUES('owner','team','mod','moderator')");
    const link = await call('/v1/w/invite-links', { spaceId: 'team', projectId: 'proj', ttl: '7d' }, mod);
    const info = await call(`/v1/w/join/${link.token}`, undefined, null);
    assert.equal(info.kind, 'project');
    assert.equal(info.project.name, 'Apollo');

    // Нового человека нет на платформе: регистрация по ссылке сразу даёт допуск.
    await assert.rejects(call(`/v1/w/join/${link.token}/register`, { email: 'new@saturn.test', name: 'New' }, null), { status: 400 });
    await call(`/v1/w/join/${link.token}/register`, { email: 'new@saturn.test', name: 'New', consent: true }, null);
    const created = one<{ id: string }>('SELECT id FROM users WHERE email=?', 'new@saturn.test')!;
    assert.equal(one<{ status: string }>('SELECT status FROM beta_requests WHERE user_id=?', created.id)!.status, 'approved');

    // Пользователь без допуска в бету принимает приглашение — допуск появляется.
    const waiting = signup('wait', 'wait@saturn.test', 'waiting');
    await call(`/v1/w/join/${link.token}`, { action: 'accept' }, waiting);
    assert.equal(one<{ status: string }>("SELECT status FROM beta_requests WHERE user_id='wait'")!.status, 'approved');
    assert.equal(one<{ projects: string }>("SELECT projects FROM w_space_members WHERE user_id='wait'")!.projects, '["proj"]');

    const { links } = await call('/v1/w/invite-links?spaceId=team&projectId=proj', undefined, mod);
    assert.equal(links.length, 1);
    assert.deepEqual(links[0].uses.map((u: any) => u.status).sort(), ['accepted', 'opened']);
});
