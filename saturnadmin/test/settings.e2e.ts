// Настройки веба: аккаунт с устройствами (сеансы с сервера), таблица пространств, пресеты сайдбара.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-settings-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { one, run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;
const shots = process.env.SHOTS_DIR;

test('Настройки: устройства, пространства и пресеты сайдбара', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await engine.launch();
    try {
        run('INSERT INTO users(id, email, name, nickname, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?, ?)', 'set', 'set@test.local', 'Ева', 'eva', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'set', Date.now());
        const token = createSession('app', 'set', 'Chrome', 'web');
        createSession('app', 'set', 'MacBook Pro', 'macos');
        const count = () => (one<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE kind = 'app' AND subject = 'set'"))!.n;
        assert.equal(count(), 2);

        const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
        const errors: string[] = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.addInitScript((token) => localStorage.setItem('saturn.token', JSON.stringify(token)), token);
        await page.goto(origin + '/app/');
        await expect(page.locator('.shell')).toBeVisible();
        await page.evaluate(async () => { const path = '/app/src/workspace.js'; (await import(path)).open({ type: 'settings', id: 'profile' }); });

        // Аккаунт: таблица устройств и выход на другом устройстве.
        const devices = page.getByRole('table', { name: 'Устройства' });
        await expect(devices.getByText('MacBook Pro')).toBeVisible();
        await expect(devices.getByText('Это устройство')).toBeVisible();
        if (shots) await page.screenshot({ path: join(shots, 'account.png'), fullPage: true });
        await devices.getByRole('button', { name: 'Выйти' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click();
        await expect(devices.getByText('MacBook Pro')).toHaveCount(0);
        assert.equal(count(), 1);
        await expect(page.getByRole('button', { name: 'Выйти на других устройствах' })).toBeDisabled();

        // Пространства: создаём, видим в таблице, фильтр по типу.
        await page.locator('.setp-item', { hasText: 'Пространства' }).click();
        await page.getByRole('button', { name: 'Новое пространство' }).click();
        await page.getByRole('dialog').getByRole('radio', { name: /Для работы/ }).click();
        await page.getByRole('dialog').getByRole('button', { name: /Продолжить/ }).click();
        await page.getByRole('dialog').locator('input.input').fill('Команда');
        await page.getByRole('dialog').getByRole('button', { name: 'Создать пространство' }).click();
        const spaces = page.getByRole('table', { name: 'Пространства' });
        await expect(spaces.getByText('Команда')).toBeVisible();
        await page.getByRole('button', { name: 'Тип' }).click();
        await page.getByRole('menuitem', { name: 'Личные' }).click();
        await expect(spaces.getByText('Команда')).toHaveCount(0);
        await page.getByRole('button', { name: 'Личные' }).click();
        await page.getByRole('menuitem', { name: 'Все типы' }).click();
        await expect(spaces.getByText('Команда')).toBeVisible();
        if (shots) await page.screenshot({ path: join(shots, 'spaces.png'), fullPage: true });

        // Сайдбар: свой пресет из двух разделов, сохранение и применение.
        await page.locator('.setp-item', { hasText: 'Сайдбар' }).click();
        await page.getByRole('button', { name: 'Новый пресет' }).click();
        await page.getByRole('textbox', { name: 'Название пресета' }).fill('Почта');
        await page.getByRole('button', { name: 'Добавить раздел' }).click();
        await page.getByRole('menuitem', { name: 'Почта' }).click();
        await page.getByRole('button', { name: 'Добавить раздел' }).click();
        await page.getByRole('menuitem', { name: 'Календарь' }).click();
        await page.getByRole('button', { name: 'Сохранить изменения' }).click();
        await expect(page.getByRole('button', { name: 'Сохранить изменения' })).toBeDisabled();
        await page.getByRole('button', { name: 'Предпросмотр' }).click();
        await expect(page.locator('.st-preview')).toContainText('Календарь');
        if (shots) await page.screenshot({ path: join(shots, 'sidebar.png'), fullPage: true });
        await page.locator('.st-editor-foot').getByRole('button', { name: 'Применить' }).click();
        await expect(page.locator('.st-preset.sel .st-pill.on')).toBeVisible();
        const hidden = await page.evaluate(async () => { const path = '/app/src/store.js'; return (await import(path)).setting('sidebar.hidden'); });
        assert.deepEqual(hidden.split(',').sort(), ['events', 'ext', 'projects', 'records', 'spaces', 'wiki']);
        await page.reload();
        await expect(page.locator('.st-preset', { hasText: 'Почта' })).toBeVisible();

        await page.setViewportSize({ width: 390, height: 800 });
        await page.locator('.setp-item', { hasText: 'Пространства' }).click();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        assert.equal(overflow, false, 'без горизонтальной прокрутки на ширине телефона');
        if (shots) await page.screenshot({ path: join(shots, 'phone.png'), fullPage: true });
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
