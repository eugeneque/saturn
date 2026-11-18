import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-trash-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;

test('корзина проекта и документация задачи в интерфейсе', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await engine.launch();
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'u', 'u@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'u', Date.now());
        const token = createSession('app', 'u', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' } });
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        await api('/v1/w/records', { kind: 'folder', id: 'a', data: { name: 'Проект А', type: 'project', code: 'AAA', spaceId: 'team' } });
        await api('/v1/w/records', { kind: 'folder', id: 'b', data: { name: 'Проект Б', type: 'project', code: 'BBB', spaceId: 'team' } });
        await api('/v1/w/records', { kind: 'task', id: 'ta', data: { title: 'Задача А', spaceId: 'team', projectId: 'a', status: 'todo' } });
        await api('/v1/w/records', { kind: 'task', id: 'tb', data: { title: 'Задача Б', spaceId: 'team', projectId: 'b', status: 'todo' } });
        await api('/v1/w/pages/spec', { spaceId: 'team', title: 'ТЗ проекта', content: '{}' });
        await api('/v1/w/records/delete', { kind: 'task', id: 'tb' });
        await api('/v1/w/pages/old-a', { spaceId: 'team', folderId: 'a', title: 'Старая методика А', content: '{}' });
        await api('/v1/w/pages/old-b', { spaceId: 'team', folderId: 'b', title: 'Методика Б', content: '{}' });
        await api('/v1/w/pages/old-a/delete', {});
        await api('/v1/w/pages/old-b/delete', {});
        const me = await api('/v1/me');
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' });
        await page.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/#/tasks/a');
        await expect(page.getByText('Задача А').first()).toBeVisible();

        // Корзина проекта А пуста: удалённая задача Б лежит в корзине другого проекта.
        await page.locator('.tasks-more').click();
        await page.getByText('Корзина', { exact: true }).click();
        const dialog = page.locator('.modal');
        await expect(dialog).toContainText('Удалённых задач нет');
        await expect(dialog).not.toContainText('Задача Б');
        await dialog.getByRole('button', { name: 'Закрыть' }).click();

        // Удаляем задачу А через карточку — она появляется в корзине проекта А и возвращается.
        await page.getByText('Задача А').first().click();
        await page.locator('.issue-detail').getByRole('button', { name: 'Ещё', exact: true }).click();
        await page.getByText('Удалить задачу', { exact: true }).click();
        await page.locator('.modal').getByRole('button', { name: 'Удалить', exact: true }).click();
        await expect.poll(async () => (await api('/v1/w/trash?project=a&kind=task')).items.length).toBe(1);
        await page.locator('.tasks-more').click();
        await page.getByText('Корзина', { exact: true }).click();
        await expect(page.locator('.trash-row')).toHaveCount(1);
        await expect(page.locator('.trash-row')).toContainText('Задача А');
        await expect(page.locator('.trash-row')).toContainText('AAA-1');
        await page.locator('.trash-row').getByRole('button', { name: 'Вернуть' }).click();
        await expect(page.getByText('Удалённых задач нет')).toBeVisible();
        await page.locator('.modal').getByRole('button', { name: 'Закрыть' }).click();
        await expect(page.getByText('Задача А').first()).toBeVisible();
        assert.equal((await api('/v1/w/trash?project=a&kind=task')).items.length, 0);

        // Документация: добавляем страницу к задаче и видим её с обеих сторон.
        await page.getByText('Задача А').first().click();
        await page.getByRole('button', { name: 'Редактировать' }).click();
        await page.getByRole('tab', { name: /Документация/ }).click();
        await page.getByRole('button', { name: /Добавить страницу/ }).click();
        await page.getByRole('button', { name: 'ТЗ проекта' }).click();
        await expect(page.locator('.wi-rel').filter({ hasText: 'ТЗ проекта' })).toContainText('ссылка');
        await expect.poll(async () => (await api('/v1/w/items/AAA-1/pages')).pages.map((p: any) => p.id)).toEqual(['spec']);
        assert.deepEqual((await api('/v1/w/pages/spec/tasks')).tasks.map((t: any) => t.key), ['AAA-1']);

        // Страницы в корзине проекта А: вкладки, общий поиск, возврат.
        await page.locator('.tasks-more').click();
        await page.getByText('Корзина', { exact: true }).click();
        const trash = page.locator('.modal');
        await expect(trash.getByRole('tab', { name: /Задачи/ })).toContainText('0');
        await expect(trash.getByRole('tab', { name: /Страницы/ })).toContainText('1');
        await trash.getByRole('tab', { name: /Страницы/ }).click();
        await expect(trash.locator('.trash-row')).toHaveCount(1);
        await expect(trash.locator('.trash-row')).toContainText('Старая методика А');
        await expect(trash).not.toContainText('Методика Б');
        // Поиск идёт сразу по обеим вкладкам: запрос, которого нет на открытой, переключает на ту, где есть.
        await trash.getByRole('tab', { name: /Задачи/ }).click();
        await trash.getByLabel('Поиск в корзине').fill('старая');
        await expect(trash.getByRole('tab', { name: /Страницы/ })).toContainText('1');
        await expect(trash.getByRole('tab', { name: /Страницы/ })).toHaveAttribute('aria-selected', 'true');
        await trash.getByLabel('Поиск в корзине').fill('нет такого');
        await expect(trash.getByText('Ничего не найдено')).toBeVisible();
        await trash.getByLabel('Поиск в корзине').fill('');
        await trash.locator('.trash-row').getByRole('button', { name: 'Вернуть' }).click();
        await expect(trash.getByText('Удалённых страниц нет')).toBeVisible();
        assert.equal((await api('/v1/w/pages/old-a')).folderId, 'a');
        assert.equal((await api('/v1/w/trash?kind=page')).items.length, 1);
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
