import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-tasks-nav-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

// «Задачи» внутри проекта открывают доску именно этого проекта (маршрут #/tasks/<id>),
// а на общей доске у карточек есть чип привязки к проекту.
test('задачи проекта: навигация из сайдбара и чип проекта на карточках', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'nav', 'nav@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'nav', Date.now());
        const token = createSession('app', 'nav', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        const meFull = await api('/v1/me');
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' } });
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        await api('/v1/w/records', { kind: 'folder', id: 'syn', data: { spaceId: 'team', parentId: null, name: 'Синетрон', type: 'project', code: 'SYNT' } });
        await api('/v1/w/records', { kind: 'folder', id: 'kar', data: { spaceId: 'team', parentId: null, name: 'Карат', type: 'project', code: 'KART' } });
        await api('/v1/w/records', { kind: 'task', id: 't1', data: { spaceId: 'team', projectId: 'syn', title: 'Задача синетрона', status: 'todo' } });
        await api('/v1/w/records', { kind: 'task', id: 't2', data: { spaceId: 'team', projectId: 'kar', title: 'Задача карата', status: 'todo' } });

        const context = await browser.newContext();
        await context.addInitScript(({ token, meFull }) => {
            localStorage.setItem('saturn.token', JSON.stringify(token));
            localStorage.setItem('saturn.me', JSON.stringify(meFull));
        }, { token, meFull });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));

        // Открываем проект — в сайдбаре появляется «Меню проекта» с пунктом «Задачи».
        await page.goto(origin + '/app/#/folder/syn');
        await page.locator('.side-row', { hasText: 'Задачи' }).first().click();

        // Доска отфильтрована по проекту: заголовок «Проект · SYNT», видна только его задача.
        await expect(page).toHaveURL(/#\/tasks\/syn$/);
        await expect(page.locator('.section-head')).toContainText('Проект · SYNT');
        await page.getByRole('button', { name: 'Доска', exact: true }).click();
        await expect(page.locator('.board-card')).toHaveCount(1);
        await expect(page.locator('.board-card', { hasText: 'Задача синетрона' })).toHaveCount(1);
        // Чип проекта на карточке не дублирует фильтр.
        await expect(page.locator('.board-card .task-proj')).toHaveCount(0);

        // Задачи без проекта не существуют: адрес без id проекта ведёт в проект, выбора проекта нет.
        await page.goto(origin + '/app/#/tasks');
        await expect(page).toHaveURL(/#\/tasks\/(syn|kar)$/);
        await expect(page.locator('.section-head')).toContainText('Проект ·');
        await expect(page.getByText('Выберите проект', { exact: true })).toHaveCount(0);
        await expect(page.locator('.nav-row', { hasText: 'Задачи' })).toHaveCount(0);
        // Доска другого проекта; сайдбар остаётся в меню проекта.
        await page.goto(origin + '/app/#/tasks/kar');
        await expect(page).toHaveURL(/#\/tasks\/kar$/);
        await page.getByRole('button', { name: 'Доска', exact: true }).click();
        await expect(page.locator('.board-card')).toHaveCount(1);
        await expect(page.locator('.board-card', { hasText: 'Задача карата' })).toHaveCount(1);
        await expect(page.locator('.side-group', { hasText: 'Меню проекта' })).toHaveCount(1);

        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
