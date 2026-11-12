import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-projects-'));
process.env.ADMIN_EMAILS = 'owner@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

const server = createApp();
let base = '';
let owner = '';
let guest = '';

async function call(path: string, body?: object, auth = owner) {
    const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
    return data;
}

async function mcp(auth: string, name: string, args: object = {}) {
    const r = await fetch(base + '/v1/mcp', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return (await r.json()).result.content[0].text as string;
}

function signup(id: string, email: string) {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, id, Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
    return createSession('app', id, '', 'web');
}

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    owner = signup('owner', 'owner@saturn.test');
    guest = signup('guest', 'guest@saturn.test');
});
after(() => server.close());

test('project rights, moderator boundaries and atomic space transfer', async () => {
    const moderator = signup('mod', 'mod@saturn.test');
    const outsider = signup('outside', 'outside@saturn.test');
    await call('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Team', type: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'project', data: { name: 'Project', type: 'project', code: 'TEST', spaceId: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'second', data: { name: 'Second', type: 'project', code: 'NEXT', spaceId: 'team' } });
    for (const id of ['guest', 'mod']) run('INSERT INTO w_space_members(owner_id, space_id, user_id) VALUES(?,?,?)', 'owner', 'team', id);
    await call('/v1/w/pages/page', { spaceId: 'team', folderId: 'project', title: 'Page' });
    await call('/v1/w/records', { kind: 'task', id: 'task', data: { title: 'Task', projectId: 'project', spaceId: 'team' } });
    const { storeFile } = await import('../src/files.ts');
    const { one } = await import('../src/db.ts');
    const attachment = storeFile('owner', 'test.txt', 'text/plain', Buffer.from('attachment'));
    await call('/v1/w/pages/page/merge', { base: { cover: '' }, patch: { cover: attachment.url } });
    await call('/v1/w/pages/page/comments', { text: 'History' });
    const publicLink = await call('/v1/w/pages/page/public', {});
    await call('/v1/w/spaces/team/role', { userId: 'mod', role: 'moderator' });
    await assert.rejects(call('/v1/w/spaces/team/role', { userId: 'guest', role: 'moderator' }, moderator), { status: 403 });
    await assert.rejects(call('/v1/w/projects/project/access', { userId: 'owner', permission: 'read' }, moderator), { status: 403 });
    await assert.rejects(call('/v1/w/projects/project/access', { userId: 'guest', permission: 'none' }, moderator), { status: 403 });
    await assert.rejects(call('/v1/w/projects/project/access', { userId: 'mod', permission: 'read' }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/projects/project/access', undefined, outsider), { status: 404 });
    await call('/v1/w/projects/project/access', { userId: 'guest', permission: 'read' }, moderator);
    const p = await call('/v1/w/pages/page', undefined, guest);
    assert.equal(p.readOnly, true);
    await assert.rejects(call('/v1/w/pages/page/merge', { base: { title: p.title }, patch: { title: 'Forbidden' } }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/pages/page/comments', { text: 'Forbidden' }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/pages/page/delete', {}, guest), { status: 403 });
    await assert.rejects(call('/v1/w/pages/page/public', { revoke: true }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/records', { kind: 'task', id: 'task', data: { spaceId: 'team', projectId: 'project', title: 'Forbidden' } }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/sync', { ops: [{ kind: 'folder', id: 'project', deleted: true }] }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/sync', { ops: [{ kind: 'task', id: 'task', deleted: true }] }, guest), { status: 403 });
    await assert.rejects(call('/v1/w/sync', { ops: [{ kind: 'folder', id: 'new', data: { spaceId: 'team', parentId: 'project', name: 'Forbidden' } }] }, guest), { status: 403 });
    await call('/v1/w/projects/project/access', { userId: 'guest', permission: 'write' }, moderator);
    await call('/v1/w/pages/page/merge', { base: { title: p.title }, patch: { title: 'Allowed' } }, guest);
    await call('/v1/w/projects/project/access', { userId: 'guest', permission: 'none' });
    assert.equal((await call('/v1/w/bootstrap', undefined, guest)).folder.some((f: any) => f.id === 'project'), false);
    assert.equal((await call('/v1/w/bootstrap', undefined, guest)).folder.some((f: any) => f.id === 'second'), true);
    await assert.rejects(call('/v1/w/projects/project/access', { userId: 'guest', permission: 'write' }, moderator), { status: 403 });
    await assert.rejects(call('/v1/w/spaces/team/transfer', { userId: 'guest' }, moderator), { status: 403 });
    await assert.rejects(call('/v1/w/spaces/team/transfer', { userId: 'outside' }), { status: 400 });
    run("INSERT INTO w_records(user_id, kind, id, data, updated_at) VALUES('guest', 'folder', 'project', '{}', ?)", Date.now());
    await assert.rejects(call('/v1/w/spaces/team/transfer', { userId: 'guest' }), { status: 409 });
    assert.equal((await call('/v1/w/projects/project/access')).role, 'architect');
    run("DELETE FROM w_records WHERE user_id='guest' AND kind='folder' AND id='project'");
    await call('/v1/w/spaces/team/transfer', { userId: 'guest' });
    assert.equal(one<{user_id: string}>('SELECT user_id FROM w_files WHERE id=?', attachment.id)?.user_id, 'guest');
    assert.ok(JSON.stringify(await call('/v1/w/pages/page/comments', undefined, guest)).includes('History'));
    const members = await call('/v1/w/projects/project/access', undefined, guest);
    assert.equal(members.role, 'architect');
    assert.equal(members.members.find((m: any) => m.id === 'owner').role, 'member');
    assert.equal((await call('/v1/w/pages/page', undefined, guest)).title, 'Allowed');
    assert.equal((await call('/v1/w/pages/page/public', undefined, guest)).token, publicLink.token);
    assert.equal((await call('/v1/w/bootstrap', undefined, guest)).task.find((t: any) => t.id === 'task').title, 'Task');
    await assert.rejects(call('/v1/w/spaces/team/role', { userId: 'mod', role: 'member' }), { status: 403 });
    await call('/v1/w/projects/project/access', { userId: 'owner', permission: 'read' }, guest);
    await assert.rejects(call('/v1/w/pages/page/merge', { base: { title: 'Allowed' }, patch: { title: 'Forbidden' } }), { status: 403 });
});
