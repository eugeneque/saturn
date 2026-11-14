import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-plan-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run, one } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const SHOTS = process.env.SHOTS_DIR;

test('планирование: Гант с иерархией, переносом, зависимостями и прогноз закрытия', { timeout: 120_000 }, async () => {
    const server = createApp();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'pm', 'pm@test.local', 'Павел', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'pm', Date.now());
        const token = createSession('app', 'pm', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        const meFull = await api('/v1/me');
        const day = 864e5, noon = (() => { const d = new Date(); d.setHours(12, 0, 0, 0); return d.getTime(); })();
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' } });
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        await api('/v1/w/records', { kind: 'folder', id: 'pln', data: { name: 'Счётчик', type: 'project', code: 'PLN', spaceId: 'team',
            versions: [{ id: 'v1', name: 'ПО 1.0', date: noon + 12 * day, status: 'open' }] } });
        const put = (id: string, data: object) => api('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', projectId: 'pln', ...data } });
        await put('e1', { title: 'Сборник прибора', type: 'epic' });
        await put('s1', { title: 'История учёта', type: 'story', parentId: 'e1' });
        await put('a', { title: 'Прошивка', type: 'task', parentId: 's1', status: 'progress', start: noon - 5 * day, due: noon + 2 * day });
        await put('b', { title: 'Калибровка', type: 'task', parentId: 's1', start: noon + 4 * day, due: noon + 8 * day, relations: [{ type: 'follows', to: 'a' }] });
        await put('c', { title: 'Испытания', type: 'task', start: noon, due: noon + 3 * day, relations: [{ type: 'follows', to: 'a' }] });
        await put('u', { title: 'Документация', type: 'task' });

        // История для прогноза: 24 элемента за 6 недель, 14 закрыты в разные дни.
        for (let i = 0; i < 24; i++) await put('h' + i, { title: 'Работа ' + i, type: 'task', ...(i < 14 ? { status: 'done' } : {}) });
        const raw = (id: string) => JSON.parse(one<{ data: string }>("SELECT data FROM w_records WHERE kind='task' AND id=?", id)!.data);
        for (let i = 0; i < 24; i++) {
            const t = raw('h' + i);
            const created = noon - (42 - i) * day;
            t.created = created;
            t.history = [{ id: 'c' + i, type: 'created', at: created, by: { id: 'pm' } },
                ...(i < 14 ? [{ id: 's' + i, type: 'status', from: 'todo', to: 'done', at: noon - (30 - i * 2) * day, by: { id: 'pm' } }] : [])];
            run("UPDATE w_records SET data=? WHERE kind='task' AND id=?", JSON.stringify(t), 'h' + i);
        }

        const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
        await context.addInitScript(({ token, meFull }) => {
            localStorage.setItem('saturn.token', JSON.stringify(token));
            localStorage.setItem('saturn.me', JSON.stringify(meFull));
        }, { token, meFull });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));

        // Меню проекта ведёт в «Планирование».
        await page.goto(origin + '/app/#/tasks/pln');
        await page.locator('.sidebar').getByRole('button', { name: 'Планирование' }).click();
        await expect(page).toHaveURL(/#\/planning\/pln/);
        await expect(page.locator('.plan-gantt')).toBeVisible();

        // Иерархия: сводные полосы сборника и истории, листья — обычные полосы, элемент без дат — пустая строка.
        await expect(page.locator('.plan-sum')).toHaveCount(2);
        await expect(page.locator('.plan-bar')).toHaveCount(3);
        await expect(page.locator('.plan-track.empty')).toHaveCount(25); // 24 работы без дат + «Документация»
        await expect(page.locator('.plan-ver')).toHaveCount(1);
        // Зависимости: две стрелки; «Испытания» начинаются раньше конца «Прошивки» — конфликт.
        await expect(page.locator('.plan-arrows .plan-arrow')).toHaveCount(2);
        await expect(page.locator('.plan-arrows g.bad')).toHaveCount(1);
        await expect(page.locator('.plan-row[data-task="c"] .plan-bar.conflict')).toHaveCount(1);
        await expect(page.locator('.plan-stats')).toContainText('1 конфликт');
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'plan-1-gantt.png') });

        // Свернуть сборник — потомки скрываются.
        const rowsBefore = await page.locator('.plan-row').count();
        await page.locator('.plan-row[data-task="e1"] .plan-fold').click();
        await expect(page.locator('.plan-row')).toHaveCount(rowsBefore - 3);
        await page.locator('.plan-row[data-task="e1"] .plan-fold').click();
        await expect(page.locator('.plan-row')).toHaveCount(rowsBefore);

        // Масштаб «Дни»: перенос «Прошивки» на 2 дня вправо сдвигает её последователей.
        await page.getByRole('button', { name: 'Дни', exact: true }).click();
        const bar = page.locator('.plan-row[data-task="a"] .plan-bar');
        const box = (await bar.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 });
        await page.mouse.move(box.x + box.width / 2 + 72, box.y + box.height / 2, { steps: 4 });
        await page.mouse.up();
        await expect.poll(() => raw('a').due).toBe(noon + 4 * day);
        assert.equal(raw('a').start, noon - 3 * day);
        // «Калибровка» начиналась на 4-й день — теперь после конца «Прошивки» (4-й день) → 5-й, длительность прежняя.
        await expect.poll(() => raw('b').start).toBe(noon + 5 * day);
        assert.equal(raw('b').due, noon + 9 * day);
        await expect.poll(() => raw('c').start).toBe(noon + 5 * day);
        await expect(page.locator('.plan-arrows g.bad')).toHaveCount(0);

        // Растягивание правого края — меняется только срок.
        const bBar = (await page.locator('.plan-row[data-task="b"] .plan-bar').boundingBox())!;
        await page.mouse.move(bBar.x + bBar.width - 2, bBar.y + bBar.height / 2);
        await page.mouse.down();
        await page.mouse.move(bBar.x + bBar.width + 70, bBar.y + bBar.height / 2, { steps: 5 });
        await page.mouse.up();
        await expect.poll(() => raw('b').due).toBe(noon + 11 * day);
        assert.equal(raw('b').start, noon + 5 * day);

        // Строка без дат: протягивание создаёт полосу.
        const track = (await page.locator('.plan-row[data-task="u"] .plan-track').boundingBox())!;
        const todayX = (await page.locator('.plan-today').boundingBox())!.x;
        await page.mouse.move(todayX + 4, track.y + 18);
        await page.mouse.down();
        await page.mouse.move(todayX + 80, track.y + 18, { steps: 5 });
        await page.mouse.up();
        await expect.poll(() => raw('u').start).toBe(noon);
        assert.equal(raw('u').due, noon + 2 * day);

        // Новая зависимость: от точки на краю «Калибровки» к строке «Документации».
        const link = page.locator('.plan-row[data-task="b"] .plan-link');
        await page.locator('.plan-row[data-task="b"] .plan-bar').hover();
        const lb = (await link.boundingBox())!;
        const ub = (await page.locator('.plan-row[data-task="u"] .plan-left').boundingBox())!;
        await page.mouse.move(lb.x + 5, lb.y + 5);
        await page.mouse.down();
        await page.mouse.move(ub.x + 100, ub.y + 18, { steps: 6 });
        await page.mouse.up();
        await expect.poll(() => (raw('u').relations || []).some((r: any) => r.type === 'follows' && r.to === 'b')).toBe(true);
        // Автосдвиг: «Документация» встала после «Калибровки».
        await expect.poll(() => raw('u').start).toBe(noon + 12 * day);
        await expect(page.locator('.plan-arrows .plan-arrow')).toHaveCount(3);

        // Щелчок по полосе открывает карточку задачи.
        await page.locator('.plan-row[data-task="c"] .plan-name').click();
        const drawer = page.getByRole('dialog', { name: 'Детали задачи' });
        await expect(drawer.getByLabel('Название задачи')).toHaveValue('Испытания');
        await drawer.getByRole('button', { name: 'Закрыть' }).click();
        await expect(drawer).toHaveCount(0);
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'plan-2-gantt-edited.png') });

        // Прогноз: линии по истории, маркеры, вероятность успеть к цели.
        await page.getByRole('button', { name: 'Прогноз' }).click();
        await expect(page).toHaveURL(/#\/planning\/pln\/forecast/);
        await expect(page.locator('.plan-fc-chart')).toBeVisible();
        await expect(page.locator('.fc-closed').first()).toBeVisible();
        await expect(page.locator('.fc-mean')).toHaveCount(1);
        expect(await page.locator('.fc-fan').count()).toBeGreaterThan(5);
        expect(await page.locator('.fc-mark').count()).toBeGreaterThanOrEqual(3);
        const kpis = page.locator('.fc-kpis');
        await expect(kpis).toContainText('14Закрыто');
        await expect(kpis).toContainText('29Всего'); // 24 работы, история и 4 задачи; сборник не считается
        await expect(page.locator('.fc-verdict .fc-badge')).toHaveText(/Успеваем|Есть риск|Не успеваем/);
        await expect(page.locator('.fc-verdict')).toContainText('Вероятность закрыть все');
        const chart = (await page.locator('.plan-fc-chart').boundingBox())!;
        await page.mouse.move(chart.x + chart.width * 0.8, chart.y + chart.height / 2);
        await expect(page.locator('.fc-tip')).toContainText('прогноз');
        await page.getByRole('button', { name: '%', exact: true }).click();
        await expect(page.locator('.fc-ytick').last()).toHaveText('100%');
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'plan-3-forecast.png'), fullPage: true });

        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
