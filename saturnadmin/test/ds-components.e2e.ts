// Компоненты дизайн-системы (saturnweb/src/ds.js) на витрине #/design: всё рисуется без ошибок
// и работает с клавиатуры и мышью — Token Input, Number Field, Input OTP, Combobox, Tag Group,
// Checkbox/Radio Card, Accordion, Tree View, Pagination, Carousel, Tooltip.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-ds-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;

test('витрина дизайн-системы: компоненты BoardUI работают', { timeout: 90_000 }, async () => {
  const server = createApp();
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await engine.launch();
  try {
    run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'ds', 'ds@test.local', Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'ds', Date.now());
    const token = createSession('app', 'ds', '', 'web');
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript((token) => localStorage.setItem('saturn.token', JSON.stringify(token)), token);
    await page.goto(origin + '/app/#/design');
    await expect(page.getByRole('heading', { name: 'Дизайн-система' })).toBeVisible();
    for (const id of ['buttons', 'inputs', 'choice', 'labels', 'feedback', 'nav', 'files', 'layers', 'settings']) await expect(page.locator('#ds-' + id)).toBeVisible();

    // Token Input: Enter добавляет метку, Backspace в пустом поле убирает последнюю.
    const tokens = page.getByLabel('Стандарты', { exact: true });
    await tokens.fill('СТО 1');
    await tokens.press('Enter');
    await expect(page.locator('.ds-token')).toHaveCount(3);
    await tokens.press('Backspace');
    await expect(page.locator('.ds-token')).toHaveCount(2);

    // Number Field: «+» и стрелка вверх.
    const num = page.getByLabel('Количество');
    await page.locator('.ds-number').getByRole('button', { name: 'Больше' }).click();
    await expect(num).toHaveValue('8');
    await num.press('ArrowUp');
    await expect(num).toHaveValue('9');

    // Input OTP: вставка разносится по клеткам.
    await page.getByLabel('Цифра 1').fill('123456');
    await expect(page.getByLabel('Цифра 6')).toHaveValue('6');

    // Combobox: поиск и выбор стрелками.
    const combo = page.getByRole('combobox', { name: 'Тип' });
    await combo.click();
    await combo.fill('ош');
    await combo.press('Enter');
    await expect(combo).toHaveValue('Ошибка');

    // Tag Group, Checkbox Card, Radio Card.
    await page.getByRole('option', { name: 'API' }).click();
    await expect(page.getByRole('option', { name: 'API' })).toHaveAttribute('aria-selected', 'true');
    await page.locator('.ds-choice', { hasText: 'Календарь' }).click();
    await expect(page.locator('.ds-choice', { hasText: 'Календарь' })).toHaveClass(/on/);
    await page.locator('.ds-choice', { hasText: 'Команда' }).click();
    await expect(page.locator('.ds-choice', { hasText: 'Команда' })).toHaveClass(/on/);

    // Accordion, Tree View, Pagination, Carousel.
    await page.getByRole('button', { name: /Кто меняет настройки/ }).click();
    await expect(page.getByText('Остальные участники видят настройки только для чтения.')).toBeVisible();
    await page.locator('.ds-tree-row', { hasText: 'Испытания' }).click();
    await expect(page.locator('.ds-tree-row.on')).toContainText('Испытания');
    await page.getByRole('button', { name: 'Следующая' }).click();
    await expect(page.locator('.ds-page.on')).toHaveText('4');
    await page.getByRole('button', { name: 'Слайд 2' }).click();
    await expect(page.locator('.ds-carousel-dots button').nth(1)).toHaveClass(/on/);

    // Tooltip вместо системной подсказки.
    await page.getByRole('button', { name: 'Наведите — подсказка' }).hover();
    await expect(page.locator('.ds-tip.on')).toContainText('Подсказка в стиле BoardUI');

    // Боковая панель открывается и закрывается Esc.
    await page.getByRole('button', { name: 'Боковая панель' }).click();
    await expect(page.locator('.modal.sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal.sheet')).toHaveCount(0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});
