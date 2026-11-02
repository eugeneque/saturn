import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

declare const SaturnUI: any, SaturnTools: any, SaturnXlsx: any, ExcelJS: any, SaturnLinks: any;
const initial = { blocks: [
  { id: 'before', type: 'paragraph', data: { text: 'Сохранить этот абзац' } },
  { id: 'table1', type: 'table', data: { withHeadings: true, content: [['Название', 'Цена'], ['Товар', '100'], ['Итог', '200']], merges: [], numberedColumns: [] } },
  { id: 'after', type: 'paragraph', data: { text: 'Последний абзац' } },
] };
for (const platform of ['saturnweb/editor', 'saturnmacos/Resources/editor']) {
  test(`table protection, history and XLSX: ${platform}`, { timeout: 90_000 }, async () => {
    const browser = await (process.env.TEST_BROWSER === 'webkit' ? webkit : chromium).launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = []; page.on('pageerror', err => errors.push(err.message));
      await page.goto('file://' + resolve('..', platform, 'index.html'));
      await page.evaluate(async data => {
        (window as any).webkit = { messageHandlers: { saturn: { postMessage: (msg: any) => { if (msg.editSeq) (window as any).saturn.ackLocal(msg.editSeq); } } } };
        (window as any).SaturnNativeXlsx = false;
        await (window as any).saturn.load({ id: 'test', title: 'Тест', data: JSON.stringify(data) });
      }, initial);
      const save = () => page.evaluate(async () => (await SaturnUI.Editors.owner(document.querySelector('#editor .tc-cell') || document.querySelector('#editor .ce-block')).editor.save()).blocks);
      const key = async (keys: string) => { await page.keyboard.press(keys); await page.evaluate(() => SaturnUI.Bridge.history.queue); };
      const select = async (selector: string) => page.locator(selector).first().evaluate(el => {
        (el as HTMLElement).focus(); const range = document.createRange(); range.selectNodeContents(el);
        const sel = document.getSelection()!; sel.removeAllRanges(); sel.addRange(range);
      });
      await select('.tc-row:nth-child(2) .tc-cell');
      await expect(page.locator('.fbar.visible')).toBeVisible();
      await expect(page.locator('.fbar [data-pop=block]')).toBeHidden();
      await expect(page.locator('.fbar-codehint')).toBeHidden();
      await page.locator('.fbar [data-cmd=bold]').click();
      assert.match((await save())[1].data.content[1][0], /<b>Товар<\/b>/);
      await page.evaluate(async () => {
        const bar = new SaturnTools.FormatBar(() => SaturnUI.Editors.owner(document.querySelector('.tc-cell')).editor, () => {});
        bar.range = document.getSelection()!.getRangeAt(0).cloneRange();
        for (const key of ['h1', 'ul', 'quote', 'callout', 'code', 'cols2']) await bar.convert(key);
        bar.toCodeBlock('javascript'); bar.el.remove();
      });
      assert.equal((await save())[1].type, 'table');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Шапка', exact: true }).click();
      assert.equal((await save())[1].data.withHeadings, false);
      await key('Control+z');
      await expect(page.getByRole('button', { name: 'Шапка', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await key('Control+Shift+z');
      await expect(page.getByRole('button', { name: 'Шапка', exact: true })).toHaveAttribute('aria-pressed', 'false');
      // Быстрая отмена и повтор ставятся в очередь даже во время перерисовки.
      await page.keyboard.press('Control+z'); await page.keyboard.press('Control+Shift+z');
      await page.evaluate(() => SaturnUI.Bridge.history.queue);
      await expect(page.getByRole('button', { name: 'Шапка', exact: true })).toHaveAttribute('aria-pressed', 'false');
      await page.evaluate(async () => {
        await SaturnUI.Bridge.history.capture();
        SaturnUI.Editors.owner(document.querySelector('.tc-cell')).editor.blocks.delete(1);
      });
      await page.locator('.ce-paragraph').first().click(); await key('Control+z');
      await expect(page.locator('.tc-row')).toHaveCount(3);
      assert.match((await save())[1].data.content[1][0], /<b>Товар<\/b>/);
      await page.evaluate(() => {
        const cells = document.querySelectorAll('.tc-cell');
        const range = document.createRange(); range.setStart(cells[0], 0); range.setEnd(cells[1], cells[1].childNodes.length);
        const bar = new SaturnTools.FormatBar(() => SaturnUI.Editors.owner(cells[0]).editor, () => {});
        bar.range = range; bar.wrap('code', 'inline-code'); bar.el.remove();
      });
      await expect(page.locator('.tc-cell')).toHaveCount(6);
      await select('.ce-paragraph');
      await page.locator('.fbar.visible [data-pop=block]').click();
      await page.locator('.fbar.visible [data-type=h1]').click();
      await expect(page.locator('#editor h1')).toHaveText('Сохранить этот абзац');
      await page.locator('#editor h1').click(); await key('Meta+z');
      await expect(page.locator('.ce-paragraph').first()).toHaveText('Сохранить этот абзац');
      // Превью единственной ссылки не заменяет таблицу целиком.
      await page.evaluate(async () => {
        const cell = document.querySelectorAll('.tc-cell')[2] as HTMLElement;
        cell.innerHTML = '<a href="https://example.com/">Ссылка</a>';
        await SaturnUI.Bridge.history.capture();
        const editor = SaturnUI.Editors.owner(cell).editor;
        SaturnLinks.LinkMenu.prototype.toBookmark.call({ getEditor: () => editor }, cell.firstChild, 'https://example.com/');
      });
      await expect(page.locator('.tc-table')).toHaveCount(1);
      assert.equal((await save())[2].type, 'bookmark');
      await page.locator('.tc-cell').first().click(); await key('Control+z');
      assert.equal((await save()).length, 3);
      await page.addScriptTag({ path: resolve('..', platform, 'vendor/exceljs.min.js') });
      const bytes = await page.evaluate(async () => {
        const book = new ExcelJS.Workbook(); book.addWorksheet('Пустой');
        const s = book.addWorksheet('Заказы');
        s.getCell('A1').value = '<img src=x onerror=alert(1)>';
        s.getCell('A1').font = { bold: true, color: { argb: 'FFFF0000' } };
        s.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } }; s.mergeCells('A1:B1');
        s.getCell('A2').value = { richText: [{ text: 'Привет', font: { bold: true, italic: true, underline: true, strike: true } }, { text: '\nмир', font: { name: 'Consolas' } }] };
        s.getCell('B2').value = 0.25; s.getCell('B2').numFmt = '0.00%';
        s.getCell('A3').value = { text: 'Ссылка', hyperlink: 'https://example.com/?a=1&b=2' };
        s.getCell('B3').value = { formula: '1+2', result: 3 };
        s.getCell('A4').value = new Date('2026-11-02T00:00:00Z'); s.getCell('A4').numFmt = 'dd.mm.yyyy';
        s.getCell('B4').value = { text: 'Опасная ссылка', hyperlink: 'javascript:alert(1)' };
        s.getCell('A5').value = { formula: '2+2' }; s.getCell('B5').value = false;
        return Array.from(new Uint8Array(await book.xlsx.writeBuffer()));
      });
      await page.getByRole('button', { name: 'Импорт XLSX', exact: true }).click();
      await page.locator('.sp-pop:not(.closing) .sat-xlsx input[type=file]').setInputFiles({ name: 'orders.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(bytes as number[]) });
      await expect(page.locator('.sp-pop:not(.closing) .xlsx-insert')).toBeEnabled();
      await page.getByLabel('Лист Excel').selectOption({ label: 'Заказы' }); await page.locator('.sp-pop:not(.closing) .xlsx-insert').click();
      await expect(page.locator('.tc-table')).toHaveCount(2);
      const blocks = await save(), data = blocks[3].data;
      assert.deepEqual(data.merges, [{ row: 0, col: 0, rows: 1, cols: 2 }]);
      assert.match(data.content[0][0], /sc-c-red/); assert.match(data.content[0][0], /sc-bg-yellow/); assert.match(data.content[0][0], /&lt;img/);
      assert.match(data.content[1][0], /<s><u><i><b>Привет/); assert.match(data.content[1][0], /inline-code/);
      assert.equal(data.content[1][1], '25.00%'); assert.match(data.content[2][0], /href="https:\/\/example.com/);
      assert.equal(data.content[2][1], '3'); assert.equal(data.content[3][0], '02.11.2026');
      assert.equal(data.content[3][1], 'Опасная ссылка'); assert.equal(data.content[4][0], '=2+2'); assert.equal(data.content[4][1], 'FALSE');
      await page.locator('.tc-cell').last().click(); await key('Control+z');
      await expect(page.locator('.tc-table')).toHaveCount(1);
      await key('Control+y'); await expect(page.locator('.tc-table')).toHaveCount(2);
      await page.evaluate(async blocks => (window as any).saturn.load({ id: 'other', title: 'Другая', data: JSON.stringify({ blocks }) }), blocks);
      assert.deepEqual((await save())[3].data, data);
      await page.locator('.tc-cell').last().click(); await key('Control+z');
      await expect(page.locator('.tc-table')).toHaveCount(2);
      await page.getByRole('button', { name: 'Импорт XLSX', exact: true }).click();
      await page.locator('.sp-pop:not(.closing) .sat-xlsx input[type=file]').setInputFiles({ name: 'broken.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('not a zip') });
      await expect(page.locator('.sp-pop:not(.closing) .xlsx-status')).toContainText('Не удалось прочитать');
      await expect(page.locator('.sp-pop:not(.closing) .xlsx-insert')).toBeDisabled(); assert.deepEqual(await save(), blocks);
      // Ограничения размера и пустой лист не приводят к частичному импорту.
      const limits = await page.evaluate(() => {
        const book = new ExcelJS.Workbook(); const sheet = book.addWorksheet('Большой');
        const messages = [];
        try { SaturnXlsx.tableData(sheet, true, []); } catch (err: any) { messages.push(err.message); }
        sheet.getCell('CW1000').value = 'Край';
        try { SaturnXlsx.tableData(sheet, true, []); } catch (err: any) { messages.push(err.message); }
        return messages;
      });
      assert.match(limits[0], /пуст/); assert.match(limits[1], /слишком большой/);
      // История охватывает таблицы во вложенном редакторе вместе с объединениями и нумерацией.
      const nestedData = { withHeadings: true, content: [['№', 'Шапка', 'Ещё'], ['1', '<b>Текст</b>', ''], ['2', '', 'Конец']], merges: [{ row: 1, col: 1, rows: 2, cols: 1 }], numberedColumns: [0] };
      await page.evaluate(async data => (window as any).saturn.load({ id: 'nested', title: 'Колонки', data: JSON.stringify({ blocks: [{ type: 'columns', data: { columns: [{ width: 50, blocks: [{ type: 'table', data }] }, { width: 50, blocks: [] }] } }] }) }), nestedData);
      await expect(page.locator('.tc-cell')).toHaveCount(9);
      await select('.tc-row:nth-child(2) .tc-cell:nth-child(2)');
      await expect(page.locator('.fbar.visible [data-pop=block]')).toBeHidden();
      await page.getByRole('button', { name: 'Шапка', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Шапка', exact: true })).toHaveAttribute('aria-pressed', 'false');
      await key('Control+z');
      await expect(page.getByRole('button', { name: 'Шапка', exact: true })).toHaveAttribute('aria-pressed', 'true');
      const restored = (await save())[0].data;
      assert.deepEqual(restored.merges, nestedData.merges); assert.deepEqual(restored.numberedColumns, [0]);
      assert.equal(restored.content[2][0], '2'); assert.equal(restored.content[1][1], '<b>Текст</b>');
      await page.evaluate(async data => (window as any).saturn.load({ id: 'toggle', title: 'Раскрывающийся блок', data: JSON.stringify({ blocks: [{ type: 'toggle', data: { text: 'Детали', open: false, blocks: [{ type: 'table', data }] } }] }) }), nestedData);
      assert.equal((await save())[0].data.blocks[0].data.content[1][1], '<b>Текст</b>');
      await page.locator('.tg-arrow').click();
      await expect(page.locator('.tc-cell b')).toHaveText('Текст');
      await page.evaluate(async () => (window as any).saturn.load({ id: 'locked', title: 'Закрыто', readOnly: true, data: JSON.stringify({ blocks: [{ type: 'table', data: { content: [['Нельзя менять']], withHeadings: true } }] }) }));
      await expect(page.getByRole('button', { name: 'Импорт XLSX', exact: true })).toBeHidden();
      await expect(page.locator('.sat-table-actions')).toHaveCount(0);
      assert.equal(await page.evaluate(() => SaturnUI.Bridge.history), null);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
