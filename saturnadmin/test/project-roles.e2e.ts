import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-dialogs-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;

test('project roles UI protects architect and makes reader tasks read-only', { timeout: 60_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await engine.launch();
    try {
        const tokens: Record<string, string> = {};
        for (const id of ['architect', 'moderator', 'reader']) {
            run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, id + '@test.local', id, Date.now(), Date.now());
            run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
            tokens[id] = createSession('app', id, '', 'web');
        }
        const api = async (user: string, path: string, body?: object) => {
            const r = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${tokens[user]}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const data = await r.json(); assert.ok(r.ok, JSON.stringify(data)); return data;
        };
        await api('architect', '/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Team', type: 'team' } });
        await api('architect', '/v1/w/records', { kind: 'folder', id: 'project', data: { name: 'Project', type: 'project', code: 'TEST', spaceId: 'team' } });
        for (const id of ['moderator', 'reader']) run('INSERT INTO w_space_members(owner_id, space_id, user_id) VALUES(?,?,?)', 'architect', 'team', id);
        await api('architect', '/v1/w/records', { kind: 'task', id: 'task', data: { title: 'Read-only task', projectId: 'project', spaceId: 'team', status: 'todo', tags: [], subtasks: [] } });
        await api('architect', '/v1/w/spaces/team/role', { userId: 'moderator', role: 'moderator' });
        await api('architect', '/v1/w/projects/project/access', { userId: 'reader', permission: 'read' });
        const openAs = async (id: string) => {
            const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
            const me = await api(id, '/v1/me');
            await page.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token: tokens[id], me });
            await page.goto(origin + '/app/#/tasks/project');
            return page;
        };
        const reader = await openAs('reader');
        // Стандартный вид: описание справа тоже только для чтения.
        await expect(reader.getByRole('region', { name: 'Детали задачи' })).toContainText('Только чтение');
        await reader.getByRole('button', { name: 'Доска', exact: true }).click();
        await expect(reader.locator('.board-card')).toHaveCount(1);
        await expect(reader.getByRole('button', { name: 'Новая задача', exact: true })).toHaveCount(0);
        await expect(reader.locator('.board-card')).toHaveAttribute('draggable', 'false');
        await reader.locator('.board-card').click();
        await expect(reader.getByRole('dialog')).toContainText('Только чтение');
        await expect(reader.getByRole('dialog').locator('input, textarea, select')).toHaveCount(0);
        const mod = await openAs('moderator');
        await mod.getByTitle('Проекты пространства').click();
        await mod.getByText('Настройки проекта…', { exact: true }).click();
        await mod.getByRole('button', { name: 'Участники и доступ' }).click();
        await expect(mod.locator('.project-member')).toHaveCount(3);
        await expect(mod.locator('.project-member').filter({ hasText: 'architect@test.local' }).locator('select, button')).toHaveCount(0);
        await expect(mod.getByRole('button', { name: 'Отозвать доступ' })).toHaveCount(0);
        await expect(mod.getByRole('button', { name: 'Передать пространство' })).toHaveCount(0);
        await mod.getByLabel('Права: reader').selectOption('write');
        await expect.poll(async () => (await api('architect', '/v1/w/projects/project/access')).members.find((m: any) => m.id === 'reader').permission).toBe('write');
        await reader.reload();
        await expect(reader.getByRole('button', { name: 'Новая задача', exact: true })).toBeVisible();
        const architect = await openAs('architect');
        await architect.getByTitle('Проекты пространства').click();
        await architect.getByText('Настройки проекта…', { exact: true }).click();
        await architect.getByRole('button', { name: 'Участники и доступ' }).click();
        await architect.locator('.project-member').filter({ hasText: 'reader@test.local' }).getByRole('button', { name: 'Передать пространство' }).click();
        await architect.locator('.modal').last().getByRole('button', { name: 'Передать пространство', exact: true }).click();
        await expect.poll(async () => (await api('reader', '/v1/w/projects/project/access')).role).toBe('architect');
        await expect(architect.locator('.project-member').filter({ hasText: 'reader@test.local' })).toContainText('Архитектор');
        await expect(architect.getByRole('button', { name: 'Передать пространство' })).toHaveCount(0);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
