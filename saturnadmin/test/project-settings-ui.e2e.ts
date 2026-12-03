// Настройки проекта после редизайна: группы и строки, правка объекта в боковой панели, таскфлоу в редакторе
// во всю страницу с одной кнопкой сохранения. Всё, что меняется, доходит до сервера.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-settings-ui-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;

test('настройки проекта: панель типа, поля, таскфлоу во всю страницу', { timeout: 120_000 }, async () => {
  const server = createApp();
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  const browser = await engine.launch();
  try {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'arch', 'arch@test.local', 'Архитектор', Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'arch', Date.now());
    const token = createSession('app', 'arch', '', 'web');
    const api = async (path: string, body?: object) => {
      const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
    };
    await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' } });
    await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
    await api('/v1/w/records', { kind: 'folder', id: 'project', data: { name: 'Изделие', type: 'project', code: 'IZD', spaceId: 'team' } });
    const project = async () => (await api('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'project');
    const me = await api('/v1/me');
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    await page.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    const save = async () => { await page.getByRole('button', { name: 'Сохранить', exact: true }).click(); await expect(page.getByText('Все изменения сохранены')).toBeVisible(); };

    // Типы: строка открывает боковую панель, правка копится в черновике, клик мимо закрывает панель.
    await page.goto(origin + '/app/#/projectSettings/project/types');
    await page.getByRole('button', { name: 'Настроить тип Ошибка' }).click();
    const sheet = page.locator('.modal.sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Обязательное поле: Срок').check();
    await page.mouse.click(200, 450);
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.sr', { hasText: 'Ошибка' }).first()).toContainText('обязательных полей: 1');
    await expect(page.getByText('Есть несохранённые изменения')).toBeVisible();
    await save();
    await expect.poll(async () => (await project()).typeConfig?.defect?.required).toEqual(['due']);

    // Поля: «+ Поле» в заголовке группы, затем настройка в панели; Esc её закрывает.
    await page.locator('.cfg-nav-item', { hasText: 'Поля' }).click();
    await page.getByRole('button', { name: 'Поле', exact: true }).click();
    await page.locator('.modal input[name="v"]').fill('Внешний ID');
    await page.keyboard.press('Enter');
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Вид поля').selectOption('number');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.sr', { hasText: 'Внешний ID' })).toContainText('Число');
    await save();
    await expect.poll(async () => (await project()).fields?.[0]?.kind).toBe('number');

    // Таскфлоу: схема открывается во всю страницу; Esc сначала снимает выбор блока, «Сохранить» пишет на сервер.
    await page.locator('.cfg-nav-item', { hasText: 'Таскфлоу' }).click();
    await page.getByRole('button', { name: 'Новый таскфлоу' }).first().click();
    await page.locator('.pop .mi', { hasText: 'Ошибка' }).click();
    const editor = page.locator('.modal.wf-modal');
    await expect(editor).toBeVisible();
    await expect(editor.locator('.wf-inspector')).toHaveCount(0);
    await editor.locator('.wf-node').nth(1).click();
    await expect(editor.locator('.wf-inspector')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(editor.locator('.wf-inspector')).toHaveCount(0);
    await expect(editor).toBeVisible();
    await editor.getByRole('button', { name: 'Сохранить таскфлоу' }).click();
    await expect(editor).toHaveCount(0);
    await expect(page.locator('.wf-row')).toHaveCount(1);
    await expect.poll(async () => (await project()).workflows?.length).toBe(1);

    // Подсказки — Tooltip BoardUI вместо системных; title возвращается, когда указатель уходит.
    const more = page.getByRole('button', { name: /Действия с таскфлоу/ }).first();
    const title = await more.getAttribute('title');
    await more.hover();
    await expect(page.locator('.ds-tip.on')).toHaveText(title!);
    await page.mouse.move(5, 600);
    await expect(page.locator('.ds-tip')).toHaveCount(0);
    expect(await more.getAttribute('title')).toBe(title);

    // Остальные разделы открываются без ошибок.
    for (const name of ['Роли', 'Шаблоны задач', 'Версии и категории', 'Атрибуты', 'Вебхуки', 'Участники и доступ', 'Основное']) {
      await page.locator('.cfg-nav-item', { hasText: name }).click();
      await expect(page.locator('.setp-title h1')).toHaveText(name);
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});
