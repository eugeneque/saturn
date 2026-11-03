import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-tasks-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('задачи как сущности: раздел, конвертация в страницу, выполнение', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'tasks', 'tasks@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'tasks', Date.now());
        const token = createSession('app', 'tasks', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        await api('/v1/w/records', { kind: 'space', id: 'personal', data: { name: 'Личное' } });
        await api('/v1/w/records', { kind: 'widget', id: 'wt-tasks', data: { kind: 'tasks', span: 2, config: 'color' }, sort: 0 });
        await api('/v1/w/pages/shopping', { spaceId: 'personal', title: 'Покупки', content: JSON.stringify({ blocks: [
            { id: 'l1', type: 'list', data: { style: 'checklist', items: [{ content: 'Хлеб из чек-листа', meta: { checked: false }, items: [] }] } },
        ] }) });
        const context = await browser.newContext();
        const me = await api('/v1/me');
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/#/tasks');

        // Чек-лист со страницы сливается в раздел рядом с отдельными задачами.
        await expect(page.locator('.task-card', { hasText: 'Хлеб из чек-листа' })).toHaveCount(1);

        // Добавление задачи через композер; запись persist-ится на сервере.
        const composer = page.getByPlaceholder('Новая задача…');
        await composer.fill('Купить молоко');
        await composer.press('Enter');
        const card = page.locator('.task-card', { hasText: 'Купить молоко' });
        await expect(card).toHaveCount(1);
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task?.length ?? 0).toBe(1);
        assert.equal((await api('/v1/w/bootstrap')).task[0].title, 'Купить молоко');

        // Приоритет через меню карточки (меню рендерится в .pop вне карточки).
        await card.getByTitle('Действия').click();
        const pop = page.locator('.pop');
        await pop.getByRole('button', { name: 'Приоритет' }).click();
        await pop.getByRole('button', { name: 'Высокий', exact: true }).click();
        await expect(card.locator('.task-chip', { hasText: 'Высокий' })).toHaveCount(1);
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task[0].priority).toBe('high');

        // Конвертация в страницу: задача закрывается, открывается новая страница.
        await card.getByTitle('Действия').click();
        await page.getByRole('button', { name: 'Превратить в страницу' }).click();
        await expect(page).toHaveURL(/#\/page\//);
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task?.length ?? 0).toBe(0);
        const boot = await api('/v1/w/bootstrap');
        assert.equal(boot.pages.filter((p: any) => p.title === 'Купить молоко').length, 1);

        // Возврат в раздел; вторая задача; выполнение чекбоксом скрывает карточку из «Активных».
        await page.goto(origin + '/app/#/tasks');
        await composer.fill('Позвонить маме');
        await composer.press('Enter');
        const card2 = page.locator('.task-card', { hasText: 'Позвонить маме' });
        await expect(card2).toHaveCount(1);
        await card2.locator('.task-check').click();
        await expect(card2).toHaveCount(0);
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task[0].done).toBe(true);

        // Фильтр «Готово» показывает выполненную карточку.
        await page.getByRole('button', { name: /Готово/ }).click();
        const doneCard = page.locator('.task-card', { hasText: 'Позвонить маме' });
        await expect(doneCard).toHaveCount(1);
        await expect(doneCard).toHaveClass(/is-done/);

        // Виджет «Задачи» на дашборде показывает активные и ведёт в раздел.
        await page.goto(origin + '/app/#/dashboard');
        const widget = page.locator('.home-widget-slot', { hasText: 'Задачи' });
        await expect(widget).toHaveCount(1);
        await expect(widget.locator('.wt-task', { hasText: 'Хлеб из чек-листа' })).toHaveCount(1);
        await widget.getByRole('button', { name: 'Все', exact: true }).click();
        await expect(page).toHaveURL(/#\/tasks/);

        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
