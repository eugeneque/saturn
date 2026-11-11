import { member } from './api.ts';
import { randomToken, tokenHash } from './auth.ts';
import { blocks, fromMarkdown, markdown, toJson } from './blocks.ts';
import { all, db, one, run } from './db.ts';
import { HttpError, json, Router, type Ctx } from './http.ts';
import { newId, pageList, pageRow, putRecord, record, records, savePage, scopeOf, search, setting, ws } from './workspace.ts';

/**
 * Saturn MCP для веб-версии: тот же набор инструментов, что `Saturn --mcp` в macOS (MCP/MCPServer.swift),
 * но по HTTP (Streamable HTTP, ответы обычным JSON). Агент ходит с личным токеном со страницы «Saturn MCP».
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
];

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
    if (setting(userId, 'mcp.enabled') === '0') return ['Доступ агентов к Saturn выключен в приложении.', false];
    if (['create_page', 'append_to_page'].includes(name) && setting(userId, 'mcp.write') !== '1') {
        return ['Запись запрещена. Пользователь может разрешить её в Saturn → Saturn MCP.', false];
    }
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
    }
    return [`Неизвестный инструмент ${name}`, false];
}

function summary(name: string, a: Record<string, any>) {
    switch (name) {
        case 'search': return `«${a.query ?? ''}»`;
        case 'create_page': return `«${a.title ?? ''}»`;
        case 'read_page': case 'append_to_page': return String(a.id ?? '');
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
                instructions: 'Saturn — личная база знаний пользователя: пространства, папки и страницы. Ищите через search, читайте через read_page.',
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
    if (!row) throw new HttpError(401, 'Нужен токен Saturn MCP со страницы «Saturn MCP»');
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
