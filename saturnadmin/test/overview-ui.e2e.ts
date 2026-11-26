import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-overview-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('обзор: настройка сетки, ротация капсулы и стабильное меню', { timeout: 90_000 }, async () => {
  const server = createApp();
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'overview', 'overview@test.local', 'Обзор', Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'overview', Date.now());
    const token = createSession('app', 'overview', '', 'web');
    const api = async (path: string, body?: object) => {
      const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
    };
    await api('/v1/w/batch', { ops: [
      { kind: 'space', id: 's1', data: { name: 'Личное', icon: '🪐', type: 'personal' }, sort: 1 },
    ] });
    await api('/v1/w/pages/home-s1', { spaceId: 's1', folderId: null, title: 'Обзор', sort: 1, created: Date.now(), content: JSON.stringify({ time: Date.now(), version: '2.31.7', blocks: [
      { id: 'grid', type: 'polygon', data: { rows: 3, widgets: [{ id: 'w-note', kind: 'note', x: 0, y: 0, w: 4, h: 2 }] } },
    ] }) });
    const me = await api('/v1/me');
    const context = await browser.newContext();
    await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin + '/app/#/dashboard');

    await expect(page.locator('.cap-text')).toContainText('Artifact, который подстраивается под вас');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).zoom), '1');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()), '#5B5BD6');
    await expect(page.locator('.ov-widgets-hint')).toHaveCount(0);
    const editor = page.frameLocator('.page-bare iframe');
    await expect(editor.locator('.wp-toggle')).toHaveText('Изменить');
    await expect(editor.locator('.wp-toggle')).toHaveCSS('opacity', '0');
    await expect(editor.locator('.wp-toggle')).toHaveCSS('pointer-events', 'none');
    await editor.locator('.wp').hover();
    await expect(editor.locator('.wp-toggle')).toHaveCSS('opacity', '1');
    await expect(editor.locator('.wp-toggle')).toHaveCSS('pointer-events', 'auto');

    const beforeEdit = await editor.locator('.wp').boundingBox();
    await editor.locator('.wp-toggle').click();
    await expect(editor.locator('.wp')).toHaveClass(/editing/);
    const afterEdit = await editor.locator('.wp').boundingBox();
    assert.ok(beforeEdit && afterEdit);
    assert.ok(Math.abs(beforeEdit.height - afterEdit.height) < 3, `Высота Polygon прыгает: ${beforeEdit.height} → ${afterEdit.height}`);
    const grow = await editor.locator('.wp-grow').boundingBox();
    assert.ok(grow);
    await page.mouse.move(grow.x + grow.width / 2, grow.y + 5);
    await page.mouse.down();
    await page.mouse.move(grow.x + grow.width / 2, grow.y + 80, { steps: 3 });
    await page.mouse.up();
    await editor.locator('.wp-cell[data-x="0"][data-y="2"]').evaluate((el: HTMLElement) => el.click());
    await expect.poll(() => page.evaluate(() => {
      const frame = document.querySelector('.page-bare iframe') as HTMLIFrameElement;
      const pop = frame.contentDocument?.querySelector('.sp-pop');
      return !!pop && pop.getBoundingClientRect().bottom <= (frame.contentWindow?.innerHeight || 0) + 1;
    })).toBe(true);
    await editor.locator('.sp-menu .sp-item', { hasText: 'Заметка' }).evaluate((el: HTMLButtonElement) => el.click());
    await expect(editor.locator('.wg-k-note')).toHaveCount(2);
    await expect(editor.locator('.wg-k-note .wg-body').last()).toHaveAttribute('inert', '');
    const text = 'Виджет из проверки обзора';
    await editor.locator('.wp-toggle').evaluate((el: HTMLButtonElement) => el.click());
    await expect(editor.locator('.wp-toggle')).toHaveText('Изменить');
    await editor.locator('.wg-k-note textarea').last().fill(text);
    await expect.poll(async () => (await api('/v1/w/pages/home-s1')).content).toContain(text);

    await page.reload();
    await expect(page.frameLocator('.page-bare iframe').locator('.wg-k-note textarea').last()).toHaveValue(text);
    await expect(page.frameLocator('.page-bare iframe').locator('.wp-toggle')).toHaveCSS('opacity', '0');

    await page.locator('.side-user').click();
    const items = page.locator('.um-item');
    await expect(items.first()).toHaveCSS('animation-name', 'none');
    await page.getByRole('button', { name: 'Оформление', exact: true }).hover();
    await expect(page.locator('.um-fly')).toBeVisible();
    for (const item of await items.all()) await expect(item).toHaveCSS('animation-name', 'none');
    await page.keyboard.press('Escape');

    await expect(page.locator('.ov-bg')).toHaveCSS('z-index', '0');
    await expect(page.locator('.ov-widgets')).toHaveCSS('z-index', '1');
    const backgroundStable = await page.evaluate(async () => {
      const storePath = '/app/src/store.js';
      const S = await import(storePath);
      const node = document.querySelector('.ov-bg-core');
      const animation = node?.getAnimations()[0];
      const start = animation?.startTime;
      S.changed();
      await new Promise(requestAnimationFrame);
      return !!node && node === document.querySelector('.ov-bg-core') && animation === document.querySelector('.ov-bg-core')?.getAnimations()[0] && start === document.querySelector('.ov-bg-core')?.getAnimations()[0]?.startTime;
    });
    assert.ok(backgroundStable, 'Фон не должен пересоздаваться при обновлении данных');

    await page.evaluate(async () => {
      const storePath = '/app/src/store.js', mailPath = '/app/src/mail.js';
      const S = await import(storePath);
      const { mail } = await import(mailPath);
      S.db.mailAccounts.push({ id: 'capsule-mail', provider: 'gmail', email: 'demo@gmail.com', name: 'Рабочая почта' });
      mail.messages = [
        { id: 'capsule-message-1', accountId: 'capsule-mail', folderId: null, fromName: 'Анна', fromAddr: 'anna@example.com', subject: 'Первое письмо', seen: false, date: Date.now() },
        { id: 'capsule-message-2', accountId: 'capsule-mail', folderId: null, fromName: 'Борис', fromAddr: 'boris@example.com', subject: 'Второе письмо', seen: true, date: Date.now() - 1000 },
      ];
      S.setSetting('whatsNew.seen', '0.3');
      S.changed();
    });
    await expect(page.locator('.cap-text')).toContainText('Первое письмо');
    await expect(page.locator('.cap-badge')).toHaveText('1');
    await expect(page.locator('.cap-box')).toHaveText('Рабочая почта');
    await expect(page.locator('.cap-text')).toContainText('Интеграции', { timeout: 8_000 });
    await expect(page.locator('.cap-text')).toContainText('почта, календари и ИИ');
    await expect(page.locator('.cap-text')).toContainText(/Первое письмо|Второе письмо/, { timeout: 12_000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
