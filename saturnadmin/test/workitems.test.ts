import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'saturn-workitems-'));
process.env.ADMIN_EMAILS = 'owner@saturn.test';
delete process.env.SMTP_URL;

const { createApp } = await import('../src/app.ts');
const { run } = await import('../src/db.ts');
const { createSession } = await import('../src/auth.ts');
const { signBody } = await import('../src/workitems.ts');

const server = createApp();
let base = '';
let owner = '', dev = '', mod = '';

async function call(path: string, body?: object, auth = owner) {
    const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json();
    if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
    return data;
}
const put = (id: string, data: object, auth = owner) => call('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', projectId: 'meter', ...data } }, auth);
const task = async (id: string, auth = owner) => (await call('/v1/w/bootstrap', undefined, auth)).task.find((t: any) => t.id === id);

function signup(id: string, email: string, name: string) {
    run('INSERT INTO users(id, email, name, created_at, onboarded_at) VALUES(?, ?, ?, ?, ?)', id, email, name, Date.now(), Date.now());
    run("INSERT INTO beta_requests(user_id, status, created_at) VALUES(?, 'approved', ?)", id, Date.now());
    return createSession('app', id, '', 'web');
}

before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => ((base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r())));
    owner = signup('owner', 'owner@saturn.test', 'Анна Архитектор');
    dev = signup('dev', 'ivan@saturn.test', 'Иван Разработчик');
    mod = signup('mod', 'olga@saturn.test', 'Ольга Модератор');
    await call('/v1/w/records', { kind: 'space', id: 'team', data: { name: 'Миртек', type: 'team' } });
    await call('/v1/w/records', { kind: 'folder', id: 'meter', data: { spaceId: 'team', parentId: null, name: 'Счётчик', type: 'project', code: 'MTR' } });
    await call('/v1/w/records', { kind: 'folder', id: 'other', data: { spaceId: 'team', parentId: null, name: 'Модем', type: 'project', code: 'MDM' } });
    for (const [token, email] of [[dev, 'ivan@saturn.test'], [mod, 'olga@saturn.test']]) {
        await call('/v1/w/invites', { spaceId: 'team', email });
        const invite = (await call('/v1/w/invites', undefined, token)).invitations[0];
        await call(`/v1/w/invites/${invite.id}/respond`, { action: 'accept' }, token);
    }
    await call('/v1/w/spaces/team/role', { userId: 'mod', role: 'moderator' });
});
after(() => server.close());

test('настройки проекта: типы, поля, версии и правила меняют только Архитектор и Модераторы', async () => {
    const project = { spaceId: 'team', parentId: null, name: 'Счётчик', type: 'project', code: 'MTR',
        types: ['task', 'requirement', 'defect', 'testrun'],
        fields: [
            { id: 'ext', name: 'Внешний идентификатор', kind: 'text', required: true, types: ['requirement'] },
            { id: 'variant', name: 'Вариант исполнения', kind: 'list', options: ['RS-485', 'PLC'] },
            { id: 'weight', name: 'Вес', kind: 'number' },
            { id: 'owner', name: 'Ответственный', kind: 'user' },
        ],
        typeConfig: { defect: { required: ['versionId'] } },
        versions: [{ id: 'v1', name: '1.0', date: Date.now() + 864e5, status: 'open' }, { id: 'v0', name: '0.9', status: 'closed' }],
        categories: [{ id: 'metro', name: 'Метрология' }],
        attributes: { customer: 'Россети', variant: 'Однофазный', standards: ['ГОСТ 31818.11', 'ГОСТ 31819.21', 'ГОСТ 31818.11'] },
        rules: { statusOwnerOnly: true, approveModerators: true, restrictedTypes: ['requirement'] } };
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'meter', data: project }, dev), { status: 403 });
    const saved = await call('/v1/w/records', { kind: 'folder', id: 'meter', data: project }, mod);
    assert.deepEqual(saved.attributes.standards, ['ГОСТ 31818.11', 'ГОСТ 31819.21']);
    // Участник с правом записи меняет то, что не относится к настройкам (например, обложку).
    await call('/v1/w/records', { kind: 'folder', id: 'meter', data: { ...saved, cover: { kind: 'color' } } }, dev);
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'meter', data: { ...saved, fields: [{ id: 'x', name: 'X', kind: 'list', options: [] }] } }), { status: 400 });
});

test('типы, жизненный цикл, обязательные и собственные поля', async () => {
    // Требования создают только Модераторы; у требования обязателен внешний идентификатор.
    await assert.rejects(put('r1', { title: 'Точность 1.0', type: 'requirement' }, dev), { status: 403 });
    await assert.rejects(put('r1', { title: 'Точность 1.0', type: 'requirement' }, mod), /Внешний идентификатор/);
    const r1 = await put('r1', { title: 'Точность 1.0', type: 'requirement', fields: { ext: 'REQ-001', variant: 'PLC', weight: '2.5', junk: 1 } }, mod);
    assert.equal(r1.status, 'draft');
    assert.deepEqual(r1.fields, { ext: 'REQ-001', variant: 'PLC', weight: 2.5 });
    await assert.rejects(put('r1', { title: 'Точность 1.0', type: 'requirement', fields: { ext: 'REQ-001', variant: 'Wi-Fi' } }, mod), /не входит в список/);
    await assert.rejects(put('r1', { title: 'Точность 1.0', type: 'requirement', fields: { ext: '' } }, mod), /Внешний идентификатор/);
    await assert.rejects(put('r1', { title: 'x', type: 'release' }, mod), /не используется/);

    // Дефект без версии не сохраняется; в закрытую версию — тоже.
    await assert.rejects(put('d1', { title: 'Сбой RTC', type: 'defect' }, dev), /Версия/);
    await assert.rejects(put('d1', { title: 'Сбой RTC', type: 'defect', versionId: 'v0' }, dev), /закрыта/);
    const d1 = await put('d1', { title: 'Сбой RTC', type: 'defect', versionId: 'v1', assignee: 'dev', categoryId: 'metro' }, dev);
    assert.equal(d1.status, 'new');

    // Переходы строго по циклу; статус меняет только исполнитель; закрывают Модераторы.
    await assert.rejects(put('d1', { ...d1, status: 'verified' }, dev), /переход/);
    const before = await task('d1', dev);
    await call('/v1/w/records', { kind: 'task', id: 'd1', data: { ...before, status: 'progress' } }, dev);
    let d = await task('d1', dev);
    await call('/v1/w/records', { kind: 'task', id: 'd1', data: { ...d, status: 'fixed' } }, dev);
    d = await task('d1', dev);
    await call('/v1/w/records', { kind: 'task', id: 'd1', data: { ...d, status: 'verified' } }, dev).then(() => assert.fail('исполнитель не подтверждает'), (e) => assert.match(e.message, /Подтверждают/));
    await call('/v1/w/records', { kind: 'task', id: 'd1', data: { ...d, status: 'verified' } }, mod);
    d = await task('d1', dev);
    assert.equal(d.status, 'verified');
    assert.equal(d.done, true);

    // Обычная задача: чужой статус менять нельзя (правило владельца), исполнитель — может.
    const t = await put('t1', { title: 'Разметка платы', assignee: 'mod' }, owner);
    await assert.rejects(call('/v1/w/records', { kind: 'task', id: 't1', data: { ...t, status: 'progress' } }, dev), /исполнитель/);
});

test('иерархия, связи между проектами и история по каждому полю', async () => {
    const parent = await put('p1', { title: 'Требования заказчика', fields: {} });
    const child = await put('c1', { title: 'Технические требования', parentId: 'p1' });
    assert.equal(child.parentId, 'p1');
    await assert.rejects(put('p1', { ...parent, parentId: 'c1' }), /потомка/);
    await assert.rejects(put('c1', { ...child, parentId: 'missing' }), /Родительский/);

    // Связь с элементом другого проекта (общее требование для двух изделий).
    await call('/v1/w/records', { kind: 'task', id: 'm1', data: { title: 'Общий протокол', spaceId: 'team', projectId: 'other' } });
    const linked = await put('c1', { ...child, relations: [{ type: 'relates', to: 'm1' }, { type: 'blocks', to: 'p1' }, { type: 'relates', to: 'm1' }] });
    assert.deepEqual(linked.relations, [{ type: 'relates', to: 'm1' }, { type: 'blocks', to: 'p1' }]);
    await assert.rejects(put('c1', { ...linked, relations: [{ type: 'causes', to: 'p1' }] }), /тип связи/);
    await assert.rejects(put('c1', { ...linked, relations: [{ type: 'relates', to: 'c1' }] }), /самим собой/);

    const edited = await put('c1', { ...linked, title: 'ТТ: точность', notes: 'Критерий приёмки: класс 1', fields: { weight: 3 }, start: Date.now() });
    const fields = edited.history.filter((e: any) => e.type === 'field').map((e: any) => e.field);
    assert.ok(fields.includes('title') && fields.includes('notes') && fields.includes('relations') && fields.includes('fields.weight') && fields.includes('start'), fields.join());
    const title = edited.history.find((e: any) => e.field === 'title');
    assert.deepEqual([title.from, title.to, title.by.id], ['Технические требования', 'ТТ: точность', 'owner']);
});

test('упоминания и назначения приходят во «Входящие»', async () => {
    const t = await put('n1', { title: 'Проверить пломбу' });
    await put('n1', { ...t, assignee: 'dev', comments: [{ id: 'c1', text: '@ivan посмотри, пожалуйста. @Ольга тоже' }] });
    const forDev = (await call('/v1/w/notifications', undefined, dev)).notifications.filter((n: any) => n.taskId === 'n1').map((n: any) => n.kind).sort();
    assert.deepEqual(forDev, ['task.assigned', 'task.mention']);
    const forMod = (await call('/v1/w/notifications', undefined, mod)).notifications.filter((n: any) => n.taskId === 'n1');
    assert.equal(forMod[0].kind, 'task.mention');
    assert.equal(forMod[0].taskKey, 'MTR-' + (await task('n1')).number);
    await call('/v1/w/notifications/read', { ids: [forMod[0].id] }, mod);
    assert.equal((await call('/v1/w/notifications', undefined, mod)).notifications.find((n: any) => n.id === forMod[0].id).read, true);
});

test('вебхуки: подписанные события о задачах и проверка доставки', async () => {
    const got: { headers: any; body: string }[] = [];
    const hook = createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { got.push({ headers: req.headers, body: b }); res.end('ok'); }); });
    await new Promise<void>((r) => hook.listen(0, '127.0.0.1', () => r()));
    const url = `http://127.0.0.1:${(hook.address() as AddressInfo).port}/saturn`;
    const p = (await call('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'meter');
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'meter', data: { ...p, webhooks: [{ id: 'h', url: 'ftp://x' }] } }), /http/);
    await call('/v1/w/records', { kind: 'folder', id: 'meter', data: { ...p, webhooks: [{ id: 'ci', url, secret: 's3cret', events: ['task.created', 'task.status'] }] } });
    assert.deepEqual(await call('/v1/w/projects/meter/webhooks/test', { hookId: 'ci' }), { status: 200 });
    await assert.rejects(call('/v1/w/projects/meter/webhooks/test', { hookId: 'ci' }, dev), { status: 403 });
    const t = await put('w1', { title: 'Сборка 512' });
    await put('w1', { ...t, status: 'progress' });
    for (let i = 0; i < 50 && got.length < 3; i++) await new Promise((r) => setTimeout(r, 20));
    hook.close();
    assert.deepEqual(got.map((g) => g.headers['x-saturn-event']), ['ping', 'task.created', 'task.status']);
    const last = got[2];
    assert.equal(last.headers['x-saturn-signature'], signBody('s3cret', last.body));
    assert.equal(JSON.parse(last.body).to, 'progress');
    assert.equal((await call('/v1/w/projects/meter/webhooks/log')).log.length, 3);
});

test('редактировать элемент может только его автор', async () => {
    await call('/v1/w/records', { kind: 'folder', id: 'edits', data: { spaceId: 'team', parentId: null, name: 'Авторство', type: 'project', code: 'EDT', rules: { editCreatorOnly: true } } });
    const p0 = (await call('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'edits');
    // Участник без роли не меняет правила проекта.
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'edits', data: { ...p0, rules: { editCreatorOnly: false } } }, dev), { status: 403 });
    const putE = (id: string, data: object, auth = owner) => call('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', projectId: 'edits', ...data } }, auth);
    const a1 = await putE('a1', { title: 'Чужая задача' });
    // Не автор не правит элемент: ни поле, ни статус, ни комментарий.
    await assert.rejects(putE('a1', { ...a1, title: 'Взлом' }, dev), /автор/);
    await assert.rejects(putE('a1', { ...a1, status: 'progress' }, dev), /автор/);
    await assert.rejects(putE('a1', { ...a1, comments: [{ id: 'k1', text: 'привет' }] }, dev), /автор/);
    // Автор правит свой элемент.
    assert.equal((await putE('a1', { ...a1, title: 'Переименовано автором' })).title, 'Переименовано автором');
    // Модератор — исключение из правила.
    await putE('a1', { ...(await task('a1', mod)), assignee: 'dev' }, mod);
    // Участник правит элемент, который создал сам.
    const own = await putE('a2', { title: 'Своя задача' }, dev);
    await putE('a2', { ...own, title: 'Своя задача +' }, dev);
    // Правило выключили — чужие правки снова возможны.
    const p = (await call('/v1/w/bootstrap')).folder.find((f: any) => f.id === 'edits');
    await call('/v1/w/records', { kind: 'folder', id: 'edits', data: { ...p, rules: { editCreatorOnly: false } } }, mod);    await putE('a1', { ...(await task('a1')), title: 'Снова доступна' }, dev);
});

test('собственные статусы, пути, типы и шаблоны задач проекта', async () => {
    await call('/v1/w/records', { kind: 'folder', id: 'flow', data: { spaceId: 'team', parentId: null, name: 'Поток', type: 'project', code: 'FLW' } });
    const base = { spaceId: 'team', parentId: null, name: 'Поток', type: 'project', code: 'FLW' };
    const statuses = [{ id: 's_idea', name: 'Идея', color: '#4D7CDB', cat: 'queue' }, { id: 's_lab', name: 'В лаборатории', color: '#E0A21B', cat: 'active' }];
    const workflows = [{ id: 'w_lab', name: 'Лабораторный путь', statuses: ['s_idea', 's_lab', 'done', 'ghost'], initial: 's_idea',
        transitions: { s_idea: ['s_lab'], s_lab: ['done', 's_idea', 's_lab'] }, layout: { s_idea: { x: 10, y: 20 } } }];
    const customTypes = [{ id: 't_exp', name: 'Эксперимент', icon: 'cpu', color: '#30A46C', workflow: 'w_lab' }];
    const templates = [{ id: 'tp_meas', name: 'Замер', type: 't_exp', title: 'Замер точности', notes: 'Условия:', priority: 'high', tags: ['замер'], values: { temp: 23 } }];
    const fields = [{ id: 'temp', name: 'Температура', kind: 'number', templates: ['tp_meas'] }];
    // Тип без существующего пути не сохраняется; участник без роли не меняет настройки.
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'flow', data: { ...base, customTypes: [{ ...customTypes[0], workflow: 'nope' }] } }), /путь статусов/);
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'flow', data: { ...base, statuses, workflows, customTypes, templates, fields } }, dev), { status: 403 });
    const p = await call('/v1/w/records', { kind: 'folder', id: 'flow', data: { ...base, statuses, workflows, customTypes, templates, fields,
        typeConfig: { defect: { required: [], workflow: 'w_lab' } } } }, mod);
    // Несуществующие статусы и петли отбрасываются, раскладка сохраняется.
    assert.deepEqual(p.workflows[0].statuses, ['s_idea', 's_lab', 'done']);
    assert.deepEqual(p.workflows[0].transitions, { s_idea: ['s_lab'], s_lab: ['done', 's_idea'] });
    assert.deepEqual(p.workflows[0].layout, { s_idea: { x: 10, y: 20 } });

    const put2 = (id: string, data: object, auth = owner) => call('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', projectId: 'flow', ...data } }, auth);
    // Элемент собственного типа стартует с начального статуса пути; поле шаблона видно только с шаблоном.
    const e1 = await put2('e1', { title: 'Замер', type: 't_exp', templateId: 'tp_meas', fields: { temp: '21' } }, dev);
    assert.equal(e1.status, 's_idea');
    assert.equal(e1.done, false);
    assert.deepEqual(e1.fields, { temp: 21 });
    const plain = await put2('e2', { title: 'Без шаблона', type: 't_exp', fields: { temp: 5 } }, dev);
    assert.deepEqual(plain.fields, {});
    await assert.rejects(put2('e3', { title: 'x', type: 't_exp', templateId: 'missing' }, dev), /Шаблон не найден/);
    // Переходы — по стрелкам схемы.
    await assert.rejects(put2('e1', { ...e1, status: 'done' }, dev), /переход/);
    const lab = await put2('e1', { ...(await task('e1', dev)), status: 's_lab' }, dev);
    assert.equal(lab.status, 's_lab');
    const done = await put2('e1', { ...(await task('e1', dev)), status: 'done' }, dev);
    assert.equal(done.done, true);
    const t = await task('e1', dev);
    assert.ok(t.history.some((h: any) => h.type === 'status' && h.from === 's_idea' && h.to === 's_lab'));
    // Встроенному типу можно назначить собственный путь.
    const d = await put2('d9', { title: 'Дефект по новому пути', type: 'defect' }, dev);
    assert.equal(d.status, 's_idea');
    // Путь изменили — статус вне пути остаётся, пока элемент не переведут.
    await call('/v1/w/records', { kind: 'folder', id: 'flow', data: { ...p, workflows: [{ ...p.workflows[0], statuses: ['s_lab', 'done'], initial: 's_lab', transitions: { s_lab: ['done'] } }] } }, mod);
    const stale = await put2('d9', { ...(await task('d9', dev)), title: 'Переименован' }, dev);
    assert.equal(stale.status, 's_idea');
    assert.equal((await put2('d9', { ...(await task('d9', dev)), status: 'done' }, dev)).status, 'done');
});

test('иерархия типов: сборник → история → задача/ошибка → подзадача', async () => {
    // Свой тип проекта («Эксперимент») относится к обычному ярусу: входит в истории и включает подзадачи.
    const base = { spaceId: 'team', parentId: null, name: 'Дерево', type: 'project', code: 'TRR' };
    await call('/v1/w/records', { kind: 'folder', id: 'tree', data: { ...base,
        workflows: [{ id: 'w_own', name: 'Свой путь', statuses: ['todo', 'done'], initial: 'todo', transitions: { todo: ['done'] }, layout: {} }],
        customTypes: [{ id: 't_own', name: 'Эксперимент', icon: 'cpu', color: '#30A46C', workflow: 'w_own' }] } });
    const putT = (id: string, data: object, auth = owner) => call('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', projectId: 'tree', ...data } }, auth);

    const epic = await putT('ep1', { title: 'Версия 2.0', type: 'epic' });
    assert.equal(epic.status, 'planned');
    const story = await putT('st1', { title: 'Обмен с ЦОД', type: 'story', parentId: 'ep1' });
    assert.equal(story.parentId, 'ep1');
    const tk = await putT('tk1', { title: 'Протокол обмена', parentId: 'st1' });
    const bug = await putT('bg1', { title: 'Падение при опросе', type: 'defect', parentId: 'st1' });
    assert.equal(bug.status, 'new');
    const own = await putT('ow1', { title: 'Замер точности', type: 't_own', parentId: 'st1' });
    const sub = await putT('sb1', { title: 'Схема подключения', type: 'subtask', parentId: 'tk1' });
    assert.equal(sub.parentId, 'tk1');
    assert.equal(sub.status, 'todo');
    await putT('sb2', { title: 'Логи опроса', type: 'subtask', parentId: 'bg1' });
    await putT('sb3', { title: 'Повтор замера', type: 'subtask', parentId: 'ow1' });

    // Нарушения иерархии: обычный тип сразу в сборник, история не в сборнике, подзадача не в обычном типе.
    await assert.rejects(putT('tk2', { title: 'Сразу в сборник', parentId: 'ep1' }), /Сборник включает истории/);
    await assert.rejects(putT('st2', { title: 'История в задаче', type: 'story', parentId: 'tk1' }), /История входит в сборник/);
    await assert.rejects(putT('sb4', { title: 'Подзадача истории', type: 'subtask', parentId: 'st1' }), /Подзадача входит в задачу или ошибку/);
    await assert.rejects(putT('ep2', { title: 'Сборник в истории', type: 'epic', parentId: 'st1' }), /Сборник не входит/);
    await assert.rejects(putT('sb5', { title: 'Подзадача подзадачи', type: 'subtask', parentId: 'sb1' }), /Подзадача входит в задачу или ошибку/);

    // Смена типа: существующие потомки должны укладываться в иерархию нового типа.
    await assert.rejects(putT('st1', { ...story, type: 'subtask' }), /не включает другие элементы/);
    await assert.rejects(putT('tk1', { ...tk, type: 'story' }), /Подзадача входит в задачу или ошибку/);
    const converted = await putT('ow1', { ...own, type: 'task' });
    assert.equal(converted.type, 'task');
    assert.equal((await task('sb3')).parentId, 'ow1');
});

test('роли проекта: этапы таскфлоу с ролями, переходы по ролям и «взять в работу»', async () => {
    const tester = signup('tester', 'petr@saturn.test', 'Пётр Тестировщик');
    await call('/v1/w/invites', { spaceId: 'team', email: 'petr@saturn.test' });
    const inv = (await call('/v1/w/invites', undefined, tester)).invitations[0];
    await call(`/v1/w/invites/${inv.id}/respond`, { action: 'accept' }, tester);
    const flow = {
        id: 'wdev', name: 'Разработка', initial: 'todo', statuses: ['todo', 'progress', 'qa_test', 'done'],
        transitions: { todo: ['progress'], progress: ['qa_test'], qa_test: ['done', 'progress'] },
        stageRoles: { progress: ['devs'], qa_test: ['qa', 'ghost'] },
        transitionRoles: { progress: { qa_test: ['devs'] }, qa_test: { done: ['qa'], progress: ['qa'] }, todo: { done: ['qa'] } },
    };
    const project = { spaceId: 'team', parentId: null, name: 'Прошивка', type: 'project', code: 'FW',
        roles: [{ id: 'devs', name: 'Разработчики', color: '#4D7CDB', members: ['dev', 'stranger'] }, { id: 'qa', name: 'Тестировщики', members: ['tester'] }],
        statuses: [{ id: 'qa_test', name: 'Тестирование', color: '#8F80FF', cat: 'active' }],
        workflows: [flow], typeConfig: { task: { required: [], workflow: 'wdev' } } };
    await call('/v1/w/records', { kind: 'folder', id: 'fw', data: { spaceId: 'team', parentId: null, name: 'Прошивка', type: 'project', code: 'FW' } });
    // Роли меняют только Архитектор и Модераторы.
    await assert.rejects(call('/v1/w/records', { kind: 'folder', id: 'fw', data: project }, dev), { status: 403 });
    const saved = await call('/v1/w/records', { kind: 'folder', id: 'fw', data: project }, mod);
    assert.deepEqual(saved.roles.map((r: any) => r.members), [['dev'], ['tester']], 'в роль входят только участники пространства');
    assert.deepEqual(saved.workflows[0].stageRoles, { progress: ['devs'], qa_test: ['qa'] }, 'несуществующая роль отброшена');
    assert.deepEqual(saved.workflows[0].transitionRoles, { progress: { qa_test: ['devs'] }, qa_test: { done: ['qa'], progress: ['qa'] } }, 'роли без стрелки отброшены');

    const putFw = (id: string, data: object, auth: string) => call('/v1/w/records', { kind: 'task', id, data: { spaceId: 'team', projectId: 'fw', ...data } }, auth);
    let t = await putFw('fw1', { title: 'Протокол обмена', type: 'task', assignee: 'dev' }, dev);
    t = await putFw('fw1', { ...t, status: 'progress' }, dev);
    // Тестировщик не отправляет задачу разработчиков на тест: стрелку выполняют разработчики.
    await assert.rejects(putFw('fw1', { ...t, status: 'qa_test' }, tester), /Разработчики/);
    // На этапе разработки исполнитель — только из роли этапа.
    await assert.rejects(putFw('fw1', { ...t, assignee: 'tester' }, dev), /исполнителя выбирают из ролей/);
    // Задача падает на этап «Тестирование» — исполнитель-разработчик снимается, задача в очереди тестировщиков.
    t = await putFw('fw1', { ...t, status: 'qa_test' }, dev);
    assert.equal(t.status, 'qa_test');
    assert.equal(t.assignee, null);
    // Разработчик тест не закрывает и сам на этап тестирования не назначается.
    await assert.rejects(putFw('fw1', { ...t, status: 'done' }, dev), /Тестировщики/);
    await assert.rejects(putFw('fw1', { ...t, assignee: 'dev' }, dev), /Тестировщики/);
    // Мягкий путь задачи (без стрелки) в этап, куда ведут стрелки с ролями, тоже требует роль.
    const t3 = await putFw('fw3', { title: 'Без стрелки', type: 'task' }, dev);
    await assert.rejects(putFw('fw3', { ...t3, status: 'qa_test' }, tester), /Разработчики/);
    // Тестировщик берёт задачу в работу и закрывает её.
    t = await putFw('fw1', { ...t, assignee: 'tester' }, tester);
    assert.equal(t.assignee, 'tester');
    t = await putFw('fw1', { ...t, status: 'done' }, tester);
    assert.equal(t.done, true);
    // Модератор вправе обойти ограничения ролей.
    const t2 = await putFw('fw2', { title: 'Срочно', type: 'task', assignee: 'mod', status: 'progress' }, mod);
    assert.equal(t2.assignee, 'mod');
});
