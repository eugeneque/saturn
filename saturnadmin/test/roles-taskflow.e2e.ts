import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-roles-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const SHOTS = process.env.SHOTS_DIR;

test('роли проекта: создание и участники, роли этапов и переходов в таскфлоу, «Взять в работу»', { timeout: 120_000 }, async () => {
    const server = createApp();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const user = (id: string, email: string, name: string) => {
            run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, name, Date.now(), Date.now());
            run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
            return createSession('app', id, '', 'web');
        };
        const arch = user('arch', 'arch@test.local', 'Анна'), dev = user('dev', 'dev@test.local', 'Иван'), qa = user('qa', 'qa@test.local', 'Пётр');
        const api = async (path: string, body?: object, token = arch) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        const project = async () => (await api('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'fw');
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Прибор', type: 'team' } });
        for (const [token, email] of [[dev, 'dev@test.local'], [qa, 'qa@test.local']]) {
            await api('/v1/w/invites', { spaceId: 'team', email });
            const inv = (await api('/v1/w/invites', undefined, token)).invitations[0];
            await api(`/v1/w/invites/${inv.id}/respond`, { action: 'accept' }, token);
        }
        await api('/v1/w/records', { kind: 'folder', id: 'fw', data: { name: 'Прошивка', type: 'project', code: 'FW', spaceId: 'team',
            statuses: [{ id: 'qa_test', name: 'Тестирование', color: '#8F80FF', cat: 'active' }],
            workflows: [{ id: 'wdev', name: 'Разработка', initial: 'todo', statuses: ['todo', 'progress', 'qa_test', 'done'],
                transitions: { todo: ['progress'], progress: ['qa_test'], qa_test: ['done', 'progress'] } }],
            typeConfig: { task: { required: [], workflow: 'wdev' } } } });

        const open = async (token: string, hash: string) => {
            const meFull = await api('/v1/me', undefined, token);
            const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
            await context.addInitScript(({ token, meFull }) => {
                localStorage.setItem('saturn.token', JSON.stringify(token));
                localStorage.setItem('saturn.me', JSON.stringify(meFull));
                localStorage.setItem('saturn.tasks.view', 'standard');
            }, { token, meFull });
            const page = await context.newPage();
            const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
            await page.goto(origin + '/app/#' + hash);
            return { page, errors };
        };

        // Архитектор: роль «Тестировщики» с участником Петром.
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        const a = await open(arch, '/tasks/fw');
        const page = a.page;
        await expect(page.locator('.task-split')).toBeVisible();
        await page.evaluate(async (path) => { const m = await import(path); m.projectSettings('fw', 'roles'); }, '/app/src/spacesettings.js');
        const settings = page.locator('.folder-settings-page');
        await settings.getByRole('button', { name: '+ Тестировщики' }).click();
        const card = settings.locator('.role-card');
        await expect(card).toHaveCount(1);
        await card.getByRole('button', { name: 'Участник' }).click();
        await page.locator('.pop .mi', { hasText: 'Пётр' }).click();
        await expect(card.locator('.role-member')).toContainText('Пётр');
        await settings.getByRole('button', { name: 'Сохранить', exact: true }).click();
        await expect(settings.getByText('Все изменения сохранены')).toBeVisible();
        await expect.poll(async () => (await project()).roles?.[0]?.members).toEqual(['qa']);
        const roleId = (await project()).roles[0].id;
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'roles-1-settings.png') });

        // Таскфлоу: этап «Тестирование» — роль тестировщиков; переход «Тестирование → Готово» — только они.
        await settings.locator('.cfg-nav-item', { hasText: 'Таскфлоу' }).click();
        await settings.locator('.wf-card-toggle').click();
        const editor = page.locator('.wf-editor');
        await editor.locator('.wf-node[data-node="qa_test"] .wf-node-text').click();
        await editor.locator('.wf-inspector .role-toggle', { hasText: 'Тестировщики' }).click();
        await expect(editor.locator('.wf-node[data-node="qa_test"] .wf-node-roles')).toContainText('Тестировщики');
        await editor.locator('.wf-edge').filter({ has: page.locator('title', { hasText: 'Тестирование → Выполнено' }) }).dispatchEvent('pointerdown');
        await expect(editor.locator('.wf-inspector')).toContainText('Кто выполняет переход');
        await editor.locator('.wf-inspector .role-toggle', { hasText: 'Тестировщики' }).click();
        await expect(editor.locator('.wf-edge-roles')).toHaveText('Тестировщики');
        if (SHOTS) await page.screenshot({ path: join(SHOTS, 'roles-2-taskflow.png') });
        await editor.getByRole('button', { name: 'Сохранить таскфлоу' }).click();
        await expect.poll(async () => (await project()).workflows[0].stageRoles).toEqual({ qa_test: [roleId] });
        assert.deepEqual((await project()).workflows[0].transitionRoles, { qa_test: { done: [roleId] } });
        assert.deepEqual(a.errors, []);

        // Разработчик отправляет задачу на тестирование — исполнитель снимается, задача в очереди тестировщиков.
        let t = (await api('/v1/w/records', { kind: 'task', id: 'fw1', data: { spaceId: 'team', projectId: 'fw', title: 'Протокол обмена', type: 'task', assignee: 'dev', status: 'progress' } }, dev));
        t = await api('/v1/w/records', { kind: 'task', id: 'fw1', data: { ...t, status: 'qa_test' } }, dev);
        assert.equal(t.assignee, null);

        // Разработчик видит «Готово» выключенным — переход выполняют тестировщики.
        const d = await open(dev, '/tasks/fw');
        await expect(d.page.locator('.task-drawer')).toContainText('Протокол обмена');
        await d.page.locator('.task-status-btn').click();
        const doneItem = d.page.locator('.pop .mi', { hasText: 'Выполнено' });
        await expect(doneItem).toBeDisabled();
        await expect(doneItem).toContainText('Тестировщики');
        await expect(d.page.locator('.tp-stage-roles').getByRole('button', { name: 'Взять в работу' })).toHaveCount(0);

        // Тестировщик: фильтр «Ждут мою роль», «Взять в работу» и закрытие задачи.
        const q = await open(qa, '/tasks/fw');
        await q.page.getByRole('button', { name: 'Исполнитель' }).click();
        await q.page.locator('.pop .mi', { hasText: 'Ждут мою роль' }).click();
        await expect(q.page.locator('.task-list-count')).toHaveText('1');
        const stage = q.page.locator('.tp-stage-roles');
        await expect(stage).toContainText('Тестировщики');
        if (SHOTS) await q.page.screenshot({ path: join(SHOTS, 'roles-3-take.png') });
        await stage.getByRole('button', { name: 'Взять в работу' }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task.find((x: any) => x.id === 'fw1')?.assignee).toBe('qa');
        await expect(stage.getByRole('button', { name: 'Взять в работу' })).toHaveCount(0);
        await q.page.locator('.task-status-btn').click();
        await q.page.locator('.pop .mi', { hasText: 'Выполнено' }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task.find((x: any) => x.id === 'fw1')?.done).toBe(true);
        assert.deepEqual([...d.errors, ...q.errors], []);
    } finally {
        await browser.close();
        server.close();
    }
});
