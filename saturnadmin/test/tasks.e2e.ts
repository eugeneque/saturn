import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-tasks-'));
process.env.WEB_DIR = resolve('../saturnweb');
delete process.env.SMTP_URL;
const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');

test('задачи как сущности: канбан командного пространства, drawer, конвертация', { timeout: 90_000 }, async () => {
    const server = createApp();
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        run('INSERT INTO users(id, email, created_at, onboarded_at) VALUES(?, ?, ?, ?)', 'tasks', 'tasks@test.local', Date.now(), Date.now());
        run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", 'tasks', Date.now());
        const token = createSession('app', 'tasks', '', 'web');
        const api = async (path: string, body?: object) => {
            const res = await fetch(origin + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const json = await res.json(); assert.ok(res.ok, JSON.stringify(json)); return json;
        };
        const me = (await api('/v1/me')).user;
        const meFull = await api('/v1/me');
        // Командное пространство — единственное, поэтому активно сразу.
        await api('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Команда', type: 'team' } });
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'team' } });
        await api('/v1/w/records', { kind: 'folder', id: 'project', data: { name: 'Проект', type: 'project', code: 'TEST', spaceId: 'team' } });
        await api('/v1/w/records', { kind: 'widget', id: 'wt-tasks', data: { kind: 'tasks', span: 2, config: 'color' }, sort: 0 });
        await api('/v1/w/pages/shopping', { spaceId: 'team', title: 'Покупки', content: JSON.stringify({ blocks: [
            { id: 'l1', type: 'list', data: { style: 'checklist', items: [{ content: 'Хлеб из чек-листа', meta: { checked: false }, items: [] }] } },
        ] }) });
        const context = await browser.newContext();
        await context.addInitScript(({ token, meFull }) => {
            localStorage.setItem('saturn.token', JSON.stringify(token));
            localStorage.setItem('saturn.me', JSON.stringify(meFull));
        }, { token, meFull });
        const page = await context.newPage();
        const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
        await page.goto(origin + '/app/#/tasks/project');

        await expect(page.locator('.task-split')).toBeVisible();
        await expect(page.locator('.tabbar .tabs')).toHaveCount(0);
        await page.getByRole('button', { name: 'Доска', exact: true }).click();
        // Колонки доски повторяют путь задачи; невыполненные и отклонённые — в «Закрыты».
        await expect(page.locator('.board-col')).toHaveCount(5);
        await expect(page.locator('.board-col-t')).toHaveText(['К выполнению', 'В работе', 'Ошибки', 'Выполнено', 'Закрыты']);

        // Добавление задачи через композер: карточка в первой колонке, запись persist-ится.
        const composer = page.getByPlaceholder('Новая задача…');
        await composer.fill('Купить молоко');
        await composer.press('Enter');
        const card = page.locator('.board-card', { hasText: 'Купить молоко' });
        await expect(card).toHaveCount(1);
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task?.length ?? 0).toBe(1);
        assert.equal((await api('/v1/w/bootstrap')).task[0].title, 'Купить молоко');
        assert.equal((await api('/v1/w/bootstrap')).task[0].status, 'todo');

        // Клик по карточке открывает drawer деталей.
        await card.click();
        const drawer = page.locator('.task-drawer');
        await expect(drawer).toBeVisible();

        // Приоритет через drawer (меню рендерится в .pop вне drawer).
        await drawer.getByRole('button', { name: 'Без приоритета' }).click();
        await page.locator('.pop').getByRole('button', { name: 'Высокий', exact: true }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task[0].priority).toBe('high');
        await expect(card.locator('.task-chip', { hasText: 'Высокий' })).toHaveCount(1);

        // Исполнитель: «Никто» → участники пространства (владелец).
        await drawer.getByRole('button', { name: /Никто/ }).click();
        await page.locator('.pop').getByRole('button', { name: /tasks@test\.local/ }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task[0].assignee).toBe(me.id);

        // Статус через сегмент: карточка переезжает в «В работе».
        // Из очереди статус меняется только кнопкой «Взять в работу».
        await expect(drawer.getByRole('button', { name: 'Выполнено', exact: true })).toHaveCount(0);
        await drawer.getByRole('button', { name: 'Взять в работу', exact: true }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task[0].status).toBe('progress');
        await expect(page.locator('.board-col', { hasText: 'В работе' }).locator('.board-card', { hasText: 'Купить молоко' })).toHaveCount(1);
        await expect(drawer.getByRole('button', { name: 'Ошибки', exact: true })).toHaveCount(1);
        await expect(drawer.getByRole('button', { name: 'Не выполнено', exact: true })).toHaveCount(1);
        await expect(drawer.getByRole('button', { name: 'Отклонено', exact: true })).toHaveCount(1);

        // «Подробности задачи»: путь задачи, комментарий и файл — с автором, события ведёт сервер.
        const details = drawer.getByLabel('Подробности задачи');
        await expect(details.locator('.task-event-title')).toHaveText(['Взято в работу', /Назначен исполнитель/, 'Создана задача']);
        await details.getByLabel('Комментарий к задаче').fill('Молоко 3,2%');
        await details.getByRole('button', { name: 'Отправить' }).click();
        await expect(details.locator('.task-event').first()).toContainText('Добавлен комментарий');
        await expect(details.locator('.task-event-quote')).toHaveText('Молоко 3,2%');
        await details.getByLabel('Файл к задаче').setInputFiles({ name: 'чек.txt', mimeType: 'text/plain', buffer: Buffer.from('молоко') });
        await expect(details.locator('.task-event').first()).toContainText('Добавлен файл');
        await expect(details.locator('.task-file')).toContainText('чек.txt');
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task[0].history.map((e: any) => e.type).join()).toBe('created,assignee,status,comment,file');
        const tracked = (await api('/v1/w/bootstrap')).task[0];
        assert.equal(tracked.comments[0].by.id, me.id);
        assert.equal(tracked.history[2].to, 'progress');
        // Подделать историю или чужой комментарий клиентом нельзя.
        await api('/v1/w/records', { kind: 'task', id: tracked.id, data: { ...tracked, history: [], comments: [{ ...tracked.comments[0], text: 'подмена' }] } });
        const kept = (await api('/v1/w/bootstrap')).task[0];
        assert.equal(kept.history.length, 5);
        assert.equal(kept.comments[0].text, 'Молоко 3,2%');

        // Подзадача и тег сохраняются на сервере; прогресс 0/1 виден на карточке.
        await drawer.getByPlaceholder('Добавить подзадачу…').fill('Взять бутылку');
        await drawer.getByPlaceholder('Добавить подзадачу…').press('Enter');
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task[0].subtasks.length).toBe(1);
        await expect(card.locator('.board-foot')).toContainText('0/1');
        await drawer.getByPlaceholder('Добавить тег…').fill('Продукты');
        await drawer.getByPlaceholder('Добавить тег…').press('Enter');
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task[0].tags.join()).toBe('Продукты');
        await expect(card.locator('.tag-chip', { hasText: 'Продукты' })).toHaveCount(1);
        await drawer.getByTitle('Закрыть').click();
        await expect(drawer).toHaveCount(0);

        const search = page.getByRole('combobox', { name: 'Поиск задач' });
        await search.fill('молоко #проду');
        await expect(page.getByRole('option')).toHaveCount(1);
        await search.press('Enter');
        await expect(drawer).toBeVisible();
        await drawer.getByTitle('Закрыть').click();
        await page.getByRole('button', { name: 'Стандартный', exact: true }).click();
        await expect(page.locator('.task-list-item')).toHaveCount(1);
        await expect(page.locator('.task-detail-inline')).toBeVisible();
        await search.fill('#несуществующий');
        await expect(page.getByRole('option')).toHaveCount(0);
        await expect(page.locator('.task-list-item')).toHaveCount(0);
        await page.getByTitle('Очистить поиск').click();
        await page.getByLabel('Созданы по').fill('2000-01-01');
        await expect(page.locator('.task-list-item')).toHaveCount(0);
        await page.getByTitle('Сбросить даты').click();
        await expect(page.locator('.task-list-item')).toHaveCount(1);
        await page.getByRole('button', { name: 'Календарь', exact: true }).click();
        await expect(page.locator('.task-calendar-day')).toHaveCount(42);
        await expect(page.locator('.calendar-undated')).toContainText('Купить молоко');
        await page.locator('.calendar-undated .calendar-task').click();
        await expect(drawer).toBeVisible();
        await drawer.getByRole('button', { name: 'Не установлен', exact: true }).click();
        await page.locator('.pop').getByRole('button', { name: 'Сегодня', exact: true }).click();
        await drawer.getByTitle('Закрыть').click();
        await expect(page.locator('.task-calendar-day.today')).toContainText('Купить молоко');
        await page.getByRole('button', { name: 'Доска', exact: true }).click();
        // Конвертация в страницу: задача закрывается, открывается новая страница.
        await card.click();
        await drawer.getByRole('button', { name: 'Превратить в страницу' }).click();
        await expect(page).toHaveURL(/#\/page\//);
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task?.length ?? 0).toBe(0);
        const boot1 = await api('/v1/w/bootstrap');
        assert.equal(boot1.pages.filter((p: any) => p.title === 'Купить молоко').length, 1);

        // Вторая задача; «Выполнено» — сворачиваемая колонка, по умолчанию скрыта.
        await page.goto(origin + '/app/#/tasks/project');
        await page.getByRole('button', { name: 'Доска', exact: true }).click();
        await composer.fill('Позвонить маме');
        await composer.press('Enter');
        const card2 = page.locator('.board-card', { hasText: 'Позвонить маме' });
        await expect(card2).toHaveCount(1);
        await card2.click();
        await drawer.getByRole('button', { name: 'Взять в работу', exact: true }).click();
        await drawer.getByRole('button', { name: 'Выполнено', exact: true }).click();
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task.find((t: any) => t.title === 'Позвонить маме')?.status).toBe('done');
        await drawer.getByTitle('Закрыть').click();
        await expect(drawer).toHaveCount(0);
        const doneCol = page.locator('.board-col', { hasText: 'Выполнено' });
        await expect(doneCol.locator('.board-card')).toHaveCount(0);
        await doneCol.getByTitle('Развернуть').click();
        await expect(doneCol.locator('.board-card', { hasText: 'Позвонить маме' })).toHaveCount(1);

        // Шаблон при создании заполняет описание, теги, подзадачи и приоритет «по форме».
        await page.getByTitle('Шаблон описания').click();
        await page.locator('.pop').getByRole('button', { name: 'Ошибка', exact: true }).click();
        await composer.fill('Падает вход');
        await composer.press('Enter');
        await expect.poll(async () => (await api('/v1/w/bootstrap')).task.find((t: any) => t.title === 'Падает вход')?.subtasks.length).toBe(3);
        const bug = (await api('/v1/w/bootstrap')).task.find((t: any) => t.title === 'Падает вход');
        assert.match(bug.notes, /Как воспроизвести/);
        assert.deepEqual(bug.tags, ['ошибка']);
        assert.equal(bug.priority, 'high');
        await expect(page.getByTitle('Шаблон описания')).toHaveText('Шаблон');

        // Раздела «Задачи» на уровне пространства нет — задачи открываются из проекта.
        await api('/v1/w/records', { kind: 'space', id: 'personal', data: { name: 'Личное', type: 'personal' } });
        await api('/v1/w/records', { kind: 'setting', id: 'space.active', data: { value: 'personal' } });
        await page.goto(origin + '/app/#/tasks');
        await page.reload();
        await expect(page.locator('.nav-row', { hasText: 'Задачи' })).toHaveCount(0);
        await expect(page.locator('.space-card')).toContainText('Личное');
        // Переключатель возвращает на командное пространство.
        await page.locator('.space-card').click();
        await page.locator('.pop').getByRole('button', { name: /Команда/ }).click();
        await expect(page.locator('.space-card')).toContainText('Команда');

        // Виджет «Задачи» на дашборде показывает активные и ведёт в раздел.
        await page.goto(origin + '/app/#/dashboard');
        const widget = page.locator('.home-widget-slot', { hasText: 'Задачи' });
        await expect(widget).toHaveCount(1);
        await expect(widget.locator('.wt-task', { hasText: 'Хлеб из чек-листа' })).toHaveCount(1);
        await widget.getByRole('button', { name: 'Все', exact: true }).click();
        await expect(page).toHaveURL(/#\/tasks/);

        assert.deepEqual(errors, []);
    } finally { await browser.close(); await new Promise<void>(r => server.close(() => r())); }
});
