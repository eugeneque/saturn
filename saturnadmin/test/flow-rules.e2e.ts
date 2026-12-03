import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-flowrules-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const SHOTS = process.env.SHOTS_DIR;

test('редактор таскфлоу: масштаб колесом, блок из нижней панели, условие «Если» с действиями сохраняется в проект', { timeout: 120_000 }, async () => {
    const server = createApp();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'arch', 'arch@test.local', 'Анна', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'arch', Date.now());
        const token = createSession('app', 'arch', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        const project = async () => (await api('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'lab');
        const meFull = await api('/v1/me');
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Лаборатория', type: 'team' } });
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        await api('/v1/w/records', { kind: 'folder', id: 'lab', data: { name: 'Испытания', type: 'project', code: 'LAB', spaceId: 'team' } });

        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        await context.addInitScript(({ token, meFull }) => {
            localStorage.setItem('saturn.token', JSON.stringify(token));
            localStorage.setItem('saturn.me', JSON.stringify(meFull));
        }, { token, meFull });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(origin + '/app/#/tasks/lab');
        await expect(page.getByRole('heading', { name: 'Испытания' })).toBeVisible();
        await page.evaluate(async (path) => { const m = await import(path); m.projectSettings('lab'); }, '/app/src/spacesettings.js');
        const settings = page.locator('.folder-settings-page');
        await settings.locator('.cfg-nav-item', { hasText: 'Таскфлоу' }).click();
        await settings.getByRole('button', { name: 'Новый таскфлоу' }).click();
        await page.locator('.pop').getByRole('menuitem', { name: 'Задача', exact: true }).click();
        const editor = page.locator('.wf-editor');
        await expect(editor.locator('.wf-node')).toHaveCount(6);

        // Колесо мыши масштабирует схему, а не страницу.
        const zoom = editor.locator('.wf-zoom');
        const z0 = parseInt((await zoom.textContent())!);
        const c = (await editor.locator('.wf-canvas').boundingBox())!;
        await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
        await page.mouse.wheel(0, 300);
        await expect.poll(async () => parseInt((await zoom.textContent())!)).toBeLessThan(z0);
        await page.mouse.wheel(0, -300);
        await editor.getByRole('button', { name: 'Показать всю схему' }).click();

        // Условие: перетаскиваем блок «Застряла в статусе» из нижней панели на полотно.
        await editor.getByRole('tab', { name: 'Условия' }).click();
        const tile = editor.locator('.wf-tile-rule').first();
        const t = (await tile.boundingBox())!;
        const node = (await editor.locator('.wf-node[data-node="progress"]').boundingBox())!;
        await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2);
        await page.mouse.down();
        await page.mouse.move(node.x + 60, node.y + 160, { steps: 10 });
        await page.mouse.up();
        const rule = editor.locator('.wf-rule');
        await expect(rule).toHaveCount(1);
        await expect(rule).toContainText('в статусе дольше 7 дней');
        await expect(rule).toContainText('Приоритет выше');
        // Свойства условия — справа: срок, статус и действие «перевести в статус».
        const insp = editor.locator('.wf-inspector');
        await expect(insp).toContainText('Условие «Если»');
        await insp.getByLabel('Статус условия').selectOption('progress');
        await insp.getByLabel('Дней').fill('10');
        await insp.getByRole('button', { name: 'Действие', exact: true }).click();
        await page.locator('.pop').getByText('Перевести в статус').click();
        await insp.getByLabel('Новый статус').selectOption('done');
        await expect(rule).toContainText('в статусе дольше 10 дней');
        await expect(rule).toContainText('Статус → Выполнено');
        await expect(editor.locator('.wf-rule-edge')).toHaveCount(2);
        // Отмена и повтор действий.
        await editor.getByLabel('Отменить действие').click();
        await expect(rule).not.toContainText('Статус → Выполнено');
        await editor.getByLabel('Повторить действие').click();
        await expect(rule).toContainText('Статус → Выполнено');
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'flow-rules.png') });

        await editor.getByRole('button', { name: 'Сохранить таскфлоу' }).click();
        await expect(page.getByText('Таскфлоу сохранён').first()).toBeVisible();
        await expect.poll(async () => (await project()).workflows?.[0]?.rules?.[0]).toMatchObject({
            status: 'progress', conditions: [{ kind: 'stale', days: 10 }], actions: [{ kind: 'priority', mode: 'up' }, { kind: 'status', to: 'done' }],
        });
        assert.deepEqual(errors, []);
    } finally { await browser.close(); server.close(); }
});
