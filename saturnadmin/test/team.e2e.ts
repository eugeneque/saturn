import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-team-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('командная работа: шара страницы в «Сторонние», пространства, проекты', { timeout: 120_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        for (const [id, email, name] of [['boss', 'boss@test.local', 'Босс'], ['guest', 'guest@test.local', 'Гость']] as const) {
            run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, name, Date.now(), Date.now());
            run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
        }
        const bossToken = createSession('app', 'boss', '', 'web');
        const guestToken = createSession('app', 'guest', '', 'web');
        const apiFor = (token: string) => async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        const boss = apiFor(bossToken);
        const guest = apiFor(guestToken);

        // Владелец: личное пространство и страница, которой он поделится, плюс командное с проектом.
        await boss('/v1/w/records', { kind: 'space', id: 'personal', data: { name: 'Личное', icon: '🪐', type: 'personal' } });
        await boss('/v1/w/pages/plan', { spaceId: 'personal', title: 'План запуска', content: JSON.stringify({ blocks: [
            { id: 'b1', type: 'paragraph', data: { text: 'Только для своих' } },
        ] }) });
        await boss('/v1/w/pages/plan/share', { email: 'guest@test.local' });
        await boss('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', icon: '💼', type: 'team' } });
        await boss('/v1/w/records', { kind: 'folder', id: 'proj', data: { spaceId: 'team', parentId: null, name: 'Запуск продукта', type: 'project' } });
        await boss('/v1/w/records', { kind: 'folder', id: 'proj-docs', data: { spaceId: 'team', parentId: 'proj', name: 'Документы', type: 'folder' } });

        const bossMe = await boss('/v1/me');
        const guestMe = await guest('/v1/me');
        const openApp = async (token: string, me: object) => {
            const context = await browser.newContext();
            await context.addInitScript(({ token, me }) => {
                localStorage.setItem('saturn.token', JSON.stringify(token));
                localStorage.setItem('saturn.me', JSON.stringify(me));
            }, { token, me });
            const page = await context.newPage();
            const errors: string[] = [];
            page.on('pageerror', (e) => errors.push(e.message));
            return { context, page, errors };
        };

        // Гость: страница видна в «Сторонних», открывается как обычная, помечена «Сторонняя».
        const g = await openApp(guestToken, guestMe);
        await g.page.goto(origin + '/app/');
        const extGroup = g.page.locator('.side-group', { hasText: 'Сторонние' });
        await expect(extGroup).toHaveCount(1);
        const extRow = g.page.locator('.side-ext', { hasText: 'План запуска' });
        await expect(extRow).toHaveCount(1);
        await expect(extRow).toContainText('Босс');
        await extRow.click();
        await expect(g.page).toHaveURL(/#\/page\/plan/);
        await expect(g.page.locator('.page-bar-title')).toHaveText('План запуска');
        await expect(g.page.locator('.page-access')).toContainText('Сторонняя');
        // У гостя нет чужих пространств: переключатель видит только его собственные (пусто — без «Команды»).
        await expect(g.page.locator('.space-switch')).not.toContainText('Команда');

        // Владелец: командное пространство активно — «Задачи» в панели, в дереве проект с папкой внутри.
        await boss('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        const b = await openApp(bossToken, bossMe);
        await b.page.goto(origin + '/app/');
        await expect(b.page.locator('.dock-btn', { hasText: 'Задачи' })).toHaveCount(1);
        await expect(b.page.locator('.space-switch')).toContainText('Команда');
        const projRow = b.page.locator('.tree-row', { hasText: 'Запуск продукта' });
        await expect(projRow).toHaveCount(1);
        await projRow.click(); // разворачиваем проект
        await expect(b.page.locator('.tree-row', { hasText: 'Документы' })).toHaveCount(1);

        // Создание пространства через диалог: выбор типа «Командное».
        await b.page.locator('.space-switch').click();
        await b.page.locator('.pop').getByRole('button', { name: 'Новое пространство…' }).click();
        const dialog = b.page.locator('.modal');
        await expect(dialog).toBeVisible();
        await dialog.getByRole('button', { name: /Командное/ }).click();
        await dialog.getByPlaceholder('Например, «Команда продукта»').fill('Продукт');
        await dialog.getByRole('button', { name: 'Создать' }).click();
        await expect(b.page.locator('.space-switch')).toContainText('Продукт');
        // Новое командное пространство сразу активно — «Задачи» на месте.
        await expect(b.page.locator('.dock-btn', { hasText: 'Задачи' })).toHaveCount(1);

        // Переключение на личное: «Задачи» исчезают.
        await b.page.locator('.space-switch').click();
        await b.page.locator('.pop').getByRole('button', { name: /Личное/ }).click();
        await expect(b.page.locator('.space-switch')).toContainText('Личное');
        await expect(b.page.locator('.dock-btn', { hasText: 'Задачи' })).toHaveCount(0);

        assert.deepEqual(g.errors, []);
        assert.deepEqual(b.errors, []);
        await g.context.close();
        await b.context.close();
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
