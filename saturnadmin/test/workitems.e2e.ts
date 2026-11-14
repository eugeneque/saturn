import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-wi-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const SHOTS = process.env.SHOTS_DIR;

test('рабочие элементы: типы, поля, связи, таблица с фильтрами и экспортом, Гант, настройки проекта', { timeout: 120_000 }, async () => {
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
        const meFull = await api('/v1/me');
        const day = 864e5, now = Date.now();
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Миртек', type: 'team' } });
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        await api('/v1/w/records', { kind: 'folder', id: 'mtr', data: { name: 'Счётчик', type: 'project', code: 'MTR', spaceId: 'team',
            fields: [{ id: 'ext', name: 'Внешний ID', kind: 'text', types: ['requirement'], required: true }, { id: 'std', name: 'Стандарт', kind: 'list', options: ['ГОСТ 31818.11', 'IEC 62053-21'] }],
            versions: [{ id: 'v1', name: 'ПО 1.0', date: now + 20 * day, status: 'open' }, { id: 'v2', name: 'ПО 2.0', date: now + 50 * day, status: 'open' }],
            categories: [{ id: 'metro', name: 'Метрология' }], typeConfig: { defect: { required: ['versionId'] } },
            attributes: { customer: 'Россети', variant: 'Трёхфазный', standards: ['ГОСТ 31818.11'] } } });
        const put = (id: string, data: object) => api('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', projectId: 'mtr', ...data } });
        await put('r1', { title: 'Класс точности 1', type: 'requirement', fields: { ext: 'REQ-1', std: 'ГОСТ 31818.11' }, versionId: 'v1', start: now - 3 * day, due: now + 10 * day });
        await put('r2', { title: 'Самодиагностика', type: 'requirement', fields: { ext: 'REQ-2' }, versionId: 'v2', parentId: 'r1', start: now + 5 * day, due: now + 30 * day });
        await put('t1', { title: 'Прогон точности', type: 'testrun', relations: [{ type: 'relates', to: 'r1' }], start: now + 8 * day, due: now + 12 * day });
        await put('d1', { title: 'Дрейф RTC', type: 'defect', versionId: 'v1', categoryId: 'metro', due: now - day });

        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
        await context.addInitScript(({ token, meFull }) => {
            localStorage.setItem('saturn.token', JSON.stringify(token));
            localStorage.setItem('saturn.me', JSON.stringify(meFull));
        }, { token, meFull });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(origin + '/app/#/tasks/mtr');
        await expect(page.locator('.task-split')).toBeVisible();

        // Карточка требования: тип, версия, собственные поля, родитель и связи.
        await page.locator('.task-list-item', { hasText: 'Самодиагностика' }).click();
        const drawer = page.getByRole('region', { name: 'Детали задачи' });
        await expect(drawer.getByRole('button', { name: 'Требование' })).toBeVisible();
        await expect(drawer.getByRole('button', { name: 'Черновик' })).toBeVisible();
        await expect(drawer.getByLabel('Поле «Внешний ID»')).toHaveValue('REQ-2');
        await expect(drawer.getByRole('button', { name: /MTR-1 Класс точности 1/ })).toBeVisible();
        // Переход по циклу требования: черновик → на согласование.
        await drawer.getByRole('button', { name: 'Черновик' }).click();
        await page.locator('.pop').getByRole('button', { name: 'На согласование', exact: true }).click();
        await expect(drawer.getByRole('button', { name: 'На согласовании' })).toBeVisible();
        // Изменение собственного поля пишется в историю.
        await drawer.getByLabel('Поле «Внешний ID»').fill('REQ-2a');
        await drawer.getByLabel('Поле «Внешний ID»').press('Enter');
        await drawer.getByRole('tab', { name: /История/ }).click();
        await expect(drawer.locator('.tp-history')).toContainText('изменил(а) «Внешний ID»');
        await drawer.getByRole('tab', { name: /Связи/ }).click();
        await page.locator('.task-list-item', { hasText: 'Класс точности 1' }).click();
        await drawer.getByRole('tab', { name: /Связи/ }).click();
        await expect(drawer.locator('.wi-relations')).toContainText('Самодиагностика');
        await expect(drawer.locator('.wi-relations')).toContainText('Прогон точности');
        if (SHOTS) await page.screenshot({ path: join(SHOTS, '1-drawer.png') });

        // Создание ошибки: тип в форме (выпадающий список), версия обязательна.
        await page.getByRole('button', { name: 'Новая задача' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('button', { name: 'Тип элемента' }).click();
        await page.locator('.pop').getByRole('button', { name: 'Ошибка', exact: true }).click();
        await expect(dialog.getByRole('button', { name: 'Тип элемента' })).toContainText('Ошибка');
        await dialog.getByLabel('Название *').fill('Нет связи по PLC');
        await dialog.getByLabel(/Версия/).selectOption({ label: 'ПО 2.0' });
        if (SHOTS) await page.screenshot({ path: join(SHOTS, '2-create.png') });
        await dialog.getByRole('button', { name: 'Создать', exact: true }).click();
        await expect(page.locator('.task-list-item', { hasText: 'Нет связи по PLC' })).toBeVisible();

        // Таблица: встроенный фильтр «Требования без проверок» и группировка дефектов по версиям.
        await page.getByRole('button', { name: 'Таблица', exact: true }).click();
        await expect(page.locator('.wi-table tbody tr')).toHaveCount(5);
        // Дерево: потомок идёт сразу под родителем, с отступом.
        const titles = await page.locator('.wi-table td.c-title').allInnerTexts();
        assert.equal(titles[titles.findIndex((x) => x.includes('Класс точности 1')) + 1].trim(), '└Самодиагностика');
        await page.getByRole('button', { name: 'Сохранённые фильтры' }).click();
        await page.locator('.pop').getByRole('button', { name: 'Требования без проверок' }).click();
        await expect(page.locator('.wi-table tbody tr')).toHaveCount(1);
        await expect(page.locator('.wi-table')).toContainText('Самодиагностика');
        await page.getByRole('button', { name: 'Сохранённые фильтры' }).click();
        await page.locator('.pop').getByRole('button', { name: 'Открытые ошибки по версиям' }).click();
        await expect(page.locator('.wi-group-row')).toHaveText([/ПО 1\.0.*· 1/, /ПО 2\.0.*· 1/]);
        if (SHOTS) await page.screenshot({ path: join(SHOTS, '3-table.png') });

        // Свой сохранённый фильтр виден всем участникам проекта (хранится в проекте).
        await page.getByLabel('Группировка').selectOption('categoryId');
        await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
        await page.locator('.modal input').fill('Дефекты по категориям');
        await page.locator('.modal').getByRole('button', { name: 'Сохранить' }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'mtr').views?.[0]?.name).toBe('Дефекты по категориям');

        // Экспорт в CSV и Excel.
        const [csv] = await Promise.all([page.waitForEvent('download'), (async () => {
            await page.getByRole('button', { name: 'Экспорт' }).click();
            await page.locator('.pop').getByRole('button', { name: 'CSV' }).click();
        })()]);
        const text = readFileSync(await csv.path(), 'utf8');
        assert.ok(text.startsWith('﻿Ключ;Тип;Название;Статус'), text.slice(0, 80));
        assert.match(text, /Дрейф RTC;Новый;.*ПО 1\.0;Метрология/);
        const [xls] = await Promise.all([page.waitForEvent('download'), (async () => {
            await page.getByRole('button', { name: 'Экспорт' }).click();
            await page.locator('.pop').getByRole('button', { name: 'Excel (.xls)' }).click();
        })()]);
        assert.match(xls.suggestedFilename(), /^MTR-.*\.xls$/);
        assert.match(readFileSync(await xls.path(), 'utf8'), /<Worksheet ss:Name="Счётчик">/);

        // Гант — в разделе «Планирование»: полосы элементов с датами, сводная полоса родителя и вехи версий.
        await page.getByRole('button', { name: 'Планирование', exact: true }).first().click();
        await expect(page).toHaveURL(/#\/planning\/mtr/);
        await expect(page.locator('.plan-bar')).toHaveCount(3);
        await expect(page.locator('.plan-sum')).toHaveCount(1);
        await expect(page.locator('.plan-ver')).toHaveCount(2);
        await expect(page.locator('.plan-bar.late')).toHaveCount(1);
        if (SHOTS) await page.screenshot({ path: join(SHOTS, '4-gantt.png') });

        // Настройки проекта: раздел «Рабочие элементы».
        await page.goto(origin + '/app/#/tasks/mtr');
        await page.evaluate(async (path) => { const m = await import(path); m.projectSettings('mtr'); }, '/app/src/spacesettings.js');
        const settings = page.locator('.folder-settings-page');
        await settings.getByRole('button', { name: 'Атрибуты' }).click();
        await expect(settings.getByLabel('Заказчик')).toHaveValue('Россети');
        await settings.getByRole('button', { name: 'Типы и правила' }).click();
        await expect(settings.locator('.wi-type-card')).toHaveCount(9);
        await settings.getByLabel('Тип Релиз').uncheck();
        await settings.getByRole('button', { name: 'Сохранить', exact: true }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'mtr').types).not.toContain('release');
        await settings.getByRole('button', { name: 'Версии и категории' }).click();
        await expect(settings.getByRole('heading', { name: 'Версии и вехи' })).toBeVisible();
        if (SHOTS) await page.screenshot({ path: join(SHOTS, '5-settings.png') });
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
