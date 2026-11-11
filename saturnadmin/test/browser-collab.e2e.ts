import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-browser-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('два открытых веб-редактора: присутствие, совместный ввод, offline/reconnect, восстановление', { timeout: 120_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const tokens = ['editor-a', 'editor-b'].map(id => {
            run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', id, `${id}@test.local`, Date.now(), Date.now());
            run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
            return createSession('app', id, '', 'web');
        });
        const api = async (path: string, body?: object, token = tokens[0]) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const result = await res.json(); assert.ok(res.ok, JSON.stringify(result)); return result;
        };
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Team' } });
        await api('/v1/w/pages/shared', { spaceId: 'team', title: 'Shared', content: JSON.stringify({ blocks: [
            { id: 'a', type: 'paragraph', data: { text: 'Alpha' } }, { id: 'b', type: 'paragraph', data: { text: 'Beta' } }
        ] }) });
        await api('/v1/w/invites', { spaceId: 'team', email: 'editor-b@test.local' });
        const invite = (await api('/v1/w/invites', undefined, tokens[1])).invitations[0];
        await api(`/v1/w/invites/${invite.id}/respond`, { action: 'accept' }, tokens[1]);
        const contexts = await Promise.all(tokens.map(async token => {
            const context = await browser.newContext();
            const me = await api('/v1/me', undefined, token);
            await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
            return context;
        }));
        const [a, b] = await Promise.all(contexts.map(c => c.newPage()));
        const errors: string[] = [];
        for (const p of [a, b]) p.on('pageerror', e => errors.push(e.message));
        await Promise.all([a, b].map(p => p.goto(origin + '/app/#/page/shared')));
        const fa = a.frameLocator('iframe.editor-frame'), fb = b.frameLocator('iframe.editor-frame');
        await expect(fa.locator('.ce-paragraph').first()).toHaveText('Alpha');
        await expect(fb.locator('.ce-paragraph').first()).toHaveText('Alpha');
        // Страница открывается для чтения: оба участника включают правку.
        await expect(fa.locator('.toolbar .fbar')).toBeHidden();
        for (const [p, f] of [[a, fa], [b, fb]] as const) {
            await p.getByRole('button', { name: 'Редактировать' }).click();
            await expect(f.locator('.toolbar .tb-save')).toBeVisible();
        }
        await Promise.all([fa.locator('.ce-paragraph').nth(0).fill('Alpha from A'), fb.locator('.ce-paragraph').nth(1).fill('Beta from B')]);
        await expect(fa.locator('.ce-paragraph').nth(1)).toHaveText('Beta from B', { timeout: 20_000 });
        await expect(fb.locator('.ce-paragraph').nth(0)).toHaveText('Alpha from A', { timeout: 20_000 });
        await fb.locator('.ce-paragraph').nth(1).click();
        await expect(fa.locator('.saturn-presence-label').first()).toBeVisible({ timeout: 15_000 });
        await expect(fa.locator('.tb-editors')).toContainText('Редактирует', { timeout: 15_000 });
        await contexts[1].setOffline(true);
        await fb.locator('.ce-paragraph').nth(1).fill('Beta offline');
        await fa.locator('.ce-paragraph').nth(0).fill('Alpha online');
        await expect.poll(async () => (await api('/v1/w/pages/shared')).content).toContain('Alpha online');
        await expect.poll(() => b.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('saturn.pageDraft.v2.')).length)).toBe(1);
        await contexts[1].setOffline(false);
        await b.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect(fa.locator('.ce-paragraph').nth(1)).toHaveText('Beta offline', { timeout: 20_000 });
        await expect(fb.locator('.ce-paragraph').nth(0)).toHaveText('Alpha online', { timeout: 20_000 });
        // Same-fragment edits remain recoverable instead of silently replacing each other.
        await contexts[1].setOffline(true);
        await fb.locator('.ce-paragraph').nth(0).fill('Conflicting B');
        await fa.locator('.ce-paragraph').nth(0).fill('Conflicting A');
        await expect.poll(async () => (await api('/v1/w/pages/shared')).content).toContain('Conflicting A');
        await contexts[1].setOffline(false); await b.evaluate(() => window.dispatchEvent(new Event('online')));
        const recover = b.getByRole('button', { name: 'Сохранить отдельной страницей', exact: true });
        await expect(recover).toBeVisible({ timeout: 15_000 });
        await recover.click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).pages.filter((p: any) => p.title.includes('восстановленная')).length).toBe(1);
        await expect(fb.locator('.ce-paragraph').nth(0)).toHaveText('Conflicting A', { timeout: 20_000 });
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
