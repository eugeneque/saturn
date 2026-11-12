import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

declare const saturn: any, SaturnComments: any;
const initial = { version: '2.31.7', custom: 'preserve', blocks: [
  { id: 'text', type: 'paragraph', data: { text: 'Текст <b>для обсуждения</b>' } },
  { id: 'columns', type: 'columns', data: { columns: [
    { width: 50, blocks: [{ id: 'nested', type: 'paragraph', data: { text: 'Внутри колонки' } }] },
    { width: 50, blocks: [{ id: 'table', type: 'table', data: { withHeadings: false, content: [['В ячейке', 'Другой текст']], merges: [], numberedColumns: [] } }] },
  ] } },
  { id: 'toggle', type: 'toggle', data: { text: 'Детали', open: true, blocks: [{ id: 'inside', type: 'paragraph', data: { text: 'Внутри списка' } }] } },
  { id: 'untouched', type: 'paragraph', data: { text: '<i>Не менять</i>' } },
] };

for (const platform of ['saturnweb/editor', 'saturnmacos/Resources/editor']) {
  test(`comments work without editing: ${platform}`, { timeout: 60_000 }, async () => {
    const browser = await (process.env.TEST_BROWSER === 'webkit' ? webkit : chromium).launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
      await page.goto('file://' + resolve('..', platform, 'index.html'));
      await page.evaluate(async data => {
        (window as any).changes = [];
        (window as any).webkit = { messageHandlers: { saturn: { postMessage(msg: any) {
          if (msg.type === 'change') (window as any).changes.push(JSON.parse(msg.data));
          if (msg.editSeq) saturn.ackLocal(msg.editSeq);
        } } } };
        await saturn.load({ id: 'test', title: 'Обсуждение', editing: false, user: { id: 'me', name: 'Автор' }, data: JSON.stringify(data) });
      }, initial);
      const select = async (selector: string) => {
        await page.locator(selector).first().scrollIntoViewIfNeeded();
        await page.locator(selector).first().evaluate(el => {
          const range = document.createRange(); range.selectNodeContents(el);
          const sel = document.getSelection()!; sel.removeAllRanges(); sel.addRange(range);
        });
      };
      const snapshot = () => page.evaluate(async () => { await saturn.flushLocal(); return (window as any).changes.at(-1); });
      const comment = async (selector: string, text: string, shortcut = false) => {
        await select(selector);
        await expect(page.locator('.scm-selection')).toBeVisible();
        if (shortcut) await page.keyboard.press('Control+Alt+m');
        else await page.locator('.scm-selection').click();
        await page.locator('.sp-pop:not(.closing) .scm-new textarea').fill(text);
        await page.locator('.sp-pop:not(.closing) .scm-new [type=submit]').click();
        await expect(page.locator('.sp-pop:not(.closing) .scm-text').first()).toHaveText(text);
        await page.locator('.sp-pop:not(.closing) .scm-x').click();
      };
      await expect(page.locator('#toolbar')).toBeHidden();
      await expect(page.locator('#editor [contenteditable=true]')).toHaveCount(0);
      // Выделение через разные текстовые поля не должно извлекать разметку блоков.
      assert.equal(await page.evaluate(() => {
        const range = document.createRange();
        range.setStart(document.querySelector('[data-id=text] .ce-paragraph')!, 0);
        range.setEnd(document.querySelector('[data-id=untouched] .ce-paragraph')!, 1);
        return SaturnComments.canComment(range);
      }), false);
      await comment('[data-id=text] .ce-paragraph', 'Первый комментарий');
      let data = await snapshot();
      assert.equal(data.comments.length, 1);
      assert.match(data.blocks[0].data.text, /<ins class="saturn-comment" data-comment=".+">Текст <b>для обсуждения<\/b><\/ins>/);
      assert.equal(data.custom, 'preserve');
      assert.deepEqual(data.blocks[3], initial.blocks[3]);
      // Ответы, удаление ответа и решение обсуждения тоже доступны в просмотре.
      await page.locator('[data-id=text] ins').click();
      await page.locator('.sp-pop:not(.closing) .scm-reply textarea').fill('Ответ');
      await page.locator('.sp-pop:not(.closing) .scm-reply [type=submit]').click();
      data = await snapshot(); assert.equal(data.comments[0].replies[0].text, 'Ответ');
      await page.locator('.sp-pop:not(.closing) .scm-sub [data-act=delete]').click();
      data = await snapshot(); assert.equal(data.comments[0].replies.length, 0);
      await page.locator('.sp-pop:not(.closing) [data-act=resolve]').click();
      data = await snapshot(); assert.ok(data.comments[0].resolved);
      assert.equal(data.blocks[0].data.text, initial.blocks[0].data.text);
      await comment('[data-id=nested] .ce-paragraph', 'Колонка', true);
      await comment('.tc-cell', 'Ячейка');
      await comment('[data-id=inside] .ce-paragraph', 'Вложенный список');
      data = await snapshot();
      assert.match(data.blocks[1].data.columns[0].blocks[0].data.text, /saturn-comment/);
      assert.match(data.blocks[1].data.columns[1].blocks[0].data.content[0][0], /saturn-comment/);
      assert.match(data.blocks[2].data.blocks[0].data.text, /saturn-comment/);
      // Переход в правку сразу после комментария не теряет метки и обсуждения.
      await comment('.tg-title', 'Заголовок списка');
      await page.evaluate(() => saturn.setEditing(true));
      await expect(page.locator('#editor ins')).toHaveCount(4);
      assert.equal(await page.evaluate(() => SaturnComments.list().length), 5);
      await expect(page.locator('#toolbar')).toBeVisible();
      await page.evaluate(() => saturn.setEditing(false));
      await expect(page.locator('#editor [contenteditable=true]')).toHaveCount(0);
      data = await snapshot();
      await page.evaluate(async data => saturn.load({ id: 'test', title: 'Повторное открытие', editing: false, user: { id: 'me' }, data: JSON.stringify(data) }), data);
      await expect(page.locator('#editor ins')).toHaveCount(4);
      // Удаление всего обсуждения убирает и метку, и запись, включая последний комментарий.
      await page.evaluate(async () => saturn.load({ id: 'delete', title: 'Удаление', editing: false, user: { id: 'me' }, data: JSON.stringify({ blocks: [{ id: 'delete', type: 'paragraph', data: { text: '<ins class="saturn-comment" data-comment="c1">Текст</ins>' } }], comments: [{ id: 'c1', author: { id: 'me' }, text: 'Удалить', at: Date.now() }] }) }));
      page.on('dialog', d => d.accept());
      await page.locator('#editor ins').click(); await page.locator('.sp-pop:not(.closing) [data-act=delete]').click();
      data = await snapshot(); assert.equal(data.comments, undefined); assert.equal(data.blocks[0].data.text, 'Текст');
      // Остальные текстовые блоки используют тот же сценарий просмотра.
      await page.evaluate(async () => saturn.load({ id: 'types', title: 'Блоки', editing: false, user: { id: 'me' }, data: JSON.stringify({ blocks: [
        { type: 'header', data: { text: 'Заголовок', level: 2 } },
        { type: 'list', data: { style: 'unordered', items: [{ content: 'Пункт', meta: {}, items: [] }] } },
        { type: 'quote', data: { text: 'Цитата', caption: 'Автор' } },
        { type: 'warning', data: { title: 'Выноска', message: 'Сообщение' } },
        { type: 'table', data: { content: [['1', 'Текст']], numberedColumns: [0] } },
        { type: 'database', data: {} },
      ] }) }));
      for (const selector of ['.ce-header', '.cdx-list__item-content', '.cdx-quote__text', '.cdx-quote__caption', '.cdx-warning__title', '.cdx-warning__message']) {
        await comment(selector, selector);
      }
      data = await snapshot();
      assert.match(data.blocks[0].data.text, /saturn-comment/);
      assert.match(data.blocks[1].data.items[0].content, /saturn-comment/);
      assert.match(data.blocks[2].data.text, /saturn-comment/);
      assert.match(data.blocks[2].data.caption, /saturn-comment/);
      assert.match(data.blocks[3].data.title, /saturn-comment/);
      assert.match(data.blocks[3].data.message, /saturn-comment/);
      for (const selector of ['.tc-cell', '.db-name']) {
        await select(selector); await expect(page.locator('.scm-selection')).toBeHidden();
        assert.equal(await page.evaluate(() => SaturnComments.canComment(document.getSelection()!.getRangeAt(0))), false);
      }
      // Блокировка и публичный просмотр сохраняют свои ограничения.
      for (const doc of [{ user: { id: 'me' }, readOnly: true }, { user: null, readOnly: false }]) {
        await page.evaluate(async doc => saturn.load({ id: 'locked', title: 'Просмотр', editing: false, ...doc, data: JSON.stringify({ blocks: [{ id: 'text', type: 'paragraph', data: { text: 'Защищённый текст' } }] }) }), doc);
        await select('.ce-paragraph'); await expect(page.locator('.scm-selection')).toBeHidden();
        assert.equal(await page.evaluate(() => SaturnComments.canComment(document.getSelection()!.getRangeAt(0))), false);
      }
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
