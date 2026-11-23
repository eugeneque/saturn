import { member } from './api.ts';
import { randomToken, tokenHash } from './auth.ts';
import { blocks, fromMarkdown, markdown, toJson } from './blocks.ts';
import { all, db, one, run } from './db.ts';
import { HttpError, json, Router, type Ctx } from './http.ts';
import { getUser } from './store.ts';
import { itemKey, itemProject, newId, pageList, pagesOfTask, pageRow, purgeTrash, putRecord, record, records, restorePage, restoreTask, savePage, scopeOf, search, setting, trashFor, visibleItems, writeItem, ws } from './workspace.ts';

/**
 * Artifact MCP для веб-версии: тот же набор инструментов, что `Artifact --mcp` в macOS (MCP/MCPServer.swift),
 * но по HTTP (Streamable HTTP, ответы обычным JSON). Агент ходит с личным токеном со страницы «Artifact MCP».
 */
db.exec(`
CREATE TABLE IF NOT EXISTS w_mcp_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
);
`);

export const mcp = new Router();
const VERSION = '0.2.0';

/** Новый токен вместо прежнего: старый сразу перестаёт работать. Показывается один раз. */
ws.on('POST', '/v1/w/mcp/token', (c) => {
    const user = member(c);
    const token = 'smcp_' + randomToken();
    run('DELETE FROM w_mcp_tokens WHERE user_id = ?', user.id);
    run('INSERT INTO w_mcp_tokens (token_hash, user_id, created_at) VALUES (?, ?, ?)', tokenHash(token), user.id, Date.now());
    json(c.res, 200, { token });
});

ws.on('GET', '/v1/w/mcp', (c) => {
    const user = member(c);
    const t = one<{ created_at: number }>('SELECT created_at FROM w_mcp_tokens WHERE user_id = ?', user.id);
    json(c.res, 200, { hasToken: !!t, created: t?.created_at ?? null, log: records(user.id, 'mcpLog').sort((a, b) => b.ts - a.ts).slice(0, 200) });
});

const str = (d: string) => ({ type: 'string', description: d });
const tool = (name: string, description: string, properties: object, required: string[]) =>
    ({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });

const TOOLS = [
    tool('list_spaces', 'Список пространств с папками и числом страниц.', {}, []),
    tool('list_pages', 'Страницы пространства или папки (по названию или id). Без аргументов — недавние страницы.',
        { space: str('Название или id пространства'), folder: str('Название или id папки') }, []),
    tool('search', 'Полнотекстовый поиск по страницам. Возвращает id, заголовки и фрагменты.',
        { query: str('Что искать'), limit: { type: 'integer', description: 'Сколько результатов (по умолчанию 10)' } }, ['query']),
    tool('read_page', 'Содержимое страницы в Markdown.', { id: str('id страницы') }, ['id']),
    tool('create_page', 'Создать страницу из Markdown. Требует разрешения на запись.',
        { space: str('Название или id пространства'), title: str('Заголовок'), markdown: str('Текст в Markdown'), folder: str('Название или id папки (необязательно)') },
        ['space', 'title', 'markdown']),
    tool('append_to_page', 'Дописать Markdown в конец страницы. Требует разрешения на запись.',
        { id: str('id страницы'), markdown: str('Текст в Markdown') }, ['id', 'markdown']),
    // Рабочие элементы проектов: задачи, требования, дефекты, тест-прогоны и т. д.
    tool('list_projects', 'Проекты с кодами (например MTR), типами элементов и числом открытых элементов.', {}, []),
    tool('list_items', 'Рабочие элементы проектов с фильтрами. Возвращает ключ (MTR-12), тип, статус, исполнителя и название.',
        { project: str('Код, название или id проекта'), type: str('Тип: task, bug, requirement, testrun…'), status: str('Статус'), assignee: str('Имя или id исполнителя; «none» — без исполнителя'),
          query: str('Подстрока в названии, описании или ключе'), limit: { type: 'integer', description: 'Сколько вернуть (по умолчанию 20, максимум 100)' }, offset: { type: 'integer', description: 'Смещение' } }, []),
    tool('get_item', 'Элемент целиком: описание, статус, исполнитель, срок, собственные поля, связи, вложения и связанные страницы.', { key: str('Ключ (MTR-12) или id элемента') }, ['key']),
    tool('item_history', 'История изменений элемента: кто и когда менял статус, исполнителя, срок, значения полей, комментарии.', { key: str('Ключ или id элемента') }, ['key']),
    tool('list_comments', 'Комментарии к элементу.', { key: str('Ключ или id элемента') }, ['key']),
    tool('item_pages', 'Страницы документации элемента: ссылки из элемента и упоминания его ключа на страницах.', { key: str('Ключ или id элемента') }, ['key']),
    tool('create_item', 'Создать рабочий элемент в проекте. Требует разрешения на запись. Правила проекта (обязательные поля, роли, типы) проверяются.',
        { project: str('Код, название или id проекта'), title: str('Название'), type: str('Тип (по умолчанию task)'), notes: str('Описание'), priority: str('none, low, medium или high'),
          assignee: str('Имя или id исполнителя'), fields: { type: 'object', description: 'Значения собственных полей: id поля → значение' } }, ['project', 'title']),
    tool('update_item', 'Изменить элемент: название, описание, статус, исполнителя, приоритет, поля. Переходы статуса — по таскфлоу и ролям. Требует разрешения на запись.',
        { key: str('Ключ или id элемента'), title: str('Новое название'), notes: str('Новое описание'), status: str('Новый статус'), assignee: str('Имя или id исполнителя; «none» — снять'),
          priority: str('none, low, medium или high'), fields: { type: 'object', description: 'Значения собственных полей (дополняют прежние)' } }, ['key']),
    tool('add_comment', 'Добавить комментарий к элементу. Требует разрешения на запись.', { key: str('Ключ или id элемента'), text: str('Текст комментария') }, ['key', 'text']),
    tool('link_page', 'Связать элемент со страницей документации (того же пространства). Требует разрешения на запись.', { key: str('Ключ или id элемента'), page: str('id страницы') }, ['key', 'page']),
    tool('list_trash', 'Корзина проекта: удалённые за последние 30 дней задачи и страницы.', { project: str('Код, название или id проекта'), kind: str('task или page') }, []),
    tool('restore_from_trash', 'Вернуть задачу или страницу из корзины. Требует разрешения на запись.', { id: str('id записи корзины из list_trash') }, ['id']),
];

const WRITE_TOOLS = new Set(['create_page', 'append_to_page', 'create_item', 'update_item', 'add_comment', 'link_page', 'restore_from_trash']);

interface Scoped { owner: string; spaceId: string; spaceName: string; folders: any[]; pageOk: (folderId: string | null | undefined) => boolean; projectOf: (folderId: string | null | undefined) => string | null; mcp: { off?: boolean; projects?: string[]; pages?: string[] } }

/**
 * Пространства, доступные агенту: свои и общие (с учётом доступа участника к проектам).
 * Создатель пространства может закрыть для MCP всё пространство, отдельные проекты или страницы — это действует на агентов всех участников.
 */
function spaces(userId: string): Scoped[] {
    const list = [
        ...records(userId, 'space').map((s) => ({ owner: userId, space: s })),
        ...all<{ owner_id: string; space_id: string }>('SELECT owner_id, space_id FROM w_space_members WHERE user_id=? AND owner_id<>?', userId, userId)
            .map((m) => ({ owner: m.owner_id, space: record(m.owner_id, 'space', m.space_id) })).filter((x) => x.space),
    ];
    return list.map(({ owner, space }) => {
        const sc = scopeOf(owner, space!.id, userId);
        const mcp = (space!.mcp && typeof space!.mcp === 'object' ? space!.mcp : {}) as Scoped['mcp'];
        const pageOk = (folderId: string | null | undefined) => {
            if (!sc.pageOk(folderId)) return false;
            const p = sc.projectOf(folderId);
            return !(p && mcp.projects?.includes(p));
        };
        return { owner, spaceId: space!.id, spaceName: String(space!.name ?? ''), folders: [...sc.folders.values()].filter((f) => sc.folderOk(f.id) && pageOk(f.id)), pageOk, projectOf: sc.projectOf, mcp };
    }).filter((s) => !s.mcp.off);
}

/** Страницы, которые агент видит: без закрытых для MCP. */
function visiblePages(userId: string) {
    return spaces(userId).flatMap((s) => pageList(s.owner).filter((p) => p.spaceId === s.spaceId && s.pageOk(p.folderId) && !s.mcp.pages?.includes(p.id)).map((p) => ({ ...p, owner: s.owner })));
}

/** id по id или по названию (без учёта регистра). */
function resolve(list: { id: string; name?: unknown }[], key: string) {
    const k = key.toLowerCase();
    return list.find((r) => r.id === key || String(r.name).toLowerCase() === k)?.id as string | undefined;
}

function call(userId: string, name: string, a: Record<string, any>): [string, boolean] {
    if (setting(userId, 'mcp.enabled') === '0') return ['Доступ агентов к Artifact выключен в приложении.', false];
    if (WRITE_TOOLS.has(name) && setting(userId, 'mcp.write') !== '1') {
        return ['Запись запрещена. Пользователь может разрешить её в Artifact → Artifact MCP.', false];
    }
    try {
        return dispatch(userId, name, a);
    } catch (e) {
        // Правила проекта (роли, переходы, обязательные поля) отвечают понятным текстом — агент может поправить запрос.
        if (e instanceof HttpError) return [e.message, false];
        throw e;
    }
}

const ts = (ms: unknown) => (typeof ms === 'number' ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '—');
const person = (id: unknown) => { const u = id ? getUser(String(id)) : null; return u ? u.name || u.nickname || u.email : id ? String(id) : '—'; };

/** Элементы, которые агент видит: пространства и проекты, закрытые для MCP, скрыты. */
function visibleTasks(userId: string, spaceList: Scoped[]) {
    return visibleItems(userId).filter(({ owner, task }) => spaceList.some((s) => s.owner === owner && s.spaceId === task.spaceId && !s.mcp.projects?.includes(String(task.projectId))));
}
function projectsOf(spaceList: Scoped[]) {
    return spaceList.flatMap((s) => s.folders.filter((f) => f.type === 'project' && !f.parentId).map((f) => ({ ...f, owner: s.owner, spaceName: s.spaceName })));
}
function findProject(spaceList: Scoped[], key: string) {
    const k = key.toLowerCase();
    return projectsOf(spaceList).find((p) => p.id === key || String(p.code || '').toLowerCase() === k || String(p.name).toLowerCase() === k);
}
function findItem(userId: string, spaceList: Scoped[], key: string) {
    const k = key.toLowerCase();
    return visibleTasks(userId, spaceList).find(({ owner, task }) => task.id === key || itemKey(owner, task).toLowerCase() === k);
}
/** Исполнитель по имени, нику, почте или id среди участников пространства. */
function userByName(owner: string, spaceId: string, name: string) {
    if (/^none$/i.test(name)) return null;
    const ids = new Set<string>([owner, ...all<{ user_id: string }>('SELECT user_id FROM w_space_members WHERE owner_id=? AND space_id=?', owner, spaceId).map((r) => r.user_id)]);
    const k = name.toLowerCase();
    const hit = [...ids].map((id) => getUser(id)).find((u) => u && (u.id === name || [u.name, u.nickname, u.email, u.email.split('@')[0]].some((x) => String(x || '').toLowerCase() === k)));
    if (!hit) throw new HttpError(400, `Участник «${name}» не найден в пространстве`);
    return hit.id;
}
const line = (owner: string, t: Record<string, any>) => `- ${itemKey(owner, t) || t.id} [${t.type || 'task'}, ${t.status}] ${t.title}${t.assignee ? ` — ${person(t.assignee)}` : ''}`;

function dispatch(userId: string, name: string, a: Record<string, any>): [string, boolean] {
    const all = spaces(userId);
    const own = all.filter((s) => s.owner === userId);
    switch (name) {
        case 'list_spaces': {
            const pages = visiblePages(userId);
            const lines = all.map((s) => {
                const names = s.folders.map((f) => f.type === 'project' ? `${f.name}${f.code ? ` [${f.code}]` : ''} (проект)` : f.name).sort();
                return `- ${s.spaceName} (id: ${s.spaceId}, страниц: ${pages.filter((p) => p.spaceId === s.spaceId).length})` + (names.length ? `\n  папки: ${names.join(', ')}` : '');
            });
            return [lines.length ? lines.join('\n') : 'Пространств нет.', true];
        }
        case 'list_pages': {
            let list = visiblePages(userId);
            if (a.folder) {
                const f = resolve(all.flatMap((s) => s.folders), String(a.folder));
                if (!f) return [`Папка «${a.folder}» не найдена.`, false];
                list = list.filter((p) => p.folderId === f);
            } else if (a.space) {
                const s = resolve(all.map((x) => ({ id: x.spaceId, name: x.spaceName })), String(a.space));
                if (!s) return [`Пространство «${a.space}» не найдено.`, false];
                list = list.filter((p) => p.spaceId === s);
            }
            const rows = list.sort((x, y) => y.updated - x.updated).slice(0, 50)
                .map((p) => `- ${p.title || 'Без названия'} (id: ${p.id}, изменена ${new Date(p.updated).toISOString()})`);
            return [rows.length ? rows.join('\n') : 'Страниц нет.', true];
        }
        case 'search': {
            if (!String(a.query ?? '').trim()) return ['Пустой запрос.', false];
            const ok = new Set(visiblePages(userId).map((p) => p.owner + '/' + p.id));
            const hits = [...new Set(all.map((s) => s.owner))].flatMap((o) => search(o, String(a.query ?? ''), 50).filter((h) => ok.has(o + '/' + h.page.id))).slice(0, Number(a.limit) || 10);
            const rows = hits.map((h) => `- ${h.page.title} (id: ${h.page.id})\n  ${h.snippet.replace(/[⟦⟧]/g, '**')}`);
            return [rows.length ? rows.join('\n') : 'Ничего не найдено.', true];
        }
        case 'read_page': {
            const v = visiblePages(userId).find((x) => x.id === String(a.id ?? ''));
            const p = v && pageRow(v.owner, v.id);
            return p ? [`# ${p.title}\n\n${markdown(p.content)}`, true] : ['Страница не найдена или закрыта для агентов.', false];
        }
        case 'create_page': {
            const sid = resolve(own.map((x) => ({ id: x.spaceId, name: x.spaceName })), String(a.space ?? ''));
            const s = own.find((x) => x.spaceId === sid);
            if (!s) return ['Пространство не найдено или закрыто для агентов.', false];
            const f = a.folder ? resolve(s.folders, String(a.folder)) ?? null : null;
            if (a.folder && !f) return [`Папка «${a.folder}» не найдена или закрыта для агентов.`, false];
            const id = newId();
            savePage(userId, id, { spaceId: s.spaceId, folderId: f, title: String(a.title ?? ''), content: toJson(fromMarkdown(String(a.markdown ?? ''))) });
            return [`Страница создана, id: ${id}`, true];
        }
        case 'append_to_page': {
            const v = visiblePages(userId).find((x) => x.id === String(a.id ?? '') && x.owner === userId);
            const p = v && pageRow(userId, v.id);
            if (!p) return ['Страница не найдена или закрыта для агентов.', false];
            savePage(userId, p.id, { content: toJson([...blocks(p.content), ...fromMarkdown(String(a.markdown ?? ''))]) });
            return ['Дописано.', true];
        }
        case 'list_projects': {
            const tasks = visibleTasks(userId, all);
            const rows = projectsOf(all).map((p) => {
                const mine = tasks.filter((t) => t.task.projectId === p.id);
                const open = mine.filter((t) => !t.task.done && !['closed', 'rejected', 'failed'].includes(String(t.task.status))).length;
                return `- ${p.name}${p.code ? ` [${p.code}]` : ''} (id: ${p.id}, пространство: ${p.spaceName}) — элементов: ${mine.length}, открытых: ${open}${Array.isArray(p.types) && p.types.length ? `; типы: ${p.types.join(', ')}` : ''}`;
            });
            return [rows.length ? rows.join('\n') : 'Проектов нет.', true];
        }
        case 'list_items': {
            let list = visibleTasks(userId, all);
            if (a.project) {
                const p = findProject(all, String(a.project));
                if (!p) return [`Проект «${a.project}» не найден или закрыт для агентов.`, false];
                list = list.filter((t) => t.task.projectId === p.id);
            }
            if (a.type) list = list.filter((t) => String(t.task.type || 'task') === String(a.type));
            if (a.status) list = list.filter((t) => t.task.status === String(a.status));
            if (a.assignee) {
                const who = String(a.assignee), k = who.toLowerCase();
                list = list.filter((t) => /^none$/i.test(who) ? !t.task.assignee : t.task.assignee === who || person(t.task.assignee).toLowerCase().includes(k));
            }
            const q = String(a.query ?? '').toLowerCase().trim();
            if (q) list = list.filter((t) => `${t.task.title ?? ''}\n${t.task.notes ?? ''}\n${itemKey(t.owner, t.task)}`.toLowerCase().includes(q));
            list.sort((x, y) => y.task.updated - x.task.updated);
            const limit = Math.min(100, Math.max(1, Number(a.limit) || 20)), offset = Math.max(0, Number(a.offset) || 0);
            const rows = list.slice(offset, offset + limit).map((t) => line(t.owner, t.task));
            return [rows.length ? `Найдено: ${list.length}, показано ${offset + 1}–${offset + rows.length}\n${rows.join('\n')}` : 'Элементов нет.', true];
        }
        case 'get_item': {
            const hit = findItem(userId, all, String(a.key ?? ''));
            if (!hit) return ['Элемент не найден или закрыт для агентов.', false];
            const t = hit.task, project = itemProject(hit.owner, t.projectId);
            const created = (t.history || []).find((e: any) => e.type === 'created');
            const fields = Object.entries(t.fields || {}).map(([k, v]) => `  - ${(project?.fields || []).find((f: any) => f.id === k)?.name ?? k}: ${Array.isArray(v) ? v.join(', ') : v}`);
            const rel = (t.relations || []).map((r: any) => { const x = visibleTasks(userId, all).find((i) => i.task.id === r.to); return `  - ${r.type}: ${x ? itemKey(x.owner, x.task) + ' ' + x.task.title : r.to}`; });
            const pages = pagesOfTask(userId, hit.owner, t).map((p) => `  - ${p.title || 'Без названия'} (id: ${p.id}, ${p.via})`);
            return [[`# ${itemKey(hit.owner, t) || t.id} ${t.title}`, `Проект: ${project?.name ?? '—'}; тип: ${t.type || 'task'}; статус: ${t.status}; приоритет: ${t.priority || 'none'}`,
                `Исполнитель: ${person(t.assignee)}; автор: ${person(created?.by?.id ?? t.creator)}; создан: ${ts(created?.at)}; изменён: ${ts(t.updated)}; срок: ${ts(t.due)}`,
                t.notes ? `\n${t.notes}` : '', fields.length ? `\nПоля:\n${fields.join('\n')}` : '', rel.length ? `\nСвязи:\n${rel.join('\n')}` : '',
                pages.length ? `\nДокументация:\n${pages.join('\n')}` : '', (t.files || []).length ? `\nВложения: ${t.files.map((f: any) => f.name).join(', ')}` : '',
                `\nКомментариев: ${(t.comments || []).length}`].filter(Boolean).join('\n'), true];
        }
        case 'item_history': {
            const hit = findItem(userId, all, String(a.key ?? ''));
            if (!hit) return ['Элемент не найден или закрыт для агентов.', false];
            const text = (e: any) => e.type === 'created' ? 'создал элемент' : e.type === 'status' ? `статус: ${e.from} → ${e.to}` : e.type === 'assignee' ? `исполнитель: ${person(e.to)}` : e.type === 'due' ? `срок: ${ts(e.to)}`
                : e.type === 'field' ? `${e.field}: ${JSON.stringify(e.from)} → ${JSON.stringify(e.to)}` : e.type === 'comment' ? `комментарий: ${e.text}` : e.type === 'file' ? `вложение: ${e.name}` : e.type === 'restored' ? 'вернул из корзины' : e.type;
            const rows = (hit.task.history || []).map((e: any) => `- ${ts(e.at)} ${e.by?.name ?? '—'}: ${text(e)}`);
            return [rows.length ? rows.join('\n') : 'Истории нет.', true];
        }
        case 'list_comments': {
            const hit = findItem(userId, all, String(a.key ?? ''));
            if (!hit) return ['Элемент не найден или закрыт для агентов.', false];
            const rows = (hit.task.comments || []).map((c: any) => `- ${ts(c.at)} ${c.by?.name ?? '—'}: ${c.text}`);
            return [rows.length ? rows.join('\n') : 'Комментариев нет.', true];
        }
        case 'item_pages': {
            const hit = findItem(userId, all, String(a.key ?? ''));
            if (!hit) return ['Элемент не найден или закрыт для агентов.', false];
            const ok = new Set(visiblePages(userId).map((p) => p.id));
            const rows = pagesOfTask(userId, hit.owner, hit.task).filter((p) => ok.has(p.id)).map((p) => `- ${p.title || 'Без названия'} (id: ${p.id}, ${p.via === 'link' ? 'ссылка' : p.via === 'mention' ? 'упоминание' : 'ссылка и упоминание'})`);
            return [rows.length ? rows.join('\n') : 'Документации нет.', true];
        }
        case 'create_item': {
            const p = findProject(all, String(a.project ?? ''));
            if (!p) return [`Проект «${a.project}» не найден или закрыт для агентов.`, false];
            if (!String(a.title ?? '').trim()) return ['Нужно название.', false];
            const id = newId();
            const data: Record<string, unknown> = { title: String(a.title), spaceId: p.spaceId, projectId: p.id };
            for (const k of ['type', 'notes', 'priority']) if (a[k] !== undefined) data[k] = a[k];
            if (a.assignee !== undefined) data.assignee = userByName(p.owner, String(p.spaceId), String(a.assignee));
            if (a.fields && typeof a.fields === 'object') data.fields = a.fields;
            const { owner, task } = writeItem(userId, id, data);
            return [`Создан ${itemKey(owner, task)}: ${task.title}`, true];
        }
        case 'update_item': {
            const hit = findItem(userId, all, String(a.key ?? ''));
            if (!hit) return ['Элемент не найден или закрыт для агентов.', false];
            const patch: Record<string, unknown> = {};
            for (const k of ['title', 'notes', 'status', 'priority']) if (a[k] !== undefined) patch[k] = a[k];
            if (a.assignee !== undefined) patch.assignee = userByName(hit.owner, String(hit.task.spaceId), String(a.assignee));
            if (a.fields && typeof a.fields === 'object') patch.fields = a.fields;
            if (!Object.keys(patch).length) return ['Нечего менять.', false];
            const { owner, task } = writeItem(userId, hit.task.id, patch);
            return [`Обновлён ${itemKey(owner, task)}: статус ${task.status}`, true];
        }
        case 'add_comment': {
            const hit = findItem(userId, all, String(a.key ?? ''));
            if (!hit) return ['Элемент не найден или закрыт для агентов.', false];
            const text = String(a.text ?? '').trim();
            if (!text) return ['Пустой комментарий.', false];
            writeItem(userId, hit.task.id, { comments: [...(hit.task.comments || []), { id: newId(), text }] });
            return ['Комментарий добавлен.', true];
        }
        case 'link_page': {
            const hit = findItem(userId, all, String(a.key ?? ''));
            if (!hit) return ['Элемент не найден или закрыт для агентов.', false];
            const page = visiblePages(userId).find((p) => p.id === String(a.page ?? ''));
            if (!page) return ['Страница не найдена или закрыта для агентов.', false];
            const links = hit.task.pageLinks || [];
            if (!links.includes(page.id)) writeItem(userId, hit.task.id, { pageLinks: [...links, page.id] });
            return [`Страница «${page.title || 'Без названия'}» связана с ${itemKey(hit.owner, hit.task)}.`, true];
        }
        case 'list_trash': {
            let list = trashFor(userId, a.kind ? String(a.kind) : undefined).filter((r) => all.some((s) => s.owner === r.owner_id && s.spaceId === r.space_id && !s.mcp.projects?.includes(r.project_id)));
            if (a.project) {
                const p = findProject(all, String(a.project));
                if (!p) return [`Проект «${a.project}» не найден или закрыт для агентов.`, false];
                list = list.filter((r) => r.project_id === p.id);
            }
            const rows = list.slice(0, 100).map((r) => `- ${r.kind === 'page' ? 'страница' : 'задача'} ${r.task_key ? r.task_key + ' ' : ''}«${r.title}» (id: ${r.id}, удалил ${person(r.deleted_by)} ${ts(r.deleted_at)}, исчезнет ${ts(r.expires_at)})`);
            return [rows.length ? rows.join('\n') : 'Корзина пуста.', true];
        }
        case 'restore_from_trash': {
            const row = trashFor(userId).find((r) => r.id === String(a.id ?? '') && all.some((s) => s.owner === r.owner_id && s.spaceId === r.space_id && !s.mcp.projects?.includes(r.project_id)));
            if (!row) return ['В корзине такой записи нет или она закрыта для агентов.', false];
            if (row.kind === 'page') { restorePage(userId, row.id); return [`Страница «${row.title}» возвращена.`, true]; }
            const { owner, task } = restoreTask(userId, row.id);
            return [`Задача ${itemKey(owner, task)} возвращена.`, true];
        }
    }
    return [`Неизвестный инструмент ${name}`, false];
}

function summary(name: string, a: Record<string, any>) {
    switch (name) {
        case 'search': return `«${a.query ?? ''}»`;
        case 'create_page': return `«${a.title ?? ''}»`;
        case 'read_page': case 'append_to_page': case 'restore_from_trash': return String(a.id ?? '');
        case 'get_item': case 'item_history': case 'list_comments': case 'item_pages': case 'update_item': case 'add_comment': case 'link_page': return String(a.key ?? '');
        case 'create_item': return `«${a.title ?? ''}» в ${a.project ?? ''}`;
        case 'list_items': case 'list_trash': return String(a.project ?? a.query ?? 'все');
        case 'list_pages': return String(a.folder ?? a.space ?? 'недавние');
    }
    return '';
}

/** Журнал вызовов: последние 500, как в macOS. */
function log(userId: string, client: string, tool: string, text: string, ok: boolean) {
    putRecord(userId, 'mcpLog', newId(), { ts: Date.now(), client, tool, summary: text, ok });
    const old = all<{ id: string }>("SELECT id FROM w_records WHERE user_id = ? AND kind = 'mcpLog' ORDER BY sort DESC LIMIT -1 OFFSET 500", userId);
    for (const r of old) run("DELETE FROM w_records WHERE user_id = ? AND kind = 'mcpLog' AND id = ?", userId, r.id);
}

const clients = new Map<string, string>();

function rpc(userId: string, msg: any) {
    const reply = (result: object) => ({ jsonrpc: '2.0', id: msg.id, result });
    switch (msg.method) {
        case 'initialize':
            clients.set(userId, msg.params?.clientInfo?.name ?? 'agent');
            return reply({
                protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
                capabilities: { tools: {} },
                serverInfo: { name: 'saturn', version: VERSION },
                instructions: 'Artifact — база знаний и трекер: пространства, папки, страницы и рабочие элементы проектов (задачи, требования, дефекты). Страницы — search и read_page; элементы — list_projects, list_items, get_item, item_history; ключ вида MTR-12 открывает элемент. Запись — только если пользователь её разрешил.',
            });
        case 'ping': return reply({});
        case 'tools/list': return reply({ tools: TOOLS });
        case 'tools/call': {
            const name = String(msg.params?.name ?? ''), args = msg.params?.arguments ?? {};
            const [text, ok] = call(userId, name, args);
            log(userId, clients.get(userId) ?? 'agent', name, summary(name, args), ok);
            return reply({ content: [{ type: 'text', text }], isError: !ok });
        }
    }
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Метод не поддерживается: ${msg.method}` } };
}

function mcpUser(c: Ctx) {
    const h = c.req.headers.authorization;
    const token = h?.startsWith('Bearer ') ? h.slice(7).trim() : '';
    const row = token && one<{ user_id: string }>('SELECT user_id FROM w_mcp_tokens WHERE token_hash = ?', tokenHash(token));
    if (!row) throw new HttpError(401, 'Нужен токен Artifact MCP со страницы «Artifact MCP»');
    return row.user_id;
}

mcp.on('POST', '/v1/mcp', (c) => {
    const userId = mcpUser(c);
    const body = c.body as any;
    const batch = Array.isArray(body) ? body : [body];
    const out = batch.filter((m) => m && m.id !== undefined && m.method).map((m) => rpc(userId, m));
    if (!out.length) { c.res.writeHead(202); return void c.res.end(); }
    json(c.res, 200, Array.isArray(body) ? out : out[0]);
});

mcp.on('GET', '/v1/mcp', (c) => {
    c.res.writeHead(405, { allow: 'POST' });
    c.res.end();
});
