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
            await context.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'html{zoom:1 !important}'; document.head.appendChild(s); }); }); // Playwright не умеет кликать внутри iframe при CSS zoom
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
        // Бесшовно: правка соавтора приходит, пока здесь печатают, — без пересоздания редактора и без потери ввода.
        const frameOf = (p: typeof a) => p.frames().find(f => f.url().includes('editor/index.html'))!;
        const [ea, eb] = [frameOf(a), frameOf(b)];
        await eb.evaluate(() => { (window as any).__marks = { editor: document.querySelector('.codex-editor'), first: document.querySelectorAll('.ce-block')[0] }; });
        await fb.locator('.ce-paragraph').nth(1).click();
        await b.keyboard.press('End');
        const typing = b.keyboard.type(' и ещё текст без пауз', { delay: 60 });
        await fa.locator('.ce-paragraph').nth(0).fill('Alpha live');
        await typing;
        await expect(fb.locator('.ce-paragraph').nth(0)).toHaveText('Alpha live', { timeout: 10_000 });
        await expect(fb.locator('.ce-paragraph').nth(1)).toHaveText('Beta from B и ещё текст без пауз');
        // Курсор остался там, где печатали: продолжение ввода дописывается в конец того же абзаца.
        await b.keyboard.type('!');
        await expect(fb.locator('.ce-paragraph').nth(1)).toHaveText('Beta from B и ещё текст без пауз!');
        assert.deepEqual(await eb.evaluate(() => {
            const m = (window as any).__marks;
            return [m.editor === document.querySelector('.codex-editor'), m.first === document.querySelectorAll('.ce-block')[0], m.editor.isConnected];
        }), [true, true, true]);
        await expect(fa.locator('.ce-paragraph').nth(1)).toHaveText('Beta from B и ещё текст без пауз!', { timeout: 10_000 });
        // Соавторы пишут в одном абзаце одновременно — сохраняется текст обоих, без конфликта.
        await fa.locator('.ce-paragraph').nth(0).click(); await a.keyboard.press('End');
        await fb.locator('.ce-paragraph').nth(0).click(); await b.keyboard.press('Home');
        await Promise.all([a.keyboard.type(' (A)', { delay: 40 }), b.keyboard.type('(B) ', { delay: 40 })]);
        for (const f of [fa, fb]) await expect(f.locator('.ce-paragraph').nth(0)).toHaveText('(B) Alpha live (A)', { timeout: 10_000 });
        // Отмена отменяет только своё: текст соавтора остаётся.
        await fa.locator('.ce-paragraph').nth(1).click(); await a.keyboard.press('End'); await a.keyboard.type(' A-undo');
        // Задержка: правка соавтора видна меньше чем через 3 секунды.
        const sent = Date.now();
        await expect(fb.locator('.ce-paragraph').nth(1)).toHaveText('Beta from B и ещё текст без пауз! A-undo', { timeout: 3_000 });
        console.log(`правка соавтора видна через ${Date.now() - sent} мс`);
        await fb.locator('.ce-paragraph').nth(0).click(); await b.keyboard.press('End'); await b.keyboard.type(' B2');
        await expect(fa.locator('.ce-paragraph').nth(0)).toHaveText('(B) Alpha live (A) B2', { timeout: 10_000 });
        await fa.locator('.ce-paragraph').nth(1).click();
        await a.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
        await expect(fa.locator('.ce-paragraph').nth(1)).toHaveText('Beta from B и ещё текст без пауз!', { timeout: 5_000 });
        await expect(fa.locator('.ce-paragraph').nth(0)).toHaveText('(B) Alpha live (A) B2');
        // macOS: обновление через prepareRemote/loadRemote тоже меняет блок на месте.
        const macDoc = JSON.parse((await api('/v1/w/pages/shared')).content);
        macDoc.blocks[1].data.text = 'Из macOS';
        assert.deepEqual(await eb.evaluate(async (data) => {
            const w = window as any, editor = document.querySelector('.codex-editor');
            if (!w.saturn.prepareRemote()) return 'locked';
            await w.saturn.loadRemote({ id: 'shared', title: 'Shared', data, editing: true, readOnly: false });
            return [editor === document.querySelector('.codex-editor'), document.querySelectorAll('.ce-paragraph')[1].textContent, document.body.inert];
        }, JSON.stringify(macDoc)), [true, 'Из macOS', false]);
        // Без опроса: в тишине база целиком не перечитывается.
        let bootstraps = 0;
        a.on('request', r => { if (r.url().includes('/v1/w/bootstrap')) bootstraps++; });
        await a.waitForTimeout(12_000);
        assert.ok(bootstraps === 0, `перечитываний базы за 12 с: ${bootstraps}`);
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
        // Один и тот же фрагмент правили офлайн по-разному: сохраняются оба варианта, ни один не теряется.
        await contexts[1].setOffline(true);
        await fb.locator('.ce-paragraph').nth(0).fill('Conflicting B');
        await fa.locator('.ce-paragraph').nth(0).fill('Conflicting A');
        await expect.poll(async () => (await api('/v1/w/pages/shared')).content).toContain('Conflicting A');
        await contexts[1].setOffline(false); await b.evaluate(() => window.dispatchEvent(new Event('online')));
        for (const f of [fa, fb]) await expect(f.locator('.ce-paragraph').nth(0)).toHaveText('Conflicting AConflicting B', { timeout: 20_000 });
        // Непрерывный набор без пауз: соавтор видит текст по ходу, а не только когда человек остановится.
        await fa.locator('.ce-paragraph').nth(1).click(); await a.keyboard.press('End');
        const phrase = ' печатаю долго и без единой паузы, чтобы проверить живой показ';
        const long = a.keyboard.type(phrase, { delay: 70 });
        await expect(fb.locator('.ce-paragraph').nth(1)).toContainText(' печатаю долго', { timeout: 3_000 });
        assert.ok(!(await fb.locator('.ce-paragraph').nth(1).textContent())!.endsWith('живой показ'), 'текст должен появиться до конца набора');
        await long;
        await expect(fb.locator('.ce-paragraph').nth(1)).toContainText(phrase, { timeout: 5_000 });
        await expect(fa.locator('.ce-paragraph').nth(1)).toContainText(phrase);
        // Режим просмотра у соавтора: новые и изменённые блоки появляются так же, без пересоздания редактора.
        await fb.locator('.toolbar .tb-save').click();
        await expect(fb.locator('.toolbar .fbar')).toBeHidden();
        await eb.evaluate(() => { (window as any).__view = document.querySelector('.codex-editor'); });
        await fa.locator('.ce-paragraph').nth(1).click(); await a.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End'); await a.keyboard.press('Enter');
        await a.keyboard.type('Новый абзац для читателя');
        await expect(fb.locator('.ce-paragraph').nth(2)).toHaveText('Новый абзац для читателя', { timeout: 5_000 });
        assert.equal(await eb.evaluate(() => (window as any).__view === document.querySelector('.codex-editor')), true);
        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
