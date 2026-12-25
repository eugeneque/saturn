import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-login-'));
process.env.WEB_DIR = resolve('../saturnweb');
process.env.ADMIN_EMAILS = 'boss@saturn.test';
process.env.ADMIN_PASSWORD = 'boss-password';
delete process.env.LDAP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('админка заводит пользователя → лендинг → вход → приглашение → смена аккаунта', { timeout: 60_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const errors: string[] = [];
        const admin = await (await browser.newContext()).newPage();
        admin.on('pageerror', e => errors.push(e.message));
        await admin.goto(origin + '/admin');
        await admin.getByLabel('Почта').fill('boss@saturn.test');
        await admin.getByLabel('Пароль').fill('boss-password');
        await admin.getByRole('button', { name: 'Войти' }).click();
        await admin.getByText('Добавить пользователя').click();
        await admin.getByLabel('Почта', { exact: true }).fill('anna@saturn.test');
        await admin.getByLabel('Имя', { exact: true }).fill('Анна');
        await admin.getByLabel('Пароль', { exact: true }).fill('anna-password');
        await admin.getByRole('button', { name: 'Добавить' }).click();
        await expect(admin.getByText('Пользователь добавлен')).toBeVisible();

        const page = await (await browser.newContext()).newPage();
        page.on('pageerror', e => errors.push(e.message));
        // Лендинг в production отдаёт Caddy, в тесте — те же файлы через route.
        await page.route(origin + '/**', async route => {
            const path = new URL(route.request().url()).pathname;
            if (path === '/' || path === '/site.js' || path === '/site.css' || path.startsWith('/assets/')) {
                return route.fulfill({ path: resolve('../saturnsite', path === '/' ? 'index.html' : path.slice(1)) });
            }
            return route.continue();
        });
        await page.goto(origin + '/?api=' + encodeURIComponent(origin));
        await expect(page.locator('form')).toHaveCount(0);
        await page.getByRole('link', { name: 'Открыть Artifact' }).click();

        const loginField = page.getByLabel('Логин или почта'), password = page.getByLabel('Пароль');
        await loginField.fill('anna@saturn.test');
        await password.fill('wrong-password');
        await page.getByRole('button', { name: 'Войти', exact: true }).click();
        await expect(page.getByRole('alert')).toHaveText('Неверный логин или пароль');
        await password.fill('anna-password');
        await password.press('Enter');
        await expect(page.getByText('Расскажите о себе', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Дальше', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Назад', exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Дальше', exact: true }).click();
        await page.getByRole('button', { name: 'Открыть Artifact', exact: true }).click();
        await expect(page.locator('.shell')).toBeVisible();

        // Повторный заход на экран входа и выход: сеанс гаснет и на сервере.
        const token = await page.evaluate(() => JSON.parse(localStorage.getItem('saturn.token')!));
        await page.goto(origin + '/app/#/login');
        await expect(page.locator('.gate .sub')).toContainText('Вы вошли как anna@saturn.test.');
        await page.getByRole('button', { name: 'Выйти и войти с другим аккаунтом' }).click();
        await expect(loginField).toHaveValue('');
        await expect.poll(async () => (await fetch(origin + '/v1/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);

        // Приглашение по ссылке: вход прямо на странице приглашения.
        run("INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES('owner', 'owner@saturn.test', 'Владелец', 1, 1)");
        const owner = { authorization: `Bearer ${createSession('app', 'owner', '', 'web')}`, 'content-type': 'application/json' };
        const call = async (path: string, body: object) => {
            const r = await fetch(origin + path, { method: 'POST', headers: owner, body: JSON.stringify(body) });
            assert.ok(r.ok, path);
            return r.json();
        };
        await call('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' } });
        const link = await call('/v1/w/invite-links', { spaceId: 'team', ttl: '1d' });
        await page.goto(origin + '/app/#/join/' + link.token);
        await expect(page.getByRole('heading', { name: 'Вход в Artifact' })).toBeVisible();
        await loginField.fill('anna@saturn.test');
        await password.fill('anna-password');
        await page.getByRole('button', { name: 'Войти', exact: true }).click();
        await page.getByRole('button', { name: 'Принять приглашение' }).click();
        await expect(page.locator('.shell')).toBeVisible();

        // Ответ на вход, пришедший после выхода, не возвращает аккаунт.
        await page.goto(origin + '/app/#/login');
        await page.getByRole('button', { name: 'Выйти и войти с другим аккаунтом' }).click();
        let release!: () => void;
        const pending = new Promise<void>(r => { release = r; });
        await page.route(origin + '/v1/auth/login', async route => { await pending; await route.continue(); });
        await loginField.fill('anna@saturn.test');
        await password.fill('anna-password');
        const sent = page.waitForRequest(origin + '/v1/auth/login');
        await page.getByRole('button', { name: 'Войти', exact: true }).click();
        await sent;
        const response = page.waitForResponse(origin + '/v1/auth/login');
        await page.evaluate(async (modulePath) => { await (await import(modulePath)).signOut(); }, '/app/src/account.js');
        release();
        await response;
        await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
        assert.equal(await page.evaluate(() => localStorage.getItem('saturn.token')), null);
        assert.deepEqual(errors, []);
        if (process.env.SHOT_DIR) {
            await page.screenshot({ path: join(process.env.SHOT_DIR, 'gate.png') });
            await admin.goto(origin + '/admin/users');
            await admin.getByText('Добавить пользователя').click();
            await admin.screenshot({ path: join(process.env.SHOT_DIR, 'admin.png') });
            await page.goto(origin + '/?api=' + encodeURIComponent(origin));
            await page.locator('#start').scrollIntoViewIfNeeded();
            await page.waitForTimeout(800);
            await page.screenshot({ path: join(process.env.SHOT_DIR, 'site.png') });
        }
    } finally {
        await browser.close();
        await new Promise<void>(r => server.close(() => r()));
    }
});
