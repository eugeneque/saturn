import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-voices-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('голоса встречи: панель, подпись голоса и имя в расшифровке', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'voices', 'voices@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'voices', Date.now());
        const token = createSession('app', 'voices', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        await api('/v1/w/records', { kind: 'space', id: 'meet', data: { name: 'Встречи' } });
        const blocks = [
            { id: 'h1', type: 'header', data: { text: 'Саммари', level: 2 } }, { id: 's', type: 'paragraph', data: { text: 'Суть' } },
            { id: 'h2', type: 'header', data: { text: 'Расшифровка', level: 2 } },
            { id: 't1', type: 'paragraph', data: { text: '<b>Собеседник 1</b> 0:00 Добрый день, начнём.' } },
        ];
        await api('/v1/w/pages/mpage', { spaceId: 'meet', title: 'Планёрка', content: JSON.stringify({ blocks }) });
        const phrases = [
            { start: 0, end: 3, speaker: 'others', voice: 0, text: 'Добрый день, начнём с тендеров.' },
            { start: 4, end: 8, speaker: 'others', voice: 1, text: 'Система тендеров на финальном тестировании.' },
            { start: 9, end: 12, speaker: 'me', text: 'Понял, спасибо.' },
            { start: 13, end: 16, speaker: 'others', voice: 0, text: 'Тогда переходим к контрагентам.' },
        ];
        await api('/v1/w/records', { kind: 'meeting', id: 'm1', data: { pageId: 'mpage', service: 'Встреча', started: Date.now(), ended: Date.now() + 60_000, attendees: [], phrases, audio: [], summary: null } });

        const context = await browser.newContext();
        const me = await api('/v1/me');
        await context.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = 'html{zoom:1 !important}'; document.head.appendChild(s); }); }); // Playwright не умеет кликать внутри iframe при CSS zoom
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/#/meetings/mpage');
        const bar = page.locator('.meet-voices');
        await expect(bar.getByRole('button', { name: /Собеседник 1/ })).toBeVisible();
        await expect(bar.getByRole('button', { name: /Собеседник 2/ })).toBeVisible();

        await bar.getByRole('button', { name: /Собеседник 1/ }).click();
        await expect(page.locator('.meet-voice-pop')).toContainText('начнём с тендеров');
        await page.locator('.meet-voice-pop input').fill('Горбунова');
        await page.locator('.meet-voice-pop').getByRole('button', { name: 'Сохранить' }).click();
        await expect(bar.getByRole('button', { name: /Горбунова/ })).toBeVisible();
        await expect(bar.getByRole('button', { name: 'Пересчитать саммари' })).toBeVisible();

        // Имя попало в расшифровку на странице.
        await expect.poll(async () => JSON.parse((await api('/v1/w/pages/mpage')).page?.content ?? (await api('/v1/w/pages/mpage')).content ?? '{}')
            .blocks?.map((b: any) => b.data?.text ?? '').join('\n') ?? '').toContain('<b>Горбунова</b>');
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
