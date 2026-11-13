import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-wf-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const SHOTS = process.env.SHOTS_DIR;

test('свой тип со значком, схема пути статусов, шаблон задачи с полями и создание элемента по шаблону', { timeout: 120_000 }, async () => {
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
        await expect(page.locator('.task-split')).toBeVisible();
        const prompt = async (value: string, ok: string) => {
            const m = page.locator('.modal').last();
            await m.locator('input').fill(value);
            await m.getByRole('button', { name: ok }).click();
        };

        // Свой тип: название, значок из набора; путь создаётся из встроенного цикла задачи.
        await page.evaluate(async (path) => { const m = await import(path); m.projectSettings('lab'); }, '/app/src/spacesettings.js');
        const settings = page.locator('.folder-settings-page');
        const saveSettings = async () => {
            await settings.getByRole('button', { name: 'Сохранить', exact: true }).click();
            await expect(settings.getByText('Все изменения сохранены')).toBeVisible();
        };
        await settings.getByRole('button', { name: 'Типы и правила' }).click();
        await settings.getByRole('button', { name: 'Свой тип' }).click();
        await prompt('Испытание', 'Создать');
        const card = settings.locator('.wi-type-card').filter({ has: page.getByLabel('Тип Испытание') });
        await expect(card).toBeVisible();
        await card.getByLabel('Сменить значок типа').click();
        await expect(page.locator('.wf-icon')).toHaveCount(20);
        await page.locator('.wf-icon[title="cpu"]').click();
        await saveSettings();
        await expect.poll(async () => (await project()).customTypes?.[0]?.icon).toBe('cpu');
        const typeId = (await project()).customTypes[0].id;

        // Графический редактор пути: новый блок со своим названием и стрелки к нему и от него.
        await card.getByRole('button', { name: 'Схема' }).click();
        const editor = page.locator('.wf-editor');
        await expect(editor.locator('.wf-node')).toHaveCount(6);
        await editor.getByRole('button', { name: 'Новый блок' }).click();
        await prompt('На испытаниях', 'Добавить');
        const lab = editor.locator('.wf-node', { hasText: 'На испытаниях' });
        await expect(lab).toBeVisible();
        const drag = async (from: any, to: any) => {
            const a = (await from.boundingBox())!, b = (await to.boundingBox())!;
            await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
            await page.mouse.down();
            await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
            await page.mouse.up();
        };
        // Блок можно поставить куда угодно.
        const before = (await lab.boundingBox())!;
        await drag(lab.locator('.wf-node-text'), editor.locator('.wf-canvas'));
        await expect.poll(async () => (await lab.boundingBox())!.x).not.toBe(before.x);
        await drag(editor.locator('.wf-node[data-node="todo"] .wf-port'), lab);
        await drag(lab.locator('.wf-port'), editor.locator('.wf-node[data-node="done"]'));
        await expect(editor.locator('.wf-edge')).toHaveCount(12);
        // Цвет и категория своего блока — в инспекторе.
        await lab.click();
        await editor.getByLabel('Категория статуса').selectOption('active');
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'wf-1-editor.png') });
        await editor.getByRole('button', { name: 'Сохранить путь' }).click();
        await expect(settings.locator('.cfg-nav-item', { hasText: 'Пути статусов' }).locator('.cfg-dot')).toBeVisible();
        await saveSettings();
        await expect.poll(async () => (await project()).statuses?.[0]?.name).toBe('На испытаниях');
        const p1 = await project();
        const labId = p1.statuses[0].id;
        const wf = p1.workflows.find((w: any) => w.id === p1.customTypes[0].workflow);
        assert.ok(wf.transitions.todo.includes(labId));
        assert.deepEqual(wf.transitions[labId], ['done']);
        assert.ok(wf.layout[labId].x > 0);
        await expect(card.locator('.wi-flow')).toContainText('На испытаниях');

        // Шаблон задачи: тип «Испытание», текст и своё поле со значением по умолчанию.
        await settings.getByRole('button', { name: 'Шаблоны задач' }).click();
        await settings.getByRole('button', { name: 'Новый шаблон' }).click();
        await prompt('Протокол испытаний', 'Создать');
        const tpl = page.locator('.modal').last();
        await tpl.getByLabel('Тип элемента').selectOption({ label: 'Испытание' });
        await tpl.getByLabel('Название элемента').fill('Испытание на климатику');
        await tpl.getByRole('button', { name: 'Поле шаблона' }).click();
        await prompt('Температура', 'Добавить');
        await tpl.getByLabel('Вид поля').selectOption('number');
        await tpl.getByLabel('Поле «Температура»').fill('23');
        await tpl.getByLabel('Поле «Температура»').press('Tab');
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'wf-2-template.png') });
        await tpl.getByRole('button', { name: 'Сохранить шаблон' }).click();
        await saveSettings();
        await expect.poll(async () => (await project()).templates?.[0]?.name).toBe('Протокол испытаний');
        const p2 = await project();
        const field = p2.fields.find((f: any) => f.name === 'Температура');
        assert.deepEqual(field.templates, [p2.templates[0].id]);
        assert.deepEqual(p2.templates[0].values, { [field.id]: 23 });
        await settings.getByRole('button', { name: 'Пути статусов' }).click();
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'wf-3-settings.png') });
        await settings.getByRole('button', { name: 'Назад' }).click();
        await expect(page.locator('.task-split')).toBeVisible();

        // Создание по шаблону: тип, название и поле подставлены.
        await page.getByRole('button', { name: 'Новая задача' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByLabel('Шаблон').selectOption({ label: 'Протокол испытаний' });
        await expect(dialog.getByRole('radio', { name: 'Испытание' })).toHaveAttribute('aria-checked', 'true');
        await expect(dialog.getByLabel('Название *')).toHaveValue('Испытание на климатику');
        await expect(dialog.getByLabel('Поле «Температура»')).toHaveValue('23');
        await dialog.getByRole('button', { name: 'Создать', exact: true }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task.find((t: any) => t.title === 'Испытание на климатику')).toMatchObject({ type: typeId, status: 'todo', fields: { [field.id]: 23 } });

        // Переходы — по стрелкам схемы: из «К выполнению» в свой блок.
        await page.locator('.task-list-item', { hasText: 'Испытание на климатику' }).click();
        const drawer = page.getByRole('region', { name: 'Детали задачи' });
        await expect(drawer.getByRole('button', { name: 'Испытание' })).toBeVisible();
        await expect(drawer.getByLabel('Поле «Температура»')).toHaveValue('23');
        await drawer.getByRole('button', { name: 'К выполнению' }).click();
        await page.locator('.pop').getByRole('button', { name: 'На испытаниях', exact: true }).click();
        await expect(drawer.getByRole('button', { name: 'На испытаниях' })).toBeVisible();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task.find((t: any) => t.title === 'Испытание на климатику').status).toBe(labId);
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'wf-4-task.png') });
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
