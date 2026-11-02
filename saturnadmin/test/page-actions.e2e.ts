import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-browser-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('page actions preserve edits, preferences, and lock state', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'actions', 'actions@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'actions', Date.now());
        const token = createSession('app', 'actions', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        await api('/v1/w/records', { kind: 'space', id: 'personal', data: { name: 'Личное' } });
        await api('/v1/w/pages/note', { spaceId: 'personal', title: 'Запись для проверки', content: JSON.stringify({ blocks: [{ id: 'text', type: 'paragraph', data: { text: 'Исходный текст' } }] }) });
        const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
        const me = await api('/v1/me');
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/#/page/note');
        const frame = page.frameLocator('iframe.editor-frame');
        await expect(frame.locator('.ce-paragraph').first()).toHaveText('Исходный текст');
        // Собственное сохранение не должно пересоздавать редактор при следующем опросе.
        const paragraph = frame.locator('.ce-paragraph').first();
        await paragraph.fill('Текст для проверки форматирования');
        await paragraph.evaluate(el => { (el as any).__identity = true; });
        await page.waitForTimeout(7000);
        assert.equal(await paragraph.evaluate(el => (el as any).__identity), true);
        await paragraph.evaluate(el => {
            const range = document.createRange(); range.selectNodeContents(el);
            const selection = document.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
        });
        await expect(frame.locator('.fbar.visible')).toBeVisible();
        await frame.locator('.fbar [data-pop="color"]').click();
        await expect(frame.locator('.fbar-pop')).toBeVisible();
        await page.waitForTimeout(7000);
        assert.equal(await paragraph.evaluate(el => (el as any).__identity), true);
        await expect(frame.locator('.fbar-pop')).toBeVisible();
        await page.keyboard.press('Escape');
        const menu = async () => { await page.getByRole('button', { name: 'Действия с записью', exact: true }).click(); };
        await page.getByRole('button', { name: 'Скопировать ссылку', exact: true }).click();
        // Кнопка открывает управление публичной ссылкой; копирование выполняется в диалоге.
        await page.getByRole('button', { name: 'Создать ссылку', exact: true }).click();
        const publicLink = page.getByRole('textbox', { name: 'Публичная ссылка', exact: true });
        await expect(publicLink).toHaveValue(new RegExp('/app/public\\.html#.+'));
        await page.getByRole('button', { name: 'Копировать', exact: true }).click();
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(await publicLink.inputValue());
        await page.locator('.public-share').getByRole('button', { name: 'Закрыть', exact: true }).click();
        await page.getByRole('button', { name: 'Избранное', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Избранное', exact: true })).toHaveAttribute('aria-pressed', 'true');
        await menu();
        await page.getByRole('textbox', { name: 'Поиск действий' }).fill('дубли');
        await expect(page.locator('.pop .mi')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(page.locator('.pop')).toHaveCount(0);
        await menu(); await page.getByRole('button', { name: 'Заблокировать запись', exact: false }).click();
        await expect(frame.locator('body')).toHaveClass(/read-only/);
        await expect(frame.locator('#title')).toHaveAttribute('contenteditable', 'false');
        await expect(frame.locator('.ce-paragraph').first()).not.toHaveAttribute('contenteditable', 'true');
        await menu(); await page.getByRole('button', { name: 'Разблокировать запись', exact: false }).click();
        await expect(frame.locator('body')).not.toHaveClass(/read-only/);
        await menu(); await page.getByRole('button', { name: 'Оформление и макет' }).click();
        await page.getByRole('button', { name: 'На всю ширину' }).click();
        await expect(frame.locator('body')).toHaveClass(/page-wide/);
        await page.reload();
        await expect(frame.locator('body')).toHaveClass(/page-wide/);
        await expect(page.getByRole('button', { name: 'Избранное', exact: true })).toHaveAttribute('aria-pressed', 'true');
        await frame.locator('.ce-paragraph').first().fill('Последние несохранённые правки');
        await menu(); await page.getByRole('textbox', { name: 'Поиск действий' }).fill('Дублировать'); await page.keyboard.press('Enter');
        await expect(page).not.toHaveURL(/page\/note$/);
        await expect(frame.locator('.ce-paragraph').first()).toHaveText('Последние несохранённые правки');
        await expect.poll(async () => (await api('/v1/w/bootstrap')).pages.filter((p: any) => p.title.endsWith('— копия')).length).toBe(1);
        await page.setViewportSize({ width: 390, height: 844 });
        await menu();
        await expect(page.locator('.pop')).toBeVisible();
        const bounds = await page.locator('.pop').boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
        await page.screenshot({ animations: 'disabled', path: '/tmp/saturn-page-actions-mobile.png' });
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 1440, height: 1000 });
        await menu(); await expect(page.locator('.pop')).toBeVisible(); await page.screenshot({ animations: 'disabled', path: '/tmp/saturn-page-actions.png' });
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
