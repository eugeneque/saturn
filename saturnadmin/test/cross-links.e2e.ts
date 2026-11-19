import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-xl-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('связи между проектами: проект в карточке, закрытый элемент, группы проектов', { timeout: 120_000 }, async () => {
    const server = createApp();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const signup = (id: string, email: string, name: string) => {
            run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, name, Date.now(), Date.now());
            run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
            return createSession('app', id, '', 'web');
        };
        const owner = signup('arch', 'arch@test.local', 'Анна'), dev = signup('dev', 'dev@test.local', 'Иван');
        const api = async (path: string, body?: object, token = owner) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Миртек', type: 'team' } });
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        for (const [id, name, code] of [['lib', 'Библиотека требований', 'LIB'], ['mod', 'Модем', 'MDM']])
            await api('/v1/w/records', { kind: 'folder', id, data: { name, type: 'project', code, spaceId: 'team' } });
        const put = (id: string, projectId: string, data: object) => api('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', projectId, type: 'task', ...data } });
        await put('req', 'lib', { title: 'Общее требование' });
        await put('impl', 'mod', { title: 'Реализация в модеме', relations: [{ type: 'relates', to: 'req' }] });
        await api('/v1/w/invites', { spaceId: 'team', email: 'dev@test.local' });
        const inv = (await api('/v1/w/invites', undefined, dev)).invitations[0];
        await api(`/v1/w/invites/${inv.id}/respond`, { action: 'accept' }, dev);
        await api('/v1/w/projects/mod/access', { userId: 'dev', permission: 'none' });
        await api('/v1/w/records', { kind: 'pgroup', id: 'g1', data: { spaceId: 'team', name: 'Изделия' } });
        await api('/v1/w/records', { kind: 'folder', id: 'mod', data: { name: 'Модем', type: 'project', code: 'MDM', spaceId: 'team', groupId: 'g1' } });

        const open = async (token: string, hash: string) => {
            const me = await api('/v1/me', undefined, token);
            const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
            await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
            const page = await context.newPage();
            const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
            await page.goto(origin + '/app/' + hash);
            return { page, errors };
        };

        // Владелец: у общего требования видна связь «со стороны» модема, с названием проекта; в списке проектов — группа.
        const a = await open(owner, '#/tasks/lib');
        await a.page.getByRole('button', { name: /LIB-1 Общее требование/ }).click();
        const drawer = a.page.getByRole('region', { name: 'Детали задачи' });
        await drawer.getByRole('tab', { name: /Связи/ }).click();
        await expect(drawer.locator('.wi-relations')).toContainText('Реализация в модеме');
        await expect(drawer.locator('.wi-relations')).toContainText('Модем');
        await drawer.getByRole('tab', { name: /История/ }).click();
        await expect(drawer.locator('.tp-history')).toContainText('появилась связь');
        await a.page.goto(origin + '/app/#/dashboard');
        await a.page.reload();
        await expect(a.page.locator('.proj-group-head', { hasText: 'Изделия' })).toBeVisible();
        assert.deepEqual(a.errors, []);

        // Участник без доступа к модему: связь есть, содержимое скрыто.
        const b = await open(dev, '#/tasks/lib');
        await b.page.getByRole('button', { name: /LIB-1 Общее требование/ }).click();
        const d2 = b.page.getByRole('region', { name: 'Детали задачи' });
        await d2.getByRole('tab', { name: /Связи/ }).click();
        await expect(d2.locator('.wi-relations')).toContainText('Недоступный элемент');
        await expect(d2.locator('.wi-relations')).not.toContainText('Реализация в модеме');
        await d2.getByRole('tab', { name: /История/ }).click();
        await expect(d2.locator('.tp-history')).toContainText('элемент недоступного проекта');
        await expect(d2.locator('.tp-history')).not.toContainText('Реализация в модеме');
        assert.deepEqual(b.errors, []);
    } finally { await browser.close(); server.close(); }
});
