import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;
const table = (rows: number, cols: number, stretched = false) => ({ blocks: [{ id: 'table', type: 'table', data: {
    withHeadings: true, stretched,
    content: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => `${r}:${c}`)),
} }] });

for (const platform of ['saturnweb/editor', 'saturnmacos/Resources/editor']) {
    test(`table layout survives reload and adapts to viewport: ${platform}`, async () => {
        const browser = await engine.launch();
        try {
            const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
            const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
            await page.goto('file://' + resolve('..', platform, 'index.html'));
            await page.evaluate(() => {
                (window as any).webkit = { messageHandlers: { saturn: { postMessage: (msg: any) => {
                    if (msg.editSeq) (window as any).saturn.ackLocal(msg.editSeq);
                } } } };
            });
            const load = (data: object, readOnly = false) => page.evaluate(async ({ data, readOnly }) => {
                await (window as any).saturn.load({ title: 'Таблица', data: JSON.stringify(data), readOnly });
            }, { data, readOnly });
            await load(table(3, 3));
            assert.equal((await page.locator('.page').boundingBox())!.width, 760);
            await expect(page.locator('#importXlsx')).toHaveCount(0);
            await expect(page.getByRole('button', { name: 'Шапка', exact: true })).toHaveCount(0);
            await expect(page.getByRole('button', { name: 'Таблица', exact: true })).toHaveCount(0);
            await expect(page.locator('.sat-table-actions button')).toHaveCount(1);
            await page.getByRole('button', { name: 'Параметры таблицы' }).click();
            await expect(page.getByRole('menuitemcheckbox', { name: 'Строка заголовков', exact: true })).toBeChecked();
            await expect(page.getByRole('menuitemcheckbox', { name: 'Закреплять заголовки', exact: true })).toBeChecked();
            await page.getByText('Расширенный', { exact: true }).click();
            const saved = await page.evaluate(async () => (window as any).SaturnUI.Editors.owner(document.querySelector('.tc-cell')).editor.save());
            assert.equal(saved.blocks[0].data.stretched, true);
            await load(saved, true);
            await expect(page.locator('.sat-table-expanded')).toHaveCount(1);
            assert.equal((await page.locator('.page').boundingBox())!.width, 1440);
            await page.evaluate(() => (window as any).saturn.importXlsx());
            await expect(page.locator('.sat-xlsx')).toHaveCount(0);
            // Проверяем и редактор: раньше тесты пропускали отрыв шапки в этом режиме.
            const large = table(60, 12);
            large.blocks[0].data.content[0][3] = 'Сертификат<br>969 (№, дата)';
            large.blocks[0].data.content[1][2] = 'Продукт<br>с длинным описанием<br>в нескольких строках<br>и разной высотой ячеек';
            for (const readOnly of [false, true]) {
                await load(large, readOnly);
                await expect(page.locator('.sat-table-wide')).toHaveCount(1);
                for (const width of [1440, 390]) {
                    await page.setViewportSize({ width, height: 900 });
                    await page.evaluate(() => scrollTo(0, 0));
                    const viewport = page.locator('.sat-table-viewport');
                    const geometry = await viewport.evaluate(el => {
                        const cell = el.querySelector('.tc-cell')!;
                        const rows = [...el.querySelectorAll('.tc-row')];
                        const gaps = rows.slice(1).map((row, i) => {
                            const previous = [...rows[i].children].map(c => c.getBoundingClientRect());
                            const current = [...row.children].map(c => c.getBoundingClientRect());
                            return Math.min(...current.map(r => r.top)) - Math.max(...previous.map(r => r.bottom));
                        });
                        return { width: cell.getBoundingClientRect().width, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
                            scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, gaps,
                            pageWidth: document.documentElement.scrollWidth, viewport: innerWidth };
                    });
                    assert.ok(geometry.width >= 139, JSON.stringify(geometry));
                    assert.ok(geometry.scrollWidth > geometry.clientWidth);
                    assert.ok(geometry.clientHeight > 900, 'Все строки должны занимать естественную высоту страницы');
                    assert.ok(geometry.scrollHeight <= geometry.clientHeight + 1, 'Не должно быть внутренней вертикальной прокрутки');
                    assert.ok(geometry.gaps.every(gap => Math.abs(gap) < 1), JSON.stringify(geometry.gaps));
                    assert.ok(geometry.pageWidth <= geometry.viewport, JSON.stringify(geometry));
                    await viewport.evaluate(el => { el.scrollTop = 350; el.scrollLeft = el.scrollWidth; });
                    assert.equal(await viewport.evaluate(el => el.scrollTop), 0);
                    // Колесо прокручивает документ, заголовки остаются сверху и совпадают с колонками.
                    const bounds = (await viewport.boundingBox())!;
                    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 100);
                    await page.mouse.wheel(0, 600);
                    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
                    assert.equal(await viewport.evaluate(el => el.scrollTop), 0);
                    await expect.poll(async () => (await page.locator('.tc-row').first().locator('.tc-cell').last().boundingBox())!.y).toBeCloseTo(0, 0);
                    const header = (await page.locator('.tc-row').first().locator('.tc-cell').last().boundingBox())!;
                    const firstRow = (await page.locator('.tc-row').nth(1).locator('.tc-cell').last().boundingBox())!;
                    assert.ok(Math.abs(header.y) < 1, 'Заголовки закреплены у верхнего края');
                    assert.ok(Math.abs(firstRow.x - header.x) < 1 && Math.abs(firstRow.width - header.width) < 1, 'Колонки должны совпадать после горизонтальной прокрутки');
                    assert.ok(firstRow.y < 0, 'Строки данных прокручиваются под заголовками');
                    await page.screenshot({ animations: 'disabled', path: `/tmp/saturn-table-pinned-${platform.split('/')[0]}-${readOnly}-${width}.png` });
                    await page.locator('.tc-cell').last().scrollIntoViewIfNeeded();
                    const last = (await page.locator('.tc-cell').last().boundingBox())!;
                    assert.ok(last.x >= 0 && last.x + last.width <= width + 1);
                    assert.ok(last.y >= 0 && last.y + last.height <= 901);
                    await page.evaluate(() => scrollTo(0, 0));
                    await page.screenshot({ animations: 'disabled', path: `/tmp/saturn-table-full-height-${platform.split('/')[0]}-${readOnly}-${width}.png` });
                }
            }
            await page.setViewportSize({ width: 1440, height: 900 });
            // Закреплённые объединённые заголовки редактируются как обычные ячейки.
            const merged = table(30, 3);
            Object.assign(merged.blocks[0].data, { merges: [{ row: 0, col: 0, rows: 1, cols: 2 }] });
            await load(merged);
            await page.evaluate(() => scrollTo(0, 600));
            await expect(page.locator('.sat-headings-pinned')).toHaveCount(1);
            const heading = page.locator('.tc-cell').first();
            await heading.fill('Обновлённый заголовок');
            const edited = await page.evaluate(async () => (window as any).SaturnUI.Editors.owner(document.querySelector('.tc-cell')).editor.save());
            assert.equal(edited.blocks[0].data.content[0][0], 'Обновлённый заголовок');
            assert.equal(edited.blocks[0].data.merges[0].cols, 2);
            // На печати перенос отключается; после последней строки заголовки уходят вместе с таблицей.
            await page.emulateMedia({ media: 'print' });
            assert.equal(await heading.evaluate(el => getComputedStyle(el).transform), 'none');
            await page.emulateMedia({ media: 'screen' });
            await page.evaluate(() => {
                const body = document.querySelector('.page') as HTMLElement;
                body.style.paddingBottom = '1200px';
                const bottom = document.querySelector('.tc-table')!.getBoundingClientRect().bottom + scrollY;
                scrollTo(0, bottom + 50);
            });
            await expect.poll(async () => {
                const rect = (await heading.boundingBox())!;
                return rect.y + rect.height;
            }).toBeLessThan(0);
            await page.evaluate(() => { (document.querySelector('.page') as HTMLElement).style.paddingBottom = ''; });
            await load(table(60, 3));
            await page.evaluate(() => scrollTo(0, 0));
            await page.getByRole('button', { name: 'Параметры таблицы' }).click();
            // Настройки доступны с клавиатуры: второй пункт переключается пробелом.
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('Space');
            const unpinned = await page.evaluate(async () => (window as any).SaturnUI.Editors.owner(document.querySelector('.tc-cell')).editor.save());
            assert.equal(unpinned.blocks[0].data.stickyHeadings, false);
            await load(unpinned, true);
            await page.evaluate(() => scrollTo(0, 600));
            await expect(page.locator('.sat-headings-pinned')).toHaveCount(0);
            assert.ok((await page.locator('.tc-cell').first().boundingBox())!.y < 0);
            await page.evaluate(() => scrollTo(0, 0));
            await load(table(3, 3), true);
            assert.equal((await page.locator('.page').boundingBox())!.width, 760);
            assert.deepEqual(errors, []);
        } finally { await browser.close(); }
    });
}

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-table-layout-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('anonymous public page preserves author layout and adapts large tables', async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await engine.launch();
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'layout', 'layout@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'layout', Date.now());
        const token = createSession('app', 'layout', '', 'web');
        const api = async (path: string, body: object) => {
            const response = await fetch(origin + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
            const result = await response.json(); assert.ok(response.ok, JSON.stringify(result)); return result;
        };
        await api('/v1/w/records', { kind: 'space', id: 'personal', data: { name: 'Личное' } });
        await api('/v1/w/pages/note', { spaceId: 'personal', title: 'Публичная таблица', content: JSON.stringify(table(3, 3, true)) });
        const { token: link } = await api('/v1/w/pages/note/public', {});
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/public.html#' + link);
        const frame = page.frameLocator('#page');
        await expect(frame.locator('.sat-table-expanded')).toHaveCount(1);
        await expect(frame.locator('body')).toHaveClass(/read-only/);
        assert.equal((await frame.locator('.page').boundingBox())!.width, 1440);
        // Настройки страницы и блока работают независимо.
        await api('/v1/w/records', { kind: 'setting', id: 'page.note.wide', data: { value: '1' } });
        await api('/v1/w/records', { kind: 'setting', id: 'page.note.smallText', data: { value: '1' } });
        await api('/v1/w/pages/note', { content: JSON.stringify(table(3, 3)) });
        await page.reload();
        await expect(frame.locator('body')).toHaveClass(/page-wide/);
        await expect(frame.locator('body')).toHaveClass(/page-small-text/);
        assert.equal((await frame.locator('.page').boundingBox())!.width, 1440);
        await api('/v1/w/records', { kind: 'setting', id: 'page.note.wide', data: { value: '0' } });
        await api('/v1/w/pages/note', { content: JSON.stringify(table(60, 12)) });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.reload();
        await expect(frame.locator('.sat-table-wide')).toHaveCount(1);
        assert.ok(await frame.locator('.sat-table-viewport').evaluate(el => el.scrollWidth > el.clientWidth && el.scrollHeight <= el.clientHeight + 1 && el.clientHeight > innerHeight));
        assert.ok(await frame.locator('body').evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
