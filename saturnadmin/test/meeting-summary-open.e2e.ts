// Саммари записи встречи пишется из фона, пока страница записи уже открыта (так делает process() после записи):
// открытый редактор должен показать «Кратко», «Подробно» и новое название сам, без повторного открытия.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-summary-open-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('саммари появляется на открытой странице записи', { timeout: 120_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'rec', 'rec@test.local', 'Анна', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'rec', Date.now());
        const token = createSession('app', 'rec', '', 'web');
        const api = async (path: string, body?: object) => (await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
        await api('/v1/w/records', { kind: 'space', id: 'home', data: { name: 'Личное', type: 'personal' }, sort: 1 });
        await api('/v1/w/records', { kind: 'model', id: 'rt', data: { provider: 'custom', model: 'x', baseURL: 'https://routerai.ru/api/v1', name: 'RouterAI' } });

        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const me = await api('/v1/me');
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        // Модель отвечает не сразу: страница к этому времени уже открыта в редакторе.
        await page.route('**/v1/w/ai/complete', async (route) => {
            const system = route.request().postDataJSON().system as string;
            await new Promise(r => setTimeout(r, Number(process.env.DELAY ?? 1500)));
            const text = system.includes('кто есть кто') ? { speakers: [{ voice: 'Собеседник 1', name: 'Елена' }], same: [], fixes: [] } : {
                title: 'Тендеры и сроки', summary: 'Обсудили систему тендеров.',
                sections: [{ title: 'Тендеры', time: '0:04', points: ['Елена: готово 15 марта'], outcome: '' }], decisions: [], tasks: [], open: [], dates: [],
            };
            await route.fulfill({ json: { text: JSON.stringify(text) } });
        });
        await page.goto(origin + '/app/');
        await page.waitForFunction(() => document.querySelector('.sec-row'));
        const pageId = await page.evaluate(async () => {
            const S = await import('/app/src/store.js' as any), W = await import('/app/src/workspace.js' as any), B = await import('/app/src/blocks.js' as any);
            const M = await import('/app/src/meetings.js' as any);
            const para = (text: string) => ({ type: 'paragraph', data: { text } }), header = (text: string) => ({ type: 'header', data: { text, level: 2 } });
            const phrases = [{ start: 0, end: 3, speaker: 'others', voice: 0, text: 'Елена, расскажите.' }, { start: 4, end: 8, speaker: 'others', voice: 1, text: 'Готово 15 марта.' }, { start: 9, end: 12, speaker: 'me', text: 'Понял.' }];
            const content = [para('<b>Встреча</b>'), header('Кратко'), para('<i>Пишу саммари…</i>'), header('Подробно'), para('реплики'), header('Файлы')];
            const id = S.createPage(S.recordsSpaceId(), null, 'Встреча · тест', B.toJson(content));
            await S.put('meeting', { id: 'm1', pageId: id, service: 'Встреча', started: Date.now() - 60000, ended: Date.now(), attendees: [], phrases, audio: [], transcript: null, summary: null, commentable: false });
            await S.flushPages();
            W.open({ type: 'page', id });
            (window as any).summarizing = M.summarize('m1');
            return id;
        });
        const editor = page.frameLocator('iframe.editor-frame');
        await expect(editor.locator('.codex-editor')).toContainText('Пишу саммари');
        await page.evaluate(() => (window as any).summarizing);

        await expect(editor.locator('.codex-editor')).toContainText('Обсудили систему тендеров.');
        await expect(editor.locator('.codex-editor')).toContainText('Елена: готово 15 марта');
        await expect(editor.locator('.codex-editor')).not.toContainText('Пишу саммари');
        await expect(editor.locator('.title')).toHaveText('Тендеры и сроки');
        // На сервере — то же, разделы в прежнем порядке.
        const doc = await api(`/v1/w/pages/${pageId}`);
        const blocks = JSON.parse(doc.content).blocks;
        assert.deepEqual(blocks.filter((b: any) => b.type === 'header' && b.data.level === 2).map((b: any) => b.data.text), ['Кратко', 'Подробно', 'Файлы']);
        assert.match(doc.content, /Обсудили систему тендеров/);
        assert.equal(doc.title, 'Тендеры и сроки');
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
