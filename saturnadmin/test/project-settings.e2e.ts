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

test('project settings routes, avatars and layout', { timeout: 90_000 }, async () => {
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
        for (const id of ['reader', 'moderator']) {
            run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, id + '@test.local', id === 'reader' ? 'Читатель' : 'Модератор', Date.now(), Date.now());
            run('INSERT INTO w_space_members(owner_id, space_id, user_id) VALUES(?,?,?)', 'dialogs', 'team', id);
        }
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

        const row = page.locator('.proj-row').filter({ hasText: 'Тестовый проект' });
        await row.click({ button: 'right' });
        await page.getByText('Настройки проекта…', { exact: true }).click();
        // Настройки проекта — отдельная страница с разделами; правки копятся и сохраняются кнопкой.
        const dialog = page.locator('.folder-settings-page');
        await expect(dialog).toBeVisible();
        await expect(page).toHaveURL(/#\/projectSettings\/project$/);
        await expect(dialog.getByRole('navigation', { name: 'Разделы настроек' }).getByRole('button')).toHaveCount(11);
        await dialog.getByRole('button', { name: 'Участники и доступ' }).click();
        await expect(page).toHaveURL(/#\/projectSettings\/project\/members$/);
        await expect(dialog.getByText('Архитектор', { exact: true })).toBeVisible();
        await expect(dialog.locator('.project-member')).toHaveCount(3);
        const reader = dialog.locator('.project-member').filter({ hasText: 'reader@test.local' });
        await reader.getByLabel('Права: Читатель').selectOption('read');
        await expect(reader.getByLabel('Права: Читатель')).toHaveValue('read');
        // Редкие действия с участником — в меню «…» строки.
        await reader.getByRole('button', { name: 'Действия: Читатель' }).click();
        await page.getByRole('menuitem', { name: 'Назначить модератором' }).click();
        await expect(reader).toContainText('Модератор');
        await reader.getByRole('button', { name: 'Действия: Читатель' }).click();
        await expect(page.getByRole('menuitem', { name: 'Снять модератора' })).toBeVisible();
        await page.keyboard.press('Escape');
        await dialog.getByRole('button', { name: 'Основное' }).click();
        await expect(dialog.locator('.proj-tile').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(dialog.getByLabel('Название проекта')).toHaveValue('Тестовый проект');
        await dialog.getByRole('button', { name: '🚀', exact: true }).click();
        await dialog.getByLabel('Название проекта').fill('Обновлённый проект');
        // До сохранения сервер и сайдбар видят прежние значения.
        await expect(dialog.getByText('Есть несохранённые изменения')).toBeVisible();
        assert.equal((await api('/v1/w/bootstrap')).folder.find((p: any) => p.id === 'project').name, 'Тестовый проект');
        await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click();
        await expect(dialog.getByText('Все изменения сохранены')).toBeVisible();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).folder.find((p: any) => p.id === 'project').name).toBe('Обновлённый проект');
        // «Отменить» возвращает сохранённое.
        await dialog.getByLabel('Название проекта').fill('Черновик');
        await dialog.getByRole('button', { name: 'Отменить', exact: true }).click();
        await expect(dialog.getByLabel('Название проекта')).toHaveValue('Обновлённый проект');
        // Настройки — на весь экран: «Назад» возвращает к задачам, сайдбар появляется вне настроек и показывает сохранённое.
        await dialog.getByRole('button', { name: 'Назад' }).click();
        await expect(page.locator('.task-split')).toBeVisible();
        await page.goto(origin + '/app/#/dashboard');
        await expect(page.locator('.proj-row').filter({ hasText: 'Обновлённый проект' }).locator('.proj-tile')).toHaveText('🚀');
        await page.locator('.proj-row').filter({ hasText: 'Обновлённый проект' }).click();
        await page.getByTitle('Проекты пространства').click();
        await page.getByText('Настройки проекта…', { exact: true }).click();
        await expect(dialog).toBeVisible();
        const chooser = page.waitForEvent('filechooser');
        await dialog.getByRole('button', { name: 'Загрузить SVG', exact: true }).click();
        await (await chooser).setFiles({ name: 'avatar.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="red"/></svg>') });
        await expect(dialog.locator('.proj-tile img').first()).toBeVisible();
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
        await expect.poll(async () => (await api('/v1/w/bootstrap')).folder.find((p: any) => p.id === 'project').iconImage).toMatch(/^data:image/);
        // @ts-ignore — импорт по URL в браузере, tsc его не резолвит.
        await page.evaluate(async () => { const m = await import('/app/src/spacesettings.js'); m.spaceSettings('team', 'projects'); });
        const space = page.locator('.space-settings-page');
        await expect(space).toBeVisible();
        await expect(page.locator('.project-list-row')).toHaveCount(1);
        await expect(page.locator('.project-list-row .proj-tile img')).toBeVisible();
        for (const width of [1280, 391, 320]) {
            await page.setViewportSize({ width, height: 600 });
            assert.ok(await space.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        }
        await page.getByRole('button', { name: 'Настройки проекта «Обновлённый проект»' }).click();
        await expect(dialog).toBeVisible();
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await page.screenshot({ path: '/tmp/project-settings-mobile.png', fullPage: true, animations: 'disabled' });
        await page.setViewportSize({ width: 1280, height: 950 });
        await page.screenshot({ path: '/tmp/project-settings-desktop.png', fullPage: true, animations: 'disabled' });
        await dialog.getByRole('button', { name: 'Вернуть букву проекта' }).click();
        await expect(dialog.locator('.proj-tile').first()).toHaveText('О');
        // Уход со страницы с несохранёнными правками спрашивает, сохранить ли.
        await dialog.getByRole('button', { name: 'Назад' }).click();
        await page.locator('.modal').last().getByRole('button', { name: 'Сохранить' }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).folder.find((p: any) => p.id === 'project').iconImage).toBe('');
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
