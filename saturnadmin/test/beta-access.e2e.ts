import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-beta-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { outbox } = await import('../src/mail.ts');
const { run } = await import('../src/db.ts');

test('лендинг → подтверждение почты → ожидание → автоматический допуск', { timeout: 60_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', e => errors.push(e.message));
        // Лендинг в production отдаёт Caddy, в тесте — те же файлы через route.
        await page.route(origin + '/**', async route => {
            const path = new URL(route.request().url()).pathname;
            if (path.startsWith('/app') || path.startsWith('/v1/') || path.startsWith('/auth/')) return route.continue();
            if (path === '/' || path === '/site.js' || path === '/site.css' || path.startsWith('/assets/')) {
                return route.fulfill({ path: resolve('../saturnsite', path === '/' ? 'index.html' : path.slice(1)) });
            }
            return route.continue();
        });
        await page.goto(origin + '/?api=' + encodeURIComponent(origin));
        await page.locator('[name=name]').fill('Ожидающий');
        await page.locator('[name=email]').fill('waiting@example.test');
        await page.locator('[name=consent]').check();
        await page.getByRole('button', { name: 'Запросить приглашение' }).click();
        await expect(page.locator('.apply .done')).toBeVisible();
        await page.locator('.apply .done').getByRole('link', { name: 'Войти в бету' }).click();
        await expect(page.getByRole('status')).toHaveText('Заявка отправлена · waiting@example.test');
        await page.reload();
        await expect(page.getByRole('status')).toHaveText('Заявка отправлена · waiting@example.test');
        // Смена почты доступна и до отправки письма.
        await page.getByRole('button', { name: 'Войти с другой почтой', exact: true }).click();
        await expect(page.locator('input[type=email]')).toHaveValue('');
        await page.locator('input[type=email]').fill('waiting@example.test');
        await page.getByRole('button', { name: 'Войти', exact: true }).click();
        await expect(page.getByPlaceholder('6 цифр')).toBeVisible();
        await page.getByPlaceholder('6 цифр').fill(outbox.at(-1)!.subject.slice(0, 6));
        await expect(page.getByRole('status')).toHaveText('Ожидаем одобрения доступа');
        const token = await page.evaluate(() => JSON.parse(localStorage.getItem('saturn.token')!));
        const headers = { authorization: `Bearer ${token}` };
        assert.equal((await fetch(origin + '/v1/w/bootstrap', { headers })).status, 403);
        await page.reload();
        await expect(page.getByRole('status')).toHaveText('Ожидаем одобрения доступа');
        run("UPDATE beta_requests SET status = 'approved' WHERE user_id = (SELECT id FROM users WHERE email = ?)", 'waiting@example.test');
        await expect(page.getByText('Расскажите о себе', { exact: true })).toBeVisible({ timeout: 12_000 });
        assert.equal((await fetch(origin + '/v1/w/bootstrap', { headers })).status, 200);
        await page.getByRole('button', { name: 'Дальше', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Назад', exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Дальше', exact: true }).click();
        await page.getByRole('button', { name: 'Открыть Artifact', exact: true }).click();
        await expect(page.locator('.shell')).toBeVisible();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(origin + '/?api=' + encodeURIComponent(origin));
        const login = page.locator('.nav-actions').getByRole('link', { name: 'Войти в бету' });
        await expect(login).toBeVisible();
        await login.click();
        await expect(page.locator('.gate .sub')).toContainText('Вы вошли как waiting@example.test.');
        await expect(page.locator('.shell')).not.toBeVisible();
        await page.getByRole('button', { name: 'Открыть Artifact', exact: true }).click();
        await expect(page.locator('.shell')).toBeVisible();
        await page.goto(origin + '/app/#/login');
        await page.getByRole('button', { name: 'Выйти и войти с другой почтой' }).click();
        await expect(page.locator('input[type=email]')).toHaveValue('');
        await expect.poll(async () => (await fetch(origin + '/v1/me', { headers })).status).toBe(401);
        assert.equal((await page.context().cookies()).some(c => c.name === 'saturn.beta-email'), false);
        await fetch(origin + '/v1/beta/apply', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Другой', email: 'other@example.test', consent: true }),
        });
        await page.locator('input[type=email]').fill('other@example.test');
        await page.getByRole('button', { name: 'Войти', exact: true }).click();
        await expect(page.getByPlaceholder('6 цифр')).toBeVisible();
        await page.getByPlaceholder('6 цифр').fill(outbox.at(-1)!.subject.slice(0, 6));
        await expect(page.getByRole('status')).toHaveText('Ожидаем одобрения доступа');
        await expect(page.locator('.gate .sub')).toContainText('other@example.test');
        await page.getByRole('button', { name: 'Войти с другой почтой' }).click();
        await expect(page.locator('input[type=email]')).toHaveValue('');
        await page.reload();
        await expect(page.locator('input[type=email]')).toHaveValue('');
        // Отложенный ответ на запрос старой почты не возвращает её после смены.
        let release!: () => void;
        const pending = new Promise<void>(r => { release = r; });
        await page.route(origin + '/v1/auth/request', async route => {
            await pending;
            await route.fulfill({ json: { ok: true, poll: 'obsolete' } });
        });
        await page.locator('input[type=email]').fill('stale@example.test');
        const sent = page.waitForRequest(origin + '/v1/auth/request');
        await page.getByRole('button', { name: 'Войти', exact: true }).click();
        await sent;
        const response = page.waitForResponse(origin + '/v1/auth/request');
        await page.evaluate(async (modulePath) => { await (await import(modulePath)).signOut(); }, '/app/src/account.js');
        release();
        await response;
        await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
        await expect(page.getByPlaceholder('6 цифр')).not.toBeVisible();
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        await new Promise<void>(r => server.close(() => r()));
    }
});
