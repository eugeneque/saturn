// Запись встречи: не начинается без микрофона или без вкладки со звуком, отменяется из живой активности без следа;
// «Суммаризировать» в меню записи разбирает её ещё раз — с подтверждением, при пустой расшифровке — заново из аудио.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-meeting-controls-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('запись встречи: проверки перед стартом, отмена и «Суммаризировать»', { timeout: 150_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
    try {
        run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'rec', 'rec@test.local', 'Анна', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'rec', Date.now());
        const token = createSession('app', 'rec', '', 'web');
        const api = async (path: string, body?: object) => (await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
        await api('/v1/w/records', { kind: 'space', id: 'home', data: { name: 'Личное', type: 'personal' }, sort: 1 });
        await api('/v1/w/records', { kind: 'model', id: 'rt', data: { provider: 'custom', model: 'x', baseURL: 'https://routerai.ru/api/v1', name: 'RouterAI' } });

        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        await context.grantPermissions(['microphone'], { origin });
        const me = await api('/v1/me');
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        let transcribed = 0;
        await page.route('**/v1/w/ai/transcribe', (route) => { transcribed++; return route.fulfill({ json: { job: 'j1' } }); });
        await page.route('**/v1/w/ai/transcribe/j1', (route) => route.fulfill({ json: { state: 'done', phrases: [
            { start: 0, end: 3, speaker: 'me', text: 'Обсудим бюджет на март.' }, { start: 4, end: 8, speaker: 'others', text: 'Бюджет вырос на десять процентов.' }] } }));
        await page.route('**/v1/w/ai/complete', (route) => route.fulfill({ json: { text: JSON.stringify({
            title: 'Бюджет на март', summary: 'Разобрали бюджет: он вырос на десять процентов.',
            sections: [{ title: 'Бюджет', time: '0:00', points: ['Собеседник: бюджет вырос на 10%'], outcome: '' }], decisions: [], tasks: [], open: [], dates: [] }) } }));
        await page.goto(origin + '/app/');
        await page.waitForFunction(() => document.querySelector('.sec-row'));
        const live = page.locator('.side-bottom .la');
        const start = (withTab: boolean) => page.evaluate(async (withTab) => { const p = '/app/src/meetings.js'; await (await import(p)).startRecording({ withTab }); }, withTab);
        const phase = () => page.evaluate(async () => { const p = '/app/src/meetings.js'; return (await import(p)).recorder.phase; });
        const closeAlert = async (title: string, text: RegExp) => {
            await expect(page.locator('.modal-title')).toHaveText(title);
            await expect(page.locator('.modal-body')).toContainText(text);
            await page.locator('.modal-foot button').last().click();
            await expect(page.locator('.modal-title')).toHaveCount(0);
        };

        // Микрофон не дали — запись не начинается.
        await page.evaluate(() => {
            const md = navigator.mediaDevices as any;
            md.realGetUserMedia = md.getUserMedia.bind(md);
            md.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
        });
        await start(false);
        await closeAlert('Запись не началась', /Нет доступа к микрофону/);
        assert.equal(await phase(), 'idle');
        await expect(live).toHaveCount(0);

        // Микрофон есть, но окно выбора вкладки закрыли — запись отменена, микрофон отпущен.
        await page.evaluate(() => {
            const md = navigator.mediaDevices as any;
            md.getUserMedia = async (c: any) => { const s = await md.realGetUserMedia(c); (window as any).lastMic = s; return s; };
            md.getDisplayMedia = () => Promise.reject(new DOMException('cancelled', 'NotAllowedError'));
        });
        await start(true);
        await closeAlert('Запись отменена', /Не выбрана вкладка/);
        assert.equal(await phase(), 'idle');
        assert.equal(await page.evaluate(() => (window as any).lastMic.getAudioTracks()[0].readyState), 'ended');

        // Выбрали область без звука — запись отменена.
        await page.evaluate(() => {
            const c = document.createElement('canvas');
            (navigator.mediaDevices as any).getDisplayMedia = async () => c.captureStream(1);
        });
        await start(true);
        await closeAlert('Запись отменена', /нет звука/);
        assert.equal(await phase(), 'idle');
        assert.equal(await page.evaluate(() => (window as any).lastMic.getAudioTracks()[0].readyState), 'ended');

        // Запись идёт — «Отменить запись»: подтверждение, потом ни страницы, ни записи встречи.
        await start(false);
        await expect(live).toHaveClass(/la-rec/);
        await live.getByRole('button', { name: 'Отменить запись' }).click();
        await expect(page.locator('.modal-title')).toHaveText('Отменить запись?');
        await page.locator('.modal-foot button', { hasText: 'Отмена' }).click();
        await expect(live).toHaveClass(/la-rec/);
        await live.getByRole('button', { name: 'Отменить запись' }).click();
        await page.locator('.modal-foot button', { hasText: 'Отменить запись' }).click();
        await expect(live).toHaveCount(0);
        assert.equal(await phase(), 'idle');
        assert.equal(await page.evaluate(() => (window as any).lastMic.getAudioTracks()[0].readyState), 'ended');
        await page.waitForTimeout(500);
        assert.equal((await api('/v1/w/bootstrap')).meeting.length, 0);
        assert.equal(transcribed, 0);

        // Сегодняшняя запись, которая не разобралась: расшифровки нет, аудио есть, на странице «Пишу саммари…».
        const file = await (await fetch(origin + '/v1/w/files?name=me.webm', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'audio/webm' }, body: new Uint8Array(64) })).json();
        const para = (text: string) => ({ type: 'paragraph', data: { text } }), header = (text: string) => ({ type: 'header', data: { text, level: 2 } });
        await api('/v1/w/pages/mpage', { spaceId: 'home', title: 'Встреча · 3 декабря', content: JSON.stringify({ blocks: [
            para('<b>Встреча</b>'), header('Кратко'), para('<i>Пишу саммари…</i>'), header('Подробно'), para('<i>Расшифровка не удалась: сервер перезапускался</i>'), header('Файлы')] }) });
        await api('/v1/w/records', { kind: 'meeting', id: 'm1', data: { pageId: 'mpage', service: 'Встреча', started: Date.now() - 3_600_000, ended: Date.now() - 1_800_000,
            attendees: [], phrases: [], audio: [{ speaker: 'me', url: file.url, name: 'me.webm' }], transcript: null, summary: null, commentable: false } });
        await page.evaluate(async () => { const p = '/app/src/store.js'; await (await import(p)).reload(); });
        await page.evaluate(async () => { const p = '/app/src/workspace.js'; (await import(p)).open({ type: 'page', id: 'mpage' }); });
        const editor = page.frameLocator('iframe.editor-frame');
        await expect(editor.locator('.codex-editor')).toContainText('Пишу саммари');

        await page.getByRole('button', { name: 'Действия с записью' }).click();
        await page.getByRole('menuitem', { name: 'Суммаризировать' }).click();
        await expect(page.locator('.modal-body')).toHaveText('Запись будет разобрана ещё раз. Разобрать?');
        await page.locator('.modal-foot button', { hasText: 'Отмена' }).click();
        assert.equal(transcribed, 0);

        await page.getByRole('button', { name: 'Действия с записью' }).click();
        await page.getByRole('menuitem', { name: 'Суммаризировать' }).click();
        await page.locator('.modal-foot button', { hasText: 'Разобрать' }).click();
        await expect(editor.locator('.codex-editor')).toContainText('Разобрали бюджет', { timeout: 15_000 });
        await expect(editor.locator('.codex-editor')).not.toContainText('Пишу саммари');
        await expect(editor.locator('.title')).toHaveText('Бюджет на март');
        assert.equal(transcribed, 1);
        const m = (await api('/v1/w/bootstrap')).meeting.find((x: any) => x.id === 'm1');
        assert.equal(m.phrases.length, 2);
        assert.match(m.summary.summary, /десять процентов/);
        const doc = await api('/v1/w/pages/mpage');
        assert.deepEqual(JSON.parse(doc.content).blocks.filter((b: any) => b.type === 'header' && b.data.level === 2).map((b: any) => b.data.text), ['Кратко', 'Подробно', 'Файлы']);
        assert.ok(JSON.parse(doc.content).blocks.some((b: any) => b.type === 'media' && b.data.kind === 'file'), 'расшифровка .txt в «Файлах»');

        // Повторно: реплики уже есть — расшифровка не нужна, только саммари.
        await page.getByRole('button', { name: 'Действия с записью' }).click();
        await page.getByRole('menuitem', { name: 'Суммаризировать' }).click();
        await page.locator('.modal-foot button', { hasText: 'Разобрать' }).click();
        await expect(page.locator('.toast', { hasText: 'Запись разобрана' })).toBeVisible({ timeout: 15_000 });
        assert.equal(transcribed, 1);

        // Запись из macOS без записи встречи в базе: пункт есть, реплики берутся со страницы, аудио не нужно.
        await api('/v1/w/pages/macpage', { spaceId: 'home', title: 'Созвон из macOS', icon: '🎙️', content: JSON.stringify({ blocks: [
            para('<b>Zoom</b> · 3 декабря'), header('Саммари'), para('<i>Пишу саммари…</i>'), header('Расшифровка'),
            para('<b>Я</b> <code class="inline-code">0:01</code> Обсудим бюджет на март.'),
            para('<b>Олег</b> <code class="inline-code">0:05</code> Бюджет вырос на десять процентов.')] }) });
        await page.evaluate(async () => { const p = '/app/src/store.js'; await (await import(p)).reload(); });
        await page.evaluate(async () => { const p = '/app/src/workspace.js'; (await import(p)).open({ type: 'page', id: 'macpage' }); });
        await expect(editor.locator('.title')).toHaveText('Созвон из macOS');
        await page.getByRole('button', { name: 'Действия с записью' }).click();
        await page.getByRole('menuitem', { name: 'Суммаризировать' }).click();
        await page.locator('.modal-foot button', { hasText: 'Разобрать' }).click();
        await expect(editor.locator('.codex-editor')).toContainText('Разобрали бюджет', { timeout: 15_000 });
        assert.equal(transcribed, 1);
        const mac = (await api('/v1/w/bootstrap')).meeting.find((x: any) => x.pageId === 'macpage');
        assert.deepEqual(mac.phrases.map((x: any) => [x.speaker, x.start, x.name ?? null]), [['me', 1, null], ['others', 5, 'Олег']]);
        assert.match(mac.summary.summary, /десять процентов/);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
