// Живая активность записи в сайдбаре: появляется при записи, волна, таймер, пауза, микрофон, стоп → расшифровка → «Готово».
// Микрофон — подставной (флаги Chromium), звук вкладки не берём.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-live-'));
process.env.WEB_DIR = resolve('../saturnweb');
process.env.WHISPER_MODEL = '/nonexistent/whisper.bin';
process.env.WHISPER_VAD = '/nonexistent/vad.bin';
process.env.SHERPA_DIARIZE = '/nonexistent/sherpa';
delete process.env.TRANSCRIBE_API_KEY;
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('живая активность записи: волна, таймер, пауза, микрофон, стоп и «Готово»', { timeout: 120_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'live', 'live@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'live', Date.now());
        const token = createSession('app', 'live', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        await api('/v1/w/records', { kind: 'space', id: 'home', data: { name: 'Личное', type: 'personal' }, sort: 1 });
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        await context.grantPermissions(['microphone'], { origin });
        const me = await api('/v1/me');
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/');
        const live = page.locator('.side-bottom .la');
        await expect(page.locator('.side-bottom')).toBeVisible();
        await expect(live).toHaveCount(0);

        await page.evaluate(async () => { const p = '/app/src/meetings.js'; await (await import(p)).startRecording({ withTab: false }); });
        await expect(live).toHaveClass(/la-rec/);
        await expect(live.locator('.la-tag')).toContainText('REC');
        await expect(live.locator('canvas.la-wave')).toBeVisible();
        await expect(live.locator('.la-time')).toHaveText(/^00:00:0[1-9]$/, { timeout: 5000 });
        // Волна рисуется: на холсте есть непрозрачные пиксели.
        await expect.poll(() => live.locator('canvas.la-wave').evaluate((c: HTMLCanvasElement) => {
            const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
            let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n;
        })).toBeGreaterThan(50);

        await live.getByRole('button', { name: 'Выключить микрофон' }).click();
        await expect(live.locator('.la-tag')).toContainText('без микрофона');
        await live.getByRole('button', { name: 'Включить микрофон' }).click();

        await live.getByRole('button', { name: 'Поставить на паузу' }).click();
        await expect(live).toHaveClass(/paused/);
        await expect(live.locator('.la-tag')).toContainText('Пауза');
        const frozen = await live.locator('.la-time').textContent();
        await page.waitForTimeout(1600);
        await expect(live.locator('.la-time')).toHaveText(frozen!);
        await live.getByRole('button', { name: 'Продолжить запись' }).click();
        await expect(live).not.toHaveClass(/paused/);

        await live.getByRole('button', { name: 'Остановить запись' }).click();
        // Расшифровка (на сервере нет Whisper — она не получится, но страница записи создаётся) → «Готово».
        await expect(live).toHaveClass(/la-done/, { timeout: 30_000 });
        await expect(live.locator('.la-tag')).toContainText('Готово');
        await expect(live.getByRole('button', { name: 'Открыть' })).toBeVisible();
        await live.getByRole('button', { name: 'Скрыть' }).click();
        await expect(live).toHaveCount(0);
        const meetings = (await api('/v1/w/bootstrap')).meeting;
        assert.equal(meetings.length, 1);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
