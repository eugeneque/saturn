// Сайдбар: «Обзор» пространства, в проекте — только «назад в пространство» (выбор и создание
// проектов — из пространства), меню логотипа; мастер нового пространства: «для чего» → название и аватар.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-wizard-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('сайдбар и мастер нового пространства', { timeout: 120_000 }, async () => {
  const server = createApp();
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'wz', 'wz@test.local', 'Анна', Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'wz', Date.now());
    const token = createSession('app', 'wz', '', 'web');
    const api = async (path: string, body?: object) => {
      const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
    };
    await api('/v1/w/records', { kind: 'space', id: 's1', data: { name: 'Миртек', icon: '🛠️', type: 'team' }, sort: 1 });
    await api('/v1/w/records', { kind: 'folder', id: 'p1', data: { spaceId: 's1', parentId: null, name: 'Каталог продукции', type: 'project', code: 'TEST' }, sort: 1 });
    const me = await api('/v1/me');
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark' });
    await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(origin + '/app/#/dashboard');

    // «Обзор» пространства на месте: фон, капсула, вкладка в навигации.
    await expect(page.locator('.ov')).toBeVisible();
    await expect(page.locator('.ds-navpill.on[aria-label="Обзор"]')).toBeVisible();
    await expect(page.locator('.ds-navpill')).toHaveCount(4);
    await expect(page.locator('.side-brand .icon-btn')).toHaveCount(2);
    await page.screenshot({ path: join(process.env.SHOTS || tmpdir(), 'space.png') });

    // Логотип открывает меню приложения.
    await page.locator('.side-brand-btn').click();
    await expect(page.locator('.pop .mi', { hasText: 'Artifact MCP' })).toBeVisible();
    await page.keyboard.press('Escape');

    // В проекте: плашка без переключателя, «назад в пространство».
    await page.locator('.proj-row', { hasText: 'Каталог продукции' }).click();
    await expect(page.locator('.ctx-cur')).toContainText('Каталог продукции');
    await expect(page.locator('.ctx-switcher')).toHaveCount(0);
    await page.screenshot({ path: join(process.env.SHOTS || tmpdir(), 'project.png') });
    await page.locator('.ctx-back').click();
    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(page.locator('.ov')).toBeVisible();
    await expect(page.locator('.ctx-card')).toHaveCount(0);
    await expect(page.locator('.proj-row', { hasText: 'Каталог продукции' })).toBeVisible();

    // Мастер нового пространства.
    await page.locator('.side-user').click();
    await page.getByRole('button', { name: 'Новое пространство' }).click();
    const wiz = page.locator('.modal.wizard');
    await expect(wiz.locator('.ds-wizard-title')).toHaveText('Для чего это пространство?');
    await expect(wiz.getByRole('button', { name: /Продолжить/ })).toBeDisabled();
    await wiz.getByRole('radio', { name: /Для работы/ }).click();
    await expect(wiz.locator('.ds-option.on .fold.open')).toContainText('Работать вместе с командой');
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(process.env.SHOTS || tmpdir(), 'wizard-1.png') });
    await wiz.getByRole('button', { name: /Продолжить/ }).click();
    await expect(wiz.locator('.ds-wizard-title')).toHaveText('Оформите пространство');
    await expect(wiz.locator('input.input')).toHaveValue('Работа');
    await wiz.locator('input.input').fill('Команда продукта');
    await wiz.getByRole('button', { name: '🚀' }).click();
    await expect(wiz.locator('.wiz-preview')).toContainText('Команда продукта');
    await expect(wiz.locator('.wiz-preview')).toContainText('Общее');
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(process.env.SHOTS || tmpdir(), 'wizard-2.png') });
    await wiz.getByRole('button', { name: 'Создать пространство' }).click();
    await expect(wiz).toHaveCount(0);
    await expect(page.locator('.side-group', { hasText: 'Команда продукта' })).toBeVisible();
    const created = await page.evaluate(async () => { const S = await import('/app/src/store.js' as string); return S.db.spaces.find((s: any) => s.name === 'Команда продукта'); });
    assert.equal(created.type, 'team');
    assert.equal(created.icon, '🚀');
    assert.equal(created.purpose, 'work');
    await expect(page).toHaveURL(/#\/dashboard$/);
    await expect(page.locator('.ov')).toBeVisible();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
