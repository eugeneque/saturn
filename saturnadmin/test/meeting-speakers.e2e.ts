// Кто есть кто по смыслу разговора (reviewSpeakers в saturnweb/src/meetings.js): модель подставная, проверяем,
// что её правки применяются только проверенные — имя звучит во встрече, склейка голосов, переназначение короткой реплики.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-speakers-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('разбор говорящих: имена, один человек под двумя голосами, реплика не тому голосу', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'spk', 'spk@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'spk', Date.now());
        const token = createSession('app', 'spk', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        await api('/v1/w/records', { kind: 'model', id: 'rt', data: { provider: 'custom', model: 'qwen/qwen4-max', baseURL: 'https://routerai.ru/api/v1', name: 'RouterAI' } });
        const context = await browser.newContext();
        const me = await api('/v1/me');
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        const prompts: string[] = [];
        await page.route('**/v1/w/ai/complete', async (route) => {
            prompts.push(route.request().postDataJSON().prompt);
            await route.fulfill({ json: { text: JSON.stringify({
                speakers: [{ voice: 'Собеседник 2', name: 'Елена' }, { voice: 'Собеседник 1', name: 'Олег' }],
                same: [['Собеседник 2', 'Собеседник 3']],
                fixes: [{ turn: 4, voice: 'Собеседник 1' }, { turn: 5, voice: 'Собеседник 2' }, { turn: 99, voice: 'Собеседник 1' }],
            }) } });
        });
        await page.goto(origin + '/app/');
        await page.waitForFunction(() => !!document.querySelector('.sidebar, nav, main'));
        const out = await page.evaluate(async () => {
            const url = '/app/src/meetings.js';
            const { reviewSpeakers } = await import(url);
            return reviewSpeakers([
                { start: 0, end: 3, speaker: 'others', voice: 0, text: 'Добрый день. Елена, расскажите про тендеры.' },
                { start: 4, end: 8, speaker: 'others', voice: 1, text: 'Система тендеров на финальном тестировании.' },
                { start: 8.5, end: 10, speaker: 'others', voice: 2, text: 'Сроки — до пятницы.' },
                { start: 11, end: 12, speaker: 'others', voice: 1, text: 'Спасибо, переходим к контрагентам.' },
                { start: 13, end: 14, speaker: 'me', text: 'Понял.' },
            ], { attendees: [] });
        });
        assert.match(prompts[0], /#4 \[0:11\] Собеседник 2: Спасибо, переходим к контрагентам\./);
        assert.deepEqual(out.map((p: any) => [p.voice ?? null, p.name ?? null]), [
            [0, null], // «Олег» во встрече не звучит — имя не берём
            [1, 'Елена'],
            [1, 'Елена'], // Собеседник 3 — та же Елена
            [0, null], // реплику ведущего вернули ему
            [null, null], // «Я» не трогаем
        ]);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
