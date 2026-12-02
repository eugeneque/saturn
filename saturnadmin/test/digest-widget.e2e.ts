import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

declare const SaturnUI: any;
const initial = { blocks: [
  { id: 'grid', type: 'polygon', data: { rows: 3, widgets: [{ id: 'note', kind: 'note', x: 0, y: 0, w: 4, h: 2, text: 'Заметка' }] } },
] };

for (const platform of ['saturnweb/editor', 'saturnmacos/Resources/editor']) {
  test(`дайджест Polygon: размер, слайды и сохранение: ${platform}`, { timeout: 90_000 }, async () => {
    const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
    try {
      const page = await browser.newPage({ reducedMotion: 'reduce' });
      const errors: string[] = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto('file://' + resolve('..', platform, 'index.html'));
      await page.evaluate(async data => {
        (window as any).SaturnNativeDigest = true;
        (window as any).digestRequests = [];
        (window as any).webkit = { messageHandlers: { saturn: { postMessage: (msg: any) => {
          if (msg.editSeq) (window as any).saturn.ackLocal(msg.editSeq);
          if (msg.type === 'digest') {
            (window as any).digestRequests.push(msg);
            setTimeout(() => (window as any).saturn.reply(msg.requestId, {
              mail: { kind: 'mail', status: 'ok', title: 'Почта сегодня', meta: '3 письма', metric: '3', unread: 2, summary: 'Главное за день', points: ['Ответить по договору'], items: [{ from: 'Иван', subject: 'Договор', snippet: 'Посмотрите новую версию', time: '12:30', seen: false }] },
              weather: { kind: 'weather', status: 'ok', title: 'Погода', meta: 'Москва', metric: '+7°', summary: 'Облачно и без осадков', points: ['Ветер слабый'] },
            }), 0);
          }
        } } } };
        await (window as any).saturn.load({ id: 'test', title: 'Тест', editing: true, user: { id: 'me', name: 'Евгений' }, data: JSON.stringify(data),
          tasks: [{ key: 'T-1', title: 'Моя', status: 'todo', assigneeId: 'me', open: true }, { key: 'T-2', title: 'Чужая', status: 'todo', assigneeId: 'other', open: true },
            { key: 'T-3', title: 'Закрытая', status: 'done', assigneeId: 'me', open: false }] });
      }, initial);
      await page.clock.install();

      await page.locator('.wp-toggle').evaluate((el: HTMLElement) => el.click());
      const grow = await page.locator('.wp-grow').boundingBox();
      assert.ok(grow);
      await page.mouse.move(grow.x + grow.width / 2, grow.y + 5);
      await page.mouse.down();
      await page.mouse.move(grow.x + grow.width / 2, grow.y + 80, { steps: 3 });
      await page.mouse.up();
      await page.locator('.wp-cell[data-x="0"][data-y="2"]').evaluate((el: HTMLElement) => el.click());
      await page.locator('.sp-menu .sp-item', { hasText: 'Дайджест' }).evaluate((el: HTMLElement) => el.click());
      const widget = page.locator('.wg-k-digest');
      await expect(widget).toHaveCount(1);
      await expect(widget).toHaveCSS('grid-column', '1 / span 12');
      await expect(widget).toHaveCSS('grid-row', '3 / span 5');
      await expect(page.locator('.dg-overview')).toContainText('Евгений.');
      // «У вас N задач» — только открытые задачи, назначенные на текущего пользователя.
      await expect(page.locator('.dg-overview')).toContainText('1 задача');
      await expect(page.locator('.dg-overview')).toContainText('2 новых письма');

      await widget.hover();
      const resize = await page.locator('.wg-k-digest .wg-resize').boundingBox();
      assert.ok(resize);
      await page.mouse.move(resize.x + 12, resize.y + 12);
      await page.mouse.down();
      await page.mouse.move(resize.x - 500, resize.y - 100, { steps: 4 });
      await page.mouse.up();
      await expect(widget).toHaveCSS('grid-column', '1 / span 7');
      await expect(widget).toHaveCSS('grid-row', '3 / span 4');
      await page.locator('.wp-toggle').evaluate((el: HTMLElement) => el.click());

      await page.locator('.dg-dot[data-page="1"]').click();
      await expect(page.locator('.dg-summary')).toHaveText('Главное за день');
      await expect(page.locator('.dg-letter')).toContainText('Договор');
      await expect(page.locator('.dg-mail-main h3')).toContainText('У вас 2');
      await expect(page.locator('.dg-open-mail')).toHaveText('Смотреть');
      await page.locator('.dg-dot[data-page="2"]').click();
      await expect(page.locator('.dg-weather .dg-summary')).toHaveText('Облачно и без осадков');
      await page.locator('.dg-dot[data-page="0"]').click();
      await expect(page.locator('.dg-overview')).toContainText('Евгений');
      await page.locator('.dg').hover();
      await page.clock.runFor(16000);
      await expect(page.locator('.dg-overview')).toHaveCount(1);
      // Готовая сетка: без названий видов и без обводки у виджетов.
      await expect(page.locator('.wg-k-digest .wg-head')).toBeHidden();
      await expect(widget).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
      await page.locator('#title').hover();
      await page.clock.runFor(8100);
      await expect(page.locator('.dg-mail-layout')).toHaveCount(1);
      await expect(page.locator('.dg-slide')).toHaveCSS('animation-name', 'none');

      const saved = await page.evaluate(async () => {
        const doc = await SaturnUI.Editors.owner(document.querySelector('#editor .wg-k-digest')).editor.save();
        return doc.blocks[0].data.widgets.find((w: any) => w.kind === 'digest');
      });
      assert.equal(saved.w, 7);
      assert.equal(saved.h, 4);
      assert.equal(saved.x, 0);
      assert.equal(saved.y, 2);

      await page.evaluate(async data => {
        (window as any).SaturnNativeDigest = false;
        await (window as any).saturn.load({ id: 'test', title: 'Тест', editing: true, user: { name: 'Евгений' }, data: JSON.stringify(data) });
      }, { blocks: [{ id: 'grid', type: 'polygon', data: { rows: 5, widgets: [saved] } }] });
      await expect(page.locator('.dg-overview')).toContainText('Евгений.');
      await page.locator('.dg-dot[data-page="1"]').click();
      await expect(page.locator('.dg-summary')).toHaveText('Главное за день');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
}

for (const platform of ['saturnweb/editor', 'saturnmacos/Resources/editor']) {
  test(`редактирование блокирует клики через Shadow DOM: ${platform}`, { timeout: 30_000 }, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto('file://' + resolve('..', platform, 'index.html'));
      await page.evaluate(async () => {
        (window as any).openedTask = false;
        (window as any).SaturnCustomWidgets = {
          render(body: HTMLElement) {
            const host = document.createElement('div');
            const shadow = host.attachShadow({ mode: 'open' });
            const button = document.createElement('button');
            button.textContent = 'Открыть задачу';
            button.addEventListener('click', () => { (window as any).openedTask = true; });
            shadow.append(button);
            body.replaceChildren(host);
          },
          dispose() {}, edit() {},
        };
        (window as any).webkit = { messageHandlers: { saturn: { postMessage: (msg: any) => { if (msg.editSeq) (window as any).saturn.ackLocal(msg.editSeq); } } } };
        await (window as any).saturn.load({ id: 'custom', title: 'Тест', editing: true, data: JSON.stringify({ blocks: [
          { id: 'grid', type: 'polygon', data: { rows: 3, widgets: [{ id: 'c', kind: 'custom', x: 0, y: 0, w: 6, h: 3, config: { mode: 'builder' } }] } },
        ] }) });
      });
      await page.locator('.wp-toggle').evaluate((el: HTMLElement) => el.click());
      await expect(page.locator('.wp')).toHaveClass(/editing/);
      await page.getByRole('button', { name: 'Открыть задачу' }).click({ force: true });
      assert.equal(await page.evaluate(() => (window as any).openedTask), false);
      await page.locator('.wp-toggle').evaluate((el: HTMLElement) => el.click());
      await page.getByRole('button', { name: 'Открыть задачу' }).click();
      assert.equal(await page.evaluate(() => (window as any).openedTask), true);
    } finally {
      await browser.close();
    }
  });
}
