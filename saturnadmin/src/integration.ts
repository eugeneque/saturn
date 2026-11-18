import { bearer, signValue } from './auth.ts';
import { api, appUser, member } from './api.ts';
import { config } from './config.ts';
import { all, one } from './db.ts';
import { download } from './files.ts';
import { HttpError, json, limit, str, type Ctx } from './http.ts';
import { createOAuthClient, createServiceToken, issueAccessToken, listOAuthClients, listServiceTokens, MAX_SERVICE_DAYS, revokeOAuthClient, revokeServiceToken, SERVICE_SCOPES, type ServiceScope } from './service-tokens.ts';
import { getUser } from './store.ts';
import { contentLinks, itemKey, itemProject, newId, pageAccess, pageRow, pagesOfTask, purgeTrash, restorePage, restoreTask, trashFor, TRASH_DAYS, visibleItems, writeItem, ws } from './workspace.ts';

/**
 * API для интеграций: сервисные токены, выборка рабочих элементов с фильтрами и постраничным выводом,
 * элемент по ключу, история, комментарии, создание и изменение, вложения с проверкой прав.
 */

// MARK: - Сервисные токены (только из сеанса пользователя: токен не выпускает токены)

function sessionUser(c: Ctx) {
    const { user, service } = appUser(c);
    if (service) throw new HttpError(403, 'Токены выпускаются только из сеанса пользователя', 'service_forbidden');
    return member(c) && user;
}

ws.on('POST', '/v1/w/service-tokens', (c) => {
    const user = sessionUser(c);
    const name = str(c.body.name, 80);
    if (!name) throw new HttpError(400, 'Назовите токен — например, «Сервер сборки»');
    const scope = str(c.body.scope, 10) || 'read';
    if (!(SERVICE_SCOPES as readonly string[]).includes(scope)) throw new HttpError(400, 'Право токена — read или write');
    const days = Math.floor(Number(c.body.days ?? 90));
    if (!(days >= 1 && days <= MAX_SERVICE_DAYS)) throw new HttpError(400, `Срок токена — от 1 до ${MAX_SERVICE_DAYS} дней`);
    json(c.res, 200, createServiceToken(user.id, name, scope as ServiceScope, days));
});

ws.on('GET', '/v1/w/service-tokens', (c) => json(c.res, 200, { tokens: listServiceTokens(sessionUser(c).id) }));

ws.on('POST', '/v1/w/service-tokens/:id/revoke', (c) => {
    if (!revokeServiceToken(sessionUser(c).id, c.params.id)) throw new HttpError(404, 'Токен не найден или уже отозван');
    json(c.res, 200, { ok: true });
});

// MARK: - OAuth2 (client credentials)

ws.on('POST', '/v1/w/oauth-clients', (c) => {
    const user = sessionUser(c);
    const name = str(c.body.name, 80);
    if (!name) throw new HttpError(400, 'Назовите клиента — например, «Сервер сборки»');
    const scope = str(c.body.scope, 10) || 'read';
    if (!(SERVICE_SCOPES as readonly string[]).includes(scope)) throw new HttpError(400, 'Право клиента — read или write');
    const days = Math.floor(Number(c.body.days ?? 365));
    if (!(days >= 1 && days <= MAX_SERVICE_DAYS)) throw new HttpError(400, `Срок клиента — от 1 до ${MAX_SERVICE_DAYS} дней`);
    json(c.res, 200, createOAuthClient(user.id, name, scope as ServiceScope, days));
});
ws.on('GET', '/v1/w/oauth-clients', (c) => json(c.res, 200, { clients: listOAuthClients(sessionUser(c).id) }));
ws.on('POST', '/v1/w/oauth-clients/:id/revoke', (c) => {
    if (!revokeOAuthClient(sessionUser(c).id, c.params.id)) throw new HttpError(404, 'Клиент не найден или уже отозван');
    json(c.res, 200, { ok: true });
});

/** Точка обмена по RFC 6749 §4.4: grant_type=client_credentials, клиент — в теле или в Basic-заголовке. Ответы об ошибках — формата OAuth. */
api.on('POST', '/v1/oauth/token', (c) => {
    limit(`oauth:ip:${c.ip}`, 60, 10 * 60_000);
    const oauthError = (status: number, error: string, description: string) => json(c.res, status, { error, error_description: description });
    if (str(c.body.grant_type, 40) !== 'client_credentials') return oauthError(400, 'unsupported_grant_type', 'Поддерживается только client_credentials');
    let id = str(c.body.client_id, 100), secret = str(c.body.client_secret, 200);
    const basic = /^Basic (.+)$/.exec(c.req.headers.authorization ?? '');
    if (basic) {
        const [i, ...rest] = Buffer.from(basic[1], 'base64').toString('utf8').split(':');
        id = decodeURIComponent(i); secret = decodeURIComponent(rest.join(':'));
    }
    if (!id || !secret) return oauthError(401, 'invalid_client', 'Нужны client_id и client_secret');
    const out = issueAccessToken(id, secret, str(c.body.scope, 20));
    if (!out) return oauthError(401, 'invalid_client', 'Клиент не найден, отозван или секрет неверен');
    json(c.res, 200, out);
});

// MARK: - Рабочие элементы

/** Элемент для внешних систем: ключ, автор, даты и значения собственных полей; история и комментарии — отдельными методами. */
function present(owner: string, t: Record<string, any>) {
    const { history, comments, id, sort, updated, files, ...rest } = t;
    const created = Array.isArray(history) ? history.find((e: any) => e.type === 'created') : undefined;
    const project = itemProject(owner, t.projectId);
    const author = (id: string) => { const u = id && getUser(id); return u ? { id: u.id, name: u.name || u.nickname || u.email } : id ? { id, name: '' } : null; };
    return {
        id, key: itemKey(owner, t) || null, number: t.number ?? null, project: project?.id ?? null, projectCode: project?.code ?? null,
        ...rest,
        fields: t.fields ?? {},
        author: created?.by ?? author(t.creator),
        createdAt: created?.at ?? null,
        updatedAt: updated,
        commentsCount: Array.isArray(comments) ? comments.length : 0,
        files: Array.isArray(files) ? files : [],
    };
}

function find(userId: string, ref: string) {
    const items = visibleItems(userId);
    const hit = items.find((i) => i.task.id === ref) ?? items.find((i) => itemKey(i.owner, i.task).toLowerCase() === ref.toLowerCase());
    if (!hit) throw new HttpError(404, 'Элемент не найден');
    return hit;
}

const list = (v: string | null) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);
const SORTS: Record<string, (i: { owner: string; task: Record<string, any> }) => number | string> = {
    updated: (i) => i.task.updated, number: (i) => Number(i.task.number) || 0, title: (i) => String(i.task.title || '').toLowerCase(),
    created: (i) => (Array.isArray(i.task.history) ? i.task.history.find((e: any) => e.type === 'created')?.at : 0) ?? 0,
};

/**
 * Выборка: project (id или код), type, status, assignee, q (по названию, описанию и ключу), updatedSince (мс),
 * field.<id>=значение (собственное поле), sort (updated, created, number, title; «-» — по убыванию), limit (до 200), offset.
 */
ws.on('GET', '/v1/w/items', (c) => {
    const user = member(c);
    const q = c.url.searchParams;
    const projects = list(q.get('project')), types = list(q.get('type')), statuses = list(q.get('status')), assignees = list(q.get('assignee'));
    const text = str(q.get('q'), 200).toLowerCase();
    const since = Number(q.get('updatedSince')) || 0;
    const fieldFilters = [...q.entries()].filter(([k]) => k.startsWith('field.')).map(([k, v]) => [k.slice(6), v] as const);
    const sortRaw = str(q.get('sort'), 30) || '-updated';
    const desc = sortRaw.startsWith('-');
    const sortKey = SORTS[sortRaw.replace(/^-/, '')];
    if (!sortKey) throw new HttpError(400, 'Сортировка: updated, created, number или title (с «-» — по убыванию)');
    const limit = Math.min(200, Math.max(1, Math.floor(Number(q.get('limit'))) || 50));
    const offset = Math.max(0, Math.floor(Number(q.get('offset'))) || 0);

    const rows = visibleItems(user.id).filter(({ owner, task: t }) => {
        if (projects.length) { const p = itemProject(owner, t.projectId); if (!p || !(projects.includes(p.id) || projects.includes(String(p.code)))) return false; }
        if (types.length && !types.includes(String(t.type || 'task'))) return false;
        if (statuses.length && !statuses.includes(String(t.status))) return false;
        if (assignees.length && !assignees.includes(String(t.assignee ?? 'none'))) return false;
        if (since && t.updated < since) return false;
        if (text && !`${t.title ?? ''}\n${t.notes ?? ''}\n${itemKey(owner, t)}`.toLowerCase().includes(text)) return false;
        return fieldFilters.every(([k, v]) => String(t.fields?.[k] ?? '') === v);
    });
    rows.sort((a, b) => { const x = sortKey(a), y = sortKey(b); return (x < y ? -1 : x > y ? 1 : 0) * (desc ? -1 : 1) || String(a.task.id).localeCompare(String(b.task.id)); });
    json(c.res, 200, { total: rows.length, limit, offset, items: rows.slice(offset, offset + limit).map((i) => present(i.owner, i.task)) });
});

ws.on('GET', '/v1/w/items/:key', (c) => {
    const { owner, task } = find(member(c).id, c.params.key);
    json(c.res, 200, present(owner, task));
});

/** История изменений: создание, смена статуса, исполнителя, срока, значений полей, комментарии и файлы — с автором и временем. */
ws.on('GET', '/v1/w/items/:key/history', (c) => {
    const { task } = find(member(c).id, c.params.key);
    const since = Number(c.url.searchParams.get('since')) || 0;
    const history: any[] = (Array.isArray(task.history) ? task.history : []).filter((e: any) => e.at >= since);
    json(c.res, 200, { id: task.id, history });
});

ws.on('GET', '/v1/w/items/:key/comments', (c) => {
    const { task } = find(member(c).id, c.params.key);
    json(c.res, 200, { id: task.id, comments: Array.isArray(task.comments) ? task.comments : [] });
});

ws.on('POST', '/v1/w/items/:key/comments', (c) => {
    const user = member(c);
    const { task } = find(user.id, c.params.key);
    const text = str(c.body.text, 5000);
    if (!text) throw new HttpError(400, 'Пустой комментарий');
    const { task: saved } = writeItem(user.id, task.id, { comments: [...(task.comments ?? []), { id: newId(), text }] });
    json(c.res, 200, { comments: saved.comments });
});

/** Создание: project (id или код) обязателен; id назначает сервер, если не передан. Проверки те же, что у записи через приложение. */
ws.on('POST', '/v1/w/items', (c) => {
    const user = member(c);
    const ref = str(c.body.project, 100);
    const hit = visibleItems(user.id).find((i) => { const p = itemProject(i.owner, i.task.projectId); return p && (p.id === ref || p.code === ref); });
    // Проект без элементов не найдётся по задачам — ищем и среди папок пространств пользователя.
    const project = hit ? itemProject(hit.owner, hit.task.projectId) : findProject(user.id, ref);
    if (!project) throw new HttpError(400, 'Проект не найден');
    const id = str(c.body.id, 100) || newId();
    if (visibleItems(user.id).some((i) => i.task.id === id)) throw new HttpError(409, 'Идентификатор уже занят');
    const { project: _p, id: _i, ...rest } = c.body as Record<string, unknown>;
    const { owner, task } = writeItem(user.id, id, { ...rest, spaceId: project.spaceId, projectId: project.id });
    json(c.res, 200, present(owner, task));
});

/** Изменение: передаются только изменяемые поля; `fields` дополняет значения собственных полей. */
ws.on('POST', '/v1/w/items/:key', (c) => {
    const user = member(c);
    const { task } = find(user.id, c.params.key);
    const { project: _p, projectId: _pi, spaceId: _s, number: _n, history: _h, ...patch } = c.body as Record<string, unknown>;
    const { owner, task: saved } = writeItem(user.id, task.id, patch);
    json(c.res, 200, present(owner, saved));
});

function findProject(userId: string, ref: string): { id: string; code?: string; spaceId: string } | null {
    for (const row of all<{ user_id: string; id: string; data: string }>(
        `SELECT user_id, id, data FROM w_records WHERE kind='folder' AND (user_id = ? OR user_id IN (SELECT owner_id FROM w_space_members WHERE user_id = ?))`, userId, userId)) {
        const d = JSON.parse(row.data);
        if (d.type === 'project' && !d.parentId && (row.id === ref || String(d.code || '') === ref)) {
            // Доступность проверит writeItem: чужой проект вне доступа участника отвергается правами записи.
            return { id: row.id, code: d.code, spaceId: d.spaceId };
        }
    }
    return null;
}

// MARK: - Корзина

const trashItem = (r: ReturnType<typeof trashFor>[number]) => ({
    id: r.id, kind: r.kind, itemId: r.task_id, ...(r.kind === 'task' ? { taskId: r.task_id } : {}), key: r.task_key || null, title: r.title, project: r.project_id || null, space: r.space_id || null,
    deletedBy: (() => { const u = getUser(r.deleted_by); return { id: r.deleted_by, name: u ? u.name || u.nickname || u.email : '' }; })(),
    deletedAt: r.deleted_at, expiresAt: r.expires_at,
});

/** Удалённые задачи: хранятся 30 дней, возвращаются с прежним ключом, историей и комментариями. */
ws.on('GET', '/v1/w/trash', (c) => {
    const project = str(c.url.searchParams.get('project'), 100);
    const kind = str(c.url.searchParams.get('kind'), 10);
    if (kind && !['task', 'page'].includes(kind)) throw new HttpError(400, 'Вид — task или page');
    const rows = trashFor(member(c).id, kind || undefined).filter((r) => !project || r.project_id === project || r.task_key.startsWith(project + '-'));
    json(c.res, 200, { retentionDays: TRASH_DAYS, items: rows.map(trashItem) });
});

ws.on('POST', '/v1/w/trash/:id/restore', (c) => {
    const user = member(c);
    const entry = trashFor(user.id).find((r) => r.id === c.params.id);
    if (entry?.kind === 'page') return json(c.res, 200, { kind: 'page', page: restorePage(user.id, c.params.id) });
    const { owner, task } = restoreTask(user.id, c.params.id);
    json(c.res, 200, present(owner, task));
});

ws.on('POST', '/v1/w/trash/:id/purge', (c) => {
    purgeTrash(member(c).id, c.params.id);
    json(c.res, 200, { ok: true });
});

// MARK: - Задача ↔ документация

/** Страницы, связанные с элементом: явные ссылки (`pageLinks`) и упоминания `#task:КЛЮЧ` в тексте. */
ws.on('GET', '/v1/w/items/:key/pages', (c) => {
    const { owner, task } = find(member(c).id, c.params.key);
    json(c.res, 200, { id: task.id, pages: pagesOfTask(member(c).id, owner, task) });
});

/** Задачи, связанные со страницей: ссылка из задачи (`pageLinks`) или упоминание `#task:КЛЮЧ` в тексте страницы. */
ws.on('GET', '/v1/w/pages/:id/tasks', (c) => {
    const user = member(c);
    const page = pageRow(pageAccess(user.id, c.params.id).owner, c.params.id);
    if (!page) throw new HttpError(404, 'Страница не найдена');
    const mentioned = new Set(contentLinks(page.content || '').tasks);
    const tasks = visibleItems(user.id).flatMap(({ owner, task: t }) => {
        const linked = Array.isArray(t.pageLinks) && t.pageLinks.includes(page.id);
        const key = itemKey(owner, t).toUpperCase();
        const mention = !!key && mentioned.has(key);
        return linked || mention ? [{ id: t.id, key: key || null, title: t.title, type: t.type, status: t.status, via: linked && mention ? 'both' : linked ? 'link' : 'mention' }] : [];
    });
    json(c.res, 200, { id: page.id, tasks });
});

// MARK: - Вложения: выдача только при праве доступа

const sign = (id: string, exp: number) => signValue(`${id}.${exp}`);
const LINK_TTL = 10 * 60_000;

function readableBy(userId: string, fileId: string) {
    const f = one<{ user_id: string }>('SELECT user_id FROM w_files WHERE id = ?', fileId);
    if (!f) throw new HttpError(404, 'Файл не найден');
    if (f.user_id === userId) return;
    if (visibleItems(userId).some((i) => Array.isArray(i.task.files) && i.task.files.some((x: any) => x?.id === fileId))) return;
    // Файлы страниц и блоков: доступны участникам пространств автора.
    if (one('SELECT 1 FROM w_space_members WHERE (owner_id = ? AND user_id = ?) OR (owner_id = ? AND user_id = ?) LIMIT 1', f.user_id, userId, userId, f.user_id)) return;
    throw new HttpError(403, 'Нет доступа к файлу');
}

/** Файл с проверкой права: Bearer-токен или подпись из `/v1/w/files/{id}/link`. */
ws.on('GET', '/v1/w/files/:id', (c) => {
    readableBy(member(c).id, c.params.id);
    download({ ...c, params: { id: c.params.id } });
});

ws.on('GET', '/v1/w/files/:id/link', (c) => {
    readableBy(member(c).id, c.params.id);
    const exp = Date.now() + LINK_TTL;
    json(c.res, 200, { url: `/v1/f/${c.params.id}?exp=${exp}&sig=${sign(c.params.id, exp)}`, expiresAt: exp });
});

/** `/v1/f/{id}`: по умолчанию ссылка сама служит ключом (её вставляют в <img>); при FILES_SIGNED=1 нужна подпись или токен с доступом. */
export function guardedDownload(c: Ctx) {
    if (config.signedFiles) {
        const exp = Number(c.url.searchParams.get('exp')), sig = c.url.searchParams.get('sig') ?? '';
        const signed = exp > Date.now() && sig === sign(c.params.id, exp);
        if (!signed) {
            const token = bearer(c.req.headers.authorization);
            if (!token) throw new HttpError(401, 'Нужен токен или подписанная ссылка');
            readableBy(member(c).id, c.params.id);
        }
    }
    download(c);
}
