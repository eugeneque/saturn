// Записи встреч в личном пространстве: раздел «Записи», страница «Кратко / Подробно / Файлы» с .txt расшифровки,
// комментарии выключены, пока запись не упомянули; упоминание в общем пространстве — только после предупреждения.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-records-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('записи встреч: личное пространство, страница записи, комментарии и упоминание', { timeout: 120_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', 'rec', 'rec@test.local', 'Анна', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'rec', Date.now());
        const token = createSession('app', 'rec', '', 'web');
        const raw = (path: string, body?: object) => fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
        const api = async (path: string, body?: object) => { const res = await raw(path, body); const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json; };
        const blocksOf = async (id: string) => { const r = await api(`/v1/w/pages/${id}`); return JSON.parse(r.page?.content ?? r.content ?? '{}').blocks ?? []; };

        await api('/v1/w/records', { kind: 'space', id: 'home', data: { name: 'Личное', type: 'personal' }, sort: 1 });
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' }, sort: 2 });
        // Старая запись — в служебном пространстве «Встречи»: должна переехать в личное.
        await api('/v1/w/records', { kind: 'space', id: 'old', data: { name: 'Встречи', type: 'meetings' }, sort: 3 });
        const content = { blocks: [
            { id: 'i', type: 'paragraph', data: { text: '<b>Встреча</b>' } },
            { id: 'h1', type: 'header', data: { text: 'Кратко', level: 2 } }, { id: 'p1', type: 'paragraph', data: { text: '<i>Пишу саммари…</i>' } },
            { id: 'h2', type: 'header', data: { text: 'Подробно', level: 2 } }, { id: 'p2', type: 'paragraph', data: { text: 'реплики' } },
            { id: 'h3', type: 'header', data: { text: 'Файлы', level: 2 } },
        ] };
        await api('/v1/w/pages/mpage', { spaceId: 'old', title: 'Планёрка', content: JSON.stringify(content) });
        const phrases = [
            { start: 0, end: 3, speaker: 'others', voice: 0, text: 'Добрый день. Елена, расскажите про тендеры.' },
            { start: 4, end: 8, speaker: 'others', voice: 1, text: 'Система тендеров будет готова 15 марта.' },
            { start: 9, end: 12, speaker: 'me', text: 'Понял, спасибо.' },
        ];
        await api('/v1/w/records', { kind: 'meeting', id: 'm1', data: { pageId: 'mpage', service: 'Встреча', started: Date.now() - 3_600_000, ended: Date.now() - 1_800_000, attendees: [], phrases, audio: [], summary: null, commentable: false } });
        await api('/v1/w/records', { kind: 'model', id: 'rt', data: { provider: 'custom', model: 'qwen/qwen4-max', baseURL: 'https://routerai.ru/api/v1', name: 'RouterAI' } });

        // Комментировать запись нельзя, пока её не упомянули.
        const denied = await raw('/v1/w/pages/mpage/comments', { text: 'Вопрос' });
        assert.equal(denied.status, 403);

        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const me = await api('/v1/me');
        await context.addInitScript(({ token, me }) => { localStorage.setItem('saturn.token', JSON.stringify(token)); localStorage.setItem('saturn.me', JSON.stringify(me)); }, { token, me });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.route('**/v1/w/ai/complete', async (route) => {
            const system = route.request().postDataJSON().system as string;
            const text = system.includes('кто есть кто') ? { speakers: [{ voice: 'Собеседник 2', name: 'Елена' }], same: [], fixes: [] } : {
                title: 'Тендеры и сроки', summary: 'Обсудили систему тендеров. Елена сообщила, что она будет готова 15 марта.',
                sections: [{ title: 'Тендеры', time: '0:04', points: ['Елена: система тендеров будет готова 15 марта', 'Я: принял к сведению'], outcome: '' }],
                decisions: [], tasks: [{ who: 'Елена', what: 'Подготовить систему тендеров', due: '15 марта' }], open: [], dates: [],
            };
            await route.fulfill({ json: { text: JSON.stringify(text) } });
        });
        await page.goto(origin + '/app/');
        const imp = (path: string) => page.evaluate((p) => import(p).then(() => true), path);
        await imp('/app/src/store.js');

        // Перенос: запись в личном пространстве, служебное «Встречи» удалено.
        await expect.poll(async () => (await api('/v1/w/pages/mpage')).page?.spaceId ?? (await api('/v1/w/pages/mpage')).spaceId).toBe('home');
        await expect.poll(async () => (await api('/v1/w/bootstrap')).space.map((s: any) => s.id).sort().join(',')).toBe('home,team');

        // Раздел «Записи»: в сайдбаре и отдельной страницей; в дереве документов записи нет.
        await page.evaluate(async () => { const p = '/app/src/workspace.js'; (await import(p)).open({ type: 'meetings' }); });
        await expect(page.locator('.recs-title')).toHaveText('Записи');
        await expect(page.locator('.recs-row')).toHaveCount(1);
        await expect(page.locator('.recs-row .recs-name')).toHaveText('Планёрка');
        await expect(page.locator('.sec-row', { hasText: 'Записи' })).toBeVisible();

        // Саммари: «Кратко» и «Подробно» с именами и датами, имя голоса подобрано, .txt расшифровки — в «Файлах».
        await page.evaluate(async () => { const p = '/app/src/meetings.js'; await (await import(p)).summarize('m1'); });
        const blocks = await blocksOf('mpage');
        const heads = blocks.filter((b: any) => b.type === 'header' && b.data.level === 2).map((b: any) => b.data.text);
        assert.deepEqual(heads, ['Кратко', 'Подробно', 'Файлы']);
        const text = blocks.map((b: any) => JSON.stringify(b.data)).join('\n');
        assert.match(text, /<b>Елена<\/b> сообщила/);
        assert.match(text, /<mark class=\\"sc-bg-yellow\\">15 марта<\/mark>/);
        assert.match(text, /<b>Елена:<\/b> система тендеров/);
        const file = blocks.find((b: any) => b.type === 'media' && b.data.kind === 'file');
        assert.ok(file, 'файл расшифровки прикреплён в конце');
        assert.match(file.data.name, /^Расшифровка — .*\.txt$/);
        assert.equal(blocks.at(-1), file);
        const txt = await (await fetch(`${origin}/v1/f/${file.data.file}`, { headers: { authorization: `Bearer ${token}` } })).text();
        assert.match(txt, /\[0:04\] Елена: Система тендеров будет готова 15 марта\./);
        assert.match(txt, /\[0:09\] Я: Понял, спасибо\./);

        // Страница записи: без комментариев.
        await page.evaluate(async () => { const p = '/app/src/workspace.js'; (await import(p)).open({ type: 'page', id: 'mpage' }); });
        const editor = page.frameLocator('iframe.editor-frame');
        await expect(editor.locator('.title')).toHaveText('Тендеры и сроки');
        await expect(editor.locator('#discussion')).toBeHidden();

        // Упоминание в общем пространстве — предупреждение; согласились — доступ и комментарии.
        await api('/v1/w/pages/tpage', { spaceId: 'team', title: 'Проект', content: JSON.stringify({ blocks: [] }) });
        await page.evaluate(async () => { const p = '/app/src/store.js'; await (await import(p)).reload(); });
        const mention = page.evaluate(async () => { const p = '/app/src/meetings.js'; await (await import(p)).grantMentionedMeetings('tpage', '<a href="#page:mpage">Запись</a>'); });
        const dialog = page.locator('.modal-head', { hasText: 'Открыть запись' });
        await expect(dialog).toContainText('участникам «Команда»');
        await expect(page.locator('.modal-body')).toContainText('станет общедоступной');
        await page.getByRole('button', { name: 'Открыть доступ' }).click();
        await mention;
        const ok = await raw('/v1/w/pages/mpage/comments', { text: 'Вопрос по тендерам' });
        assert.equal(ok.status, 200);
        assert.equal((await api('/v1/w/bootstrap')).meeting.find((m: any) => m.id === 'm1').commentable, true);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
        server.close();
    }
});
