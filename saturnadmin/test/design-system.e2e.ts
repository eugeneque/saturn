import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-design-system-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;

test('Motion dialogs and menus preserve focus, keyboard behavior and reduced motion', { timeout: 60_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await engine.launch();
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'design', 'design@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'design', Date.now());
        const token = createSession('app', 'design', '', 'web');
        const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, reducedMotion: 'no-preference' });
        const errors: string[] = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.addInitScript((token) => localStorage.setItem('saturn.token', JSON.stringify(token)), token);
        await page.goto(origin + '/app/');
        await expect(page.locator('.shell')).toBeVisible();
        await page.evaluate(async () => {
            const path = '/app/src/ui.js';
            const { modal, html } = await import(path);
            const trigger = document.createElement('button');
            trigger.id = 'dialog-trigger';
            trigger.textContent = 'Открыть';
            document.body.appendChild(trigger);
            trigger.focus();
            (window as any).__closeDesignDialog = modal((close: () => void) => html`
                <div class="modal-head">Проверка</div>
                <div class="modal-body"><input autofocus aria-label="Первое поле" /></div>
                <div class="modal-foot"><button class="btn" onClick=${close}>Отмена</button><button class="btn primary">Сохранить</button></div>`);
        });
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await expect(page.getByRole('textbox', { name: 'Первое поле' })).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(page.getByRole('button', { name: 'Сохранить' })).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.getByRole('textbox', { name: 'Первое поле' })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(page.locator('#dialog-trigger')).toBeFocused();

        await page.evaluate(async () => {
            const path = '/app/src/ui.js';
            const { menu } = await import(path);
            (window as any).__closeDesignMenu = menu(document.querySelector('#dialog-trigger'), [{ label: 'Действие', action() {} }]);
        });
        await expect(page.getByRole('menu')).toBeVisible();
        await expect(page.getByRole('menuitem', { name: 'Действие' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('menu')).toHaveCount(0);

        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.evaluate(async () => {
            const path = '/app/src/ui.js';
            const { modal, html } = await import(path);
            (window as any).__submitCount = 0;
            (window as any).__closeReducedDialog = modal((close: () => void) => html`<form onSubmit=${(event: Event) => { event.preventDefault(); (window as any).__submitCount++; close(); }}>
                <div class="modal-body"><button class="btn primary">Один раз</button></div></form>`);
        });
        const reduced = page.getByRole('dialog');
        await expect(reduced).toBeVisible();
        assert.equal(await reduced.evaluate(el => getComputedStyle(el).opacity), '1');
        await page.getByRole('button', { name: 'Один раз' }).dblclick();
        await expect(reduced).toHaveCount(0);
        assert.equal(await page.evaluate(() => (window as any).__submitCount), 1);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        await new Promise<void>(r => server.close(() => r()));
    }
});
