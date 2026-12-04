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

test('creation and editing keep text and actions visible in narrow and short windows', { timeout: 90_000 }, async () => {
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
        await api('/v1/w/records', { kind: 'folder', id: 'project', data: { name: 'Проект', type: 'project', code: 'TEST', spaceId: 'team' } });
        const me = await api('/v1/me');
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' });
        await page.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'html{zoom:1 !important}'; document.head.appendChild(s); }); }); // Playwright не умеет кликать внутри iframe при CSS zoom
        await page.addInitScript(({ token, me }) => {
            localStorage.setItem('saturn.token', JSON.stringify(token));
            localStorage.setItem('saturn.me', JSON.stringify(me));
        }, { token, me });
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/#/tasks/project');
        await page.getByRole('button', { name: 'Доска', exact: true }).click();
        await expect(page.locator('.board-col')).toHaveCount(5);
        await page.evaluate(() => document.fonts.ready);

        // В форме создания название ограничено 16 символами — длинный заголовок для проверки вёрстки создаём через API.
        const longTitle = 'Подготовить подробное описание задачи для команды и проверить все поля '.repeat(5).trim();
        await api('/v1/w/records', { kind: 'task', id: 'task-long', data: { title: longTitle, spaceId: 'team', projectId: 'project', status: 'todo' } });
        await page.reload();
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('.board-card')).toHaveCount(1);
        await page.locator('.board-card').click();
        const drawer = page.locator('.task-drawer');
        const title = drawer.getByRole('textbox', { name: 'Название задачи', exact: true });
        await expect(title).toHaveValue(longTitle);
        await title.fill('');
        await title.press('Enter');
        await expect(title).toHaveValue(longTitle);
        assert.ok(await title.evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'Restoring an empty title must also restore its height');
        const longWord = 'ОченьДлинноеНазваниеБезПробелов'.repeat(7);
        await drawer.getByPlaceholder('Добавить тег…').fill(longWord);
        await drawer.getByPlaceholder('Добавить тег…').press('Enter');
        await drawer.getByPlaceholder('Добавить подзадачу…').fill(longWord);
        await drawer.getByPlaceholder('Добавить подзадачу…').press('Enter');
        await expect(drawer.locator('.drawer-sub')).toHaveCount(1);

        for (const width of [1280, 391, 320]) {
            await page.setViewportSize({ width, height: 440 });
            await expect.poll(() => title.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
            const layout = await drawer.evaluate(el => {
                const statuses = [...el.querySelectorAll('.task-status button')].map(button => {
                    const text = [...button.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())!;
                    const range = document.createRange(); range.selectNodeContents(text);
                    const label = range.getBoundingClientRect(), box = button.getBoundingClientRect();
                    return { lines: range.getClientRects().length, fits: label.left >= box.left && label.right <= box.right && label.top >= box.top && label.bottom <= box.bottom };
                });
                return { width: el.clientWidth, contentWidth: el.scrollWidth, statuses };
            });
            assert.ok(layout.contentWidth <= layout.width + 1, JSON.stringify(layout));
            assert.ok(layout.statuses.every(s => s.lines === 1 && s.fits), JSON.stringify(layout));
            await drawer.getByRole('button', { name: 'Превратить в страницу' }).scrollIntoViewIfNeeded();
            await expect(drawer.getByRole('button', { name: 'Превратить в страницу' })).toBeInViewport();
        }
        await title.fill('Исправленное название');
        await title.press('Enter');
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task[0].title).toBe('Исправленное название');
        await drawer.getByTitle('Закрыть').click();
        await page.reload();
        await page.locator('.board-card').click();
        await expect(title).toHaveValue('Исправленное название');
        await page.setViewportSize({ width: 391, height: 711 });
        await drawer.evaluate(el => { el.scrollTop = 0; });
        await drawer.screenshot({ path: `/tmp/saturn-task-dialog-${engine.name()}.png` });
        await drawer.getByTitle('Закрыть').click();

        // The real creation form must scroll inside the dialog, keeping its footer visible.
        await page.setViewportSize({ width: 320, height: 350 });
        await page.evaluate(async () => { const path = '/app/src/sidebar.js'; (await import(path)).newSpaceDialog(); });
        const modal = page.locator('.modal');
        await modal.getByRole('radio', { name: /Для работы/ }).click();
        await modal.getByRole('button', { name: /Продолжить/ }).click();
        const create = modal.getByRole('button', { name: 'Создать пространство', exact: true });
        await modal.locator('input.input').fill('Новое пространство с длинным названием');
        await expect(create).toBeInViewport();
        await modal.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
        const formLayout = await modal.evaluate(el => ({ width: el.clientWidth, contentWidth: el.scrollWidth, bottom: el.getBoundingClientRect().bottom, viewportHeight: innerHeight,
            bodyHeight: el.querySelector('.modal-body')!.clientHeight, bodyContent: el.querySelector('.modal-body')!.scrollHeight }));
        assert.ok(formLayout.contentWidth <= formLayout.width + 1, JSON.stringify(formLayout));
        assert.ok(formLayout.bottom <= formLayout.viewportHeight, JSON.stringify(formLayout));
        assert.ok(formLayout.bodyContent > formLayout.bodyHeight, 'Short forms must scroll instead of clipping');
        await create.click();
        await expect(modal).toHaveCount(0);
        await expect.poll(async () => (await api('/v1/w/bootstrap')).space.some((s: any) => s.name === 'Новое пространство с длинным названием')).toBe(true);

        // A long event form exercises flex-column fields without a wrapping <form>.
        await page.evaluate(async () => { const path = '/app/src/calendar/sheets.js'; (await import(path)).addEventSheet({ start: Date.now(), title: 'Встреча', todos: Array(10).fill('Обсудить план встречи') }); });
        await expect(modal.getByRole('button', { name: 'Добавить', exact: true })).toBeInViewport();
        await modal.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
        const inputs = await modal.locator('.modal-body .input').evaluateAll(els => els.map(el => ({ height: el.getBoundingClientRect().height, width: el.getBoundingClientRect().width, contentHeight: el.scrollHeight, clientHeight: el.clientHeight })));
        assert.ok(inputs.every(el => el.height >= 32 && el.contentHeight <= el.clientHeight + 1), JSON.stringify(inputs));
        const body = modal.locator('.modal-body');
        assert.ok(await body.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Event fields must fit horizontally');
        await modal.getByRole('button', { name: 'Отмена', exact: true }).click();
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
