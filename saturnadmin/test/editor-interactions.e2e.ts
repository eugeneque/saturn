// Классическое взаимодействие с текстом в редакторе (обе копии: веб и macOS):
// «+ ⋮⋮» видны и слева, перетаскивание и «Дублировать», Esc-выделение блоков, сочетания клавиш,
// Markdown в строке, Enter в цитате, Backspace в заголовке, ссылка с панели, меню по правому клику.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium, webkit, type Page } from '@playwright/test';

const browserType = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;

async function openEditor(page: Page, file: string, blocks: object[]) {
  // В macOS-копии мост к приложению — WKWebView; здесь подставляем его заглушку (в вебе её заменит web.js).
  await page.addInitScript(() => { (window as any).webkit = { messageHandlers: { saturn: { postMessage() {} } } }; });
  await page.goto('file://' + resolve(file));
  await page.evaluate(async (blocks) => {
    const w = window as any;
    w.__msgs = [];
    w.webkit.messageHandlers.saturn.postMessage = (m: any) => w.__msgs.push(m);
    await w.saturn.load({ id: 'p1', title: 'Тест', data: JSON.stringify({ blocks }), editing: true, user: { id: 'u', name: 'U' } });
  }, blocks);
  await page.waitForTimeout(200);
}

const shape = (page: Page) => page.evaluate(() => [...document.querySelectorAll('#editor > .codex-editor > .codex-editor__redactor > .ce-block')]
  .map(b => (b.querySelector('h1,h2,h3,h4,blockquote,ul,ol,.ce-paragraph')?.tagName || '?') + ':' + (b as HTMLElement).innerText.trim()));
const block = (page: Page, i: number) => page.locator('#editor > .codex-editor > .codex-editor__redactor > .ce-block').nth(i);
const text = (page: Page, i: number) => block(page, i).locator('[contenteditable="true"]').first();

for (const file of ['../saturnweb/editor/index.html', '../saturnmacos/Resources/editor/index.html']) {
  test(`классический UX редактора: ${file}`, { timeout: 120_000 }, async () => {
    const browser = await browserType.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await openEditor(page, file, [
        { type: 'paragraph', data: { text: 'Первый' } },
        { type: 'header', data: { text: 'Заголовок', level: 2 } },
        { type: 'paragraph', data: { text: 'Третий' } },
      ]);

      // «+ ⋮⋮» видны при наведении и стоят слева от текста.
      const b2 = (await block(page, 2).boundingBox())!;
      await page.mouse.move(b2.x + 80, b2.y + 8);
      await page.waitForTimeout(450);
      const bar = await page.evaluate(() => ({
        opacity: getComputedStyle(document.querySelector('#editor .ce-toolbar')!).opacity,
        left: document.querySelector('#editor .ce-toolbar__settings-btn')!.getBoundingClientRect().right <= document.querySelector('#editor .ce-block__content')!.getBoundingClientRect().left + 1,
      }));
      assert.deepEqual(bar, { opacity: '1', left: true });

      // Перетаскивание за «⋮⋮»: третий блок — наверх.
      const grip = (await page.locator('#editor .ce-toolbar__settings-btn').first().boundingBox())!;
      const top = (await block(page, 0).boundingBox())!;
      await page.mouse.move(grip.x + 8, grip.y + 8); await page.mouse.down();
      await page.mouse.move(grip.x + 8, top.y + 3, { steps: 8 }); await page.mouse.up();
      await page.waitForTimeout(150);
      assert.deepEqual(await shape(page), ['DIV:Третий', 'DIV:Первый', 'H2:Заголовок']);

      // Клик по «⋮⋮» по-прежнему открывает меню блока, в нём есть «Дублировать».
      const b0 = (await block(page, 0).boundingBox())!;
      await page.mouse.move(b0.x + 80, b0.y + 8); await page.waitForTimeout(450);
      await page.locator('#editor .ce-toolbar__settings-btn').first().click();
      await page.locator('.ce-popover--opened .ce-popover-item', { hasText: 'Дублировать' }).click();
      await page.waitForTimeout(150);
      assert.deepEqual(await shape(page), ['DIV:Третий', 'DIV:Третий', 'DIV:Первый', 'H2:Заголовок']);

      // Esc выделяет блок, Shift+↓ расширяет, Backspace удаляет выделенное.
      await text(page, 0).click(); await page.keyboard.press('Escape');
      await page.keyboard.press('Shift+ArrowDown');
      assert.equal(await page.locator('#editor .sat-picked').count(), 2);
      await page.keyboard.press('Backspace'); await page.waitForTimeout(150);
      assert.deepEqual(await shape(page), ['DIV:Первый', 'H2:Заголовок']);

      // ⌘D / Ctrl+D дублирует блок, ⌘⇧↑ переносит, ⌘⌥1 — в заголовок 1, Backspace в начале заголовка — в текст.
      await text(page, 0).click(); await page.keyboard.press('ControlOrMeta+d'); await page.waitForTimeout(150);
      assert.deepEqual(await shape(page), ['DIV:Первый', 'DIV:Первый', 'H2:Заголовок']);
      await text(page, 2).click(); await page.keyboard.press('ControlOrMeta+Shift+ArrowUp'); await page.waitForTimeout(100);
      assert.deepEqual(await shape(page), ['DIV:Первый', 'H2:Заголовок', 'DIV:Первый']);
      await text(page, 2).click(); await page.keyboard.press('ControlOrMeta+Alt+Digit1'); await page.waitForTimeout(200);
      assert.deepEqual((await shape(page))[2], 'H1:Первый');
      await text(page, 2).click(); await page.keyboard.press('Home'); await page.keyboard.press('Backspace'); await page.waitForTimeout(200);
      assert.deepEqual((await shape(page))[2], 'DIV:Первый');

      // Markdown в строке и автозамены; после **…** текст уже не жирный.
      await text(page, 0).click(); await page.keyboard.press('End');
      await page.keyboard.type(' **жир** и *кур* и `код` и ~~зач~~ -> a -- b', { delay: 10 });
      const html = await text(page, 0).innerHTML();
      for (const part of ['<b>жир</b>', '<i>кур</i>', '<code class="inline-code">код</code>', '<s>зач</s>', '→ a — b']) assert.ok(html.includes(part), html);

      // Enter в цитате — новый абзац под ней; Tab не уводит фокус со страницы.
      await page.keyboard.press('Enter'); await page.keyboard.type('" цитата', { delay: 10 }); await page.waitForTimeout(100);
      await page.keyboard.press('Enter'); await page.keyboard.type('дальше', { delay: 10 }); await page.waitForTimeout(100);
      assert.deepEqual((await shape(page)).slice(1, 3), ['BLOCKQUOTE:цитата', 'DIV:дальше']);
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => !!document.activeElement?.closest('#editor')));

      // Ссылка с панели и ⌘K принимает адрес без https://.
      await text(page, 2).click(); await page.keyboard.press('Home'); await page.keyboard.press('Shift+End');
      await page.keyboard.press('ControlOrMeta+k'); await page.waitForTimeout(100);
      await page.keyboard.type('example.com'); await page.keyboard.press('Enter');
      assert.match(await text(page, 2).innerHTML(), /<a href="https:\/\/example\.com">дальше<\/a>/);

      // Правый клик — окно выбора блоков с поиском; «Заголовок 3» вставляет именно H3 под блоком.
      const q = (await block(page, 1).boundingBox())!;
      await page.mouse.click(q.x + 40, q.y + q.height / 2, { button: 'right' });
      await page.locator('.sl.open.ctx').waitFor();
      assert.ok(await page.locator('.sl.open .sl-item', { hasText: 'Дублировать блок' }).count());
      await page.keyboard.type('заголовок 3'); await page.keyboard.press('Enter'); await page.waitForTimeout(200);
      assert.equal((await shape(page))[2], 'H3:');
      // И обычное «/» тоже даёт нужный уровень заголовка.
      await page.keyboard.type('x'); await page.keyboard.press('Enter');
      await page.keyboard.type('/заголовок 1', { delay: 10 }); await page.keyboard.press('Enter'); await page.waitForTimeout(150);
      assert.equal((await shape(page))[3], 'H1:');

      await page.waitForTimeout(600);
      const saved = await page.evaluate(() => { const m = (window as any).__msgs.filter((x: any) => x.type === 'change').pop(); return m ? JSON.parse(m.data).blocks : []; });
      assert.ok(!JSON.stringify(saved).includes('sat-'), 'служебные классы не попадают в сохранение');
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  });
}
