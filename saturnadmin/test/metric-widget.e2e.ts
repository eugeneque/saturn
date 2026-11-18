import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-metric-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('своя метрика: конструктор и SQL на дашборде, редактор сохраняет виджет', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'metric', 'metric@test.local', 'Метрия', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'metric', Date.now());
        const token = createSession('app', 'metric', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        await api('/v1/w/batch', { ops: [
            { kind: 'space', id: 's1', data: { name: 'Работа', icon: '💼', type: 'team' }, sort: 1 },
            { kind: 'folder', id: 'f1', data: { spaceId: 's1', parentId: null, name: 'Синетрон', type: 'project', code: 'SINT', listViews: [{ id: 'v1', name: 'Ошибки', description: '', isDefault: false, sort: 'new', query: '', filters: { types: ['defect'] } }] }, sort: 1 },
            { kind: 'task', id: 't1', data: { type: 'defect', number: 1, creator: 'metric', title: 'Починить вход', status: 'new', done: false, spaceId: 's1', projectId: 'f1', created: Date.now() }, sort: 1 },
            { kind: 'task', id: 't2', data: { type: 'task', title: 'Написать отчёт', status: 'todo', done: false, spaceId: 's1', projectId: 'f1', created: Date.now() }, sort: 2 },
            { kind: 'task', id: 't3', data: { type: 'task', title: 'Старая', status: 'done', done: true, spaceId: 's1', projectId: 'f1', created: Date.now() }, sort: 3 },
            { kind: 'widget', id: 'wm1', data: { kind: 'metric', span: 1, config: { mode: 'builder', title: 'Ошибки', metric: 'tasks.open', display: 'counter', params: { type: 'defect' } } }, sort: 1 },
            { kind: 'widget', id: 'wm2', data: { kind: 'metric', span: 2, config: { mode: 'sql', title: 'Открытые по типам', sql: 'SELECT type AS label, count(*) AS value FROM tasks WHERE done = 0 GROUP BY type ORDER BY value DESC', display: 'bars' } }, sort: 2 },
        ] });

        const me = await api('/v1/me');
        const context = await browser.newContext();
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/');

        // Конструктор-счётчик с фильтром по типу: только одна ошибка.
        await expect(page.locator('.widget', { hasText: 'Ошибки' }).locator('.metric-num')).toHaveText('1');
        // SQL-режим со столбиками: две группы (defect, task), закрытая не считается.
        await expect(page.locator('.widget', { hasText: 'Открытые по типам' }).locator('.w-bar-row')).toHaveCount(2);

        // Редактор: открываем из режима «Настроить», конструктор считает открытые задачи.
        await page.getByRole('button', { name: 'Настроить', exact: true }).click();
        await page.getByRole('button', { name: 'Своя метрика' }).click();
        await expect(page.locator('.modal')).toBeVisible();
        // Первый шаг — выбор вида виджета миниатюрами; «Таблица» с фильтром показывает задачи столбцами, а не счётчик.
        await expect(page.locator('.modal .fmt-card')).toHaveCount(5);
        await page.locator('.modal .fmt-card', { hasText: 'Таблица' }).click();
        await page.locator('.modal select', { hasText: 'Без фильтра' }).selectOption('v1');
        await expect(page.locator('.modal .w-table th')).toHaveText(['Код задачи', 'Тип задачи', 'Исполнитель', 'Приоритет', 'Автор', 'Создано']);
        await expect(page.locator('.modal .w-table tbody tr')).toHaveCount(1);
        await expect(page.locator('.modal .w-table tbody tr td').first()).toHaveText('SINT-1');
        await expect(page.locator('.modal .w-table tbody tr.go .w-ic-cell svg')).toHaveCount(1); // значок типа задачи
        await expect(page.locator('.modal .w-table tbody tr.go')).toHaveAttribute('role', 'link');
        await page.locator('.modal select', { hasText: '10' }).selectOption('3');
        await page.locator('.modal button.chip', { hasText: 'Автор' }).click();
        await expect(page.locator('.modal .w-table th')).toHaveCount(5);
        await page.getByRole('button', { name: 'Вид виджета' }).click();
        await page.locator('.modal .fmt-card', { hasText: 'Счётчик' }).click();
        await expect(page.locator('.modal .metric-num')).toHaveText('1'); // фильтр «Ошибки» сохранился
        await page.locator('.modal select', { hasText: 'Ошибки' }).selectOption('');
        await expect(page.locator('.modal .metric-num')).toHaveText('2');

        // Таблица участников: шапка с выбранными колонками.
        await page.locator('.modal select').first().selectOption('members.list');
        await expect(page.locator('.modal .w-table th')).toHaveText(['Имя', 'Почта', 'Был(а)']);
        await page.locator('.modal button.chip', { hasText: 'Почта' }).click();
        await expect(page.locator('.modal .w-table th')).toHaveText(['Имя', 'Был(а)']);

        for (const key of ['tasks.createdPerDay', 'pages.editsPerDay']) {
            const sql = await page.evaluate(async (metric) => {
                const path = '/app/src/widgets/metrics.js';
                const { buildSql } = await import(path);
                return buildSql({ metric });
            }, key);
            const series = await api('/v1/w/query', { sql });
            assert.equal(series.rows.length, 14);
            assert.equal(series.rows.reduce((sum: number, r: any) => sum + r.value, 0), key === 'tasks.createdPerDay' ? 3 : 0);
            await page.locator('.modal select').first().selectOption(key);
            await page.locator('.modal .seg', { hasText: 'Таблица' }).locator('button', { hasText: 'Таблица' }).click();
            await expect(page.locator('.modal .w-table th')).toHaveText(['День', 'Значение']);
            await expect(page.locator('.modal .w-table tbody tr').first().locator('td').last()).toHaveText('0');
        }

        // Продвинутый режим: свой запрос, формат «столбики», заголовок, сохранение.
        await page.locator('.modal .seg').first().locator('button', { hasText: 'SQL' }).click();
        await page.locator('.modal input').first().fill('Статусы задач');
        await page.locator('.modal .seg', { hasText: 'Столбики' }).first().locator('button', { hasText: 'Столбики' }).click();
        await page.locator('.modal textarea.code-input').fill('SELECT missing FROM tasks');
        await expect(page.locator('.modal .sql-error').first()).toBeVisible();
        await expect(page.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
        await page.locator('.modal textarea.code-input').fill('SELECT status AS label, count(*) AS value FROM tasks GROUP BY status');
        await expect(page.locator('.modal .muted', { hasText: 'строк' })).toBeVisible();
        await page.getByRole('button', { name: 'Сохранить' }).click();
        await expect(page.locator('.modal')).toHaveCount(0);

        // Новый виджет появился на главной и показывает три статуса.
        await expect(page.locator('.widget', { hasText: 'Статусы задач' }).locator('.w-bar-row')).toHaveCount(3);
        await page.reload();
        await expect(page.locator('.widget', { hasText: 'Статусы задач' }).locator('.w-bar-row')).toHaveCount(3);
        await page.locator('.widget', { hasText: 'Статусы задач' }).click({ button: 'right' });
        await page.getByText('Изменить…', { exact: true }).click();
        await expect(page.locator('.modal input').first()).toHaveValue('Статусы задач');
        await page.locator('.modal input').first().fill('Обновлённая метрика');
        await page.getByRole('button', { name: 'Сохранить' }).click();
        await expect(page.locator('.widget', { hasText: 'Обновлённая метрика' }).locator('.w-bar-row')).toHaveCount(3);
        // Polygon uses the same editor, but saves configuration in the page block.
        await page.evaluate(async () => {
            const iframe = document.createElement('iframe');
            iframe.id = 'polygon-test'; iframe.src = '/app/editor/index.html';
            iframe.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:10;background:white';
            document.body.append(iframe);
            await new Promise(resolve => iframe.onload = resolve);
            const modulePath = '/app/src/widgets/polygon-metrics.js';
            const { installPolygonMetrics } = await import(modulePath);
            const win = iframe.contentWindow as any;
            installPolygonMetrics(win);
            win.poly = new win.SaturnPolygon.Polygon({data:{}, readOnly:false});
            win.document.getElementById('editor').append(win.poly.render());
        });
        const polygon = page.frameLocator('#polygon-test');
        await polygon.locator('.wp-cell').first().click();
        await polygon.getByText('Пользовательская схема', {exact:true}).click();
        await expect(page.locator('.modal')).toBeVisible();
        await page.getByRole('button', {name:'Отмена', exact:true}).click();
        await expect(polygon.locator('.wg-k-custom')).toHaveCount(0);
        await polygon.locator('.wp-cell').first().click();
        await polygon.getByText('Пользовательская схема', {exact:true}).click();
        await page.locator('.modal .fmt-card', { hasText: 'Счётчик' }).click();
        await page.locator('.modal input').first().fill('Метрика страницы');
        await expect(page.locator('.modal .metric-num')).toHaveText('2');
        await page.getByRole('button', {name:'Сохранить', exact:true}).click();
        await expect(polygon.locator('.wg-k-custom .metric-num')).toHaveText('2');
        await polygon.getByTitle('Настройки', {exact:true}).click();
        await polygon.getByText('Настроить виджет…', {exact:true}).click();
        await expect(page.locator('.modal input').first()).toHaveValue('Метрика страницы');
        await page.locator('.modal select').first().selectOption('tasks.byType');
        await page.getByRole('button', {name:'Сохранить', exact:true}).click();
        await expect(polygon.locator('.w-bar-row')).toHaveCount(2);
        await page.evaluate(() => {
            const win = (document.getElementById('polygon-test') as HTMLIFrameElement).contentWindow as any;
            const data = JSON.parse(JSON.stringify(win.poly.save()));
            win.poly.destroy(); win.document.getElementById('editor').innerHTML = '';
            win.poly = new win.SaturnPolygon.Polygon({data,readOnly:true});
            win.document.getElementById('editor').append(win.poly.render());
        });
        await expect(polygon.locator('.w-bar-row')).toHaveCount(2);
        await expect(polygon.locator('.wg-more')).toHaveCount(0);
        assert.equal(await polygon.locator('.wg-body').evaluate(el => getComputedStyle(el).scrollbarWidth), 'none');
        assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).scrollbarWidth), 'none');
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
