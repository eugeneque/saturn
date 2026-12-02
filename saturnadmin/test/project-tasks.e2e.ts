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

test('project tasks stay scoped across navigation and reload', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await engine.launch();
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'dialogs', 'dialogs@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'dialogs', Date.now());
        const token = createSession('app', 'dialogs', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' } });
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        await api('/v1/w/records', { kind: 'folder', id: 'project', data: { name: 'Тестовый проект', type: 'project', code: 'TEST', spaceId: 'team' } });
        await api('/v1/w/records', { kind: 'folder', id: 'other', data: { name: 'Другой проект', type: 'project', code: 'OTHER', spaceId: 'team' } });
        await api('/v1/w/records', { kind: 'task', id: 'task-a', data: { title: 'Только проект A', spaceId: 'team', projectId: 'project', status: 'todo' } });
        await api('/v1/w/records', { kind: 'task', id: 'task-b', data: { title: 'Только проект B', spaceId: 'team', projectId: 'other', status: 'todo' } });
        const me = await api('/v1/me');
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' });
        await page.addInitScript(({ token, me }) => {
            localStorage.setItem('saturn.token', JSON.stringify(token));
            localStorage.setItem('saturn.me', JSON.stringify(me));
        }, { token, me });
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/#/dashboard');
        await expect(page.locator('.proj-row').first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);


        await expect(page.getByRole('button', { name: 'Новая задача', exact: true })).toHaveCount(0);
        await page.locator('.proj-row').filter({ hasText: 'Тестовый проект' }).click();
        await page.locator('.pill-row').filter({ hasText: 'Задачи' }).click();
        await expect(page).toHaveURL(/#\/tasks\/project$/);
        await page.getByRole('button', { name: 'Доска', exact: true }).click();
        await expect(page.locator('.board-card')).toHaveCount(1);
        await expect(page.locator('.board-card')).toContainText('Только проект A');
        await expect(page.getByTitle('Проекты пространства')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Все', exact: true })).toHaveCount(0);
        await page.getByRole('button', { name: 'Новая задача', exact: true }).click();
        await page.getByRole('dialog', { name: 'Создание задачи' }).getByLabel('Название *').fill('Новая в A');
        await page.getByRole('dialog', { name: 'Создание задачи' }).getByRole('button', { name: 'Создать', exact: true }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task.find((t: any) => t.title === 'Новая в A')?.projectId).toBe('project');
        await page.reload();
        await expect(page.locator('.board-card')).toHaveCount(2);
        await page.getByTitle('Проекты пространства').click();
        await page.getByText('Другой проект', { exact: true }).click();
        await page.locator('.pill-row').filter({ hasText: 'Задачи' }).click();
        await expect(page).toHaveURL(/#\/tasks\/other$/);
        await expect(page.locator('.board-card')).toHaveCount(1);
        await expect(page.locator('.board-card')).toContainText('Только проект B');
        await page.goto(origin + '/app/#/tasks/missing');
        await expect(page.getByText('Проект недоступен или удалён')).toBeVisible();
        await expect(page.locator('.board-card')).toHaveCount(0);
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
