import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-link-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('ссылка на чужую страницу: без доступа — «недоступна», после приглашения — открывается', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const tokens: Record<string, string> = {};
        for (const u of ['owner', 'guest']) {
            run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', u, `${u}@test.local`, Date.now(), Date.now());
            run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", u, Date.now());
            tokens[u] = createSession('app', u, '', 'web');
        }
        const api = async (who: string, path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${tokens[who]}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        const id = '875DCC60-7626-4ED2-B810-D0A4A508F7E9';
        await api('owner', '/v1/w/records', { kind: 'space', id: 'meet', data: { name: 'Встречи' } });
        await api('owner', `/v1/w/pages/${id}`, { spaceId: 'meet', title: 'Планёрка', content: JSON.stringify({ blocks: [{ id: 'p', type: 'paragraph', data: { text: 'Суть встречи' } }] }) });

        const context = await browser.newContext();
        const me = await api('guest', '/v1/me');
        await context.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'html{zoom:1 !important}'; document.head.appendChild(s); }); }); // Playwright не умеет кликать внутри iframe при CSS zoom
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token: tokens.guest, me });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));

        await page.goto(origin + `/app/#/page/${id}`);
        await expect(page.locator('.empty-state')).toContainText('недоступна');
        await expect(page.locator('.empty-state')).not.toContainText('удалена');

        await api('owner', `/v1/w/pages/${id}/share`, { email: 'guest@test.local' });
        await page.reload();
        await expect(page.locator('.empty-state')).toHaveCount(0);
        await expect(page.frameLocator('iframe').first().getByText('Суть встречи')).toBeVisible({ timeout: 15_000 });
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
