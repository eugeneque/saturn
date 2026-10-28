import { member } from './api.ts';
import { randomToken, tokenHash } from './auth.ts';
import { blocks, fromMarkdown, markdown, toJson } from './blocks.ts';
import { all, db, one, run } from './db.ts';
import { HttpError, json, Router, type Ctx } from './http.ts';
import { newId, pageList, pageRow, putRecord, records, savePage, search, setting, ws } from './workspace.ts';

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

/** id по id или по названию (без учёта регистра). */
function resolve(userId: string, kind: 'space' | 'folder', key: string) {
    const k = key.toLowerCase();
    return records(userId, kind).find((r) => r.id === key || String(r.name).toLowerCase() === k)?.id as string | undefined;
}

function call(userId: string, name: string, a: Record<string, any>): [string, boolean] {
    if (setting(userId, 'mcp.enabled') === '0') return ['Доступ агентов к Saturn выключен в приложении.', false];
    if (['create_page', 'append_to_page'].includes(name) && setting(userId, 'mcp.write') !== '1') {
        return ['Запись запрещена. Пользователь может разрешить её в Saturn → Saturn MCP.', false];
    }
    switch (name) {
        case 'list_spaces': {
            const pages = pageList(userId);
            const folders = records(userId, 'folder');
            const lines = records(userId, 'space').map((s) => {
                const names = folders.filter((f) => f.spaceId === s.id).map((f) => f.name).sort();
                return `- ${s.name} (id: ${s.id}, страниц: ${pages.filter((p) => p.spaceId === s.id).length})` + (names.length ? `\n  папки: ${names.join(', ')}` : '');
            });
            return [lines.length ? lines.join('\n') : 'Пространств нет.', true];
        }
        case 'list_pages': {
            let list = pageList(userId);
            if (a.folder) {
                const f = resolve(userId, 'folder', String(a.folder));
                if (!f) return [`Папка «${a.folder}» не найдена.`, false];
                list = list.filter((p) => p.folderId === f);
            } else if (a.space) {
                const s = resolve(userId, 'space', String(a.space));
                if (!s) return [`Пространство «${a.space}» не найдено.`, false];
                list = list.filter((p) => p.spaceId === s);
            }
            const rows = list.sort((x, y) => y.updated - x.updated).slice(0, 50)
                .map((p) => `- ${p.title || 'Без названия'} (id: ${p.id}, изменена ${new Date(p.updated).toISOString()})`);
            return [rows.length ? rows.join('\n') : 'Страниц нет.', true];
        }
        case 'search': {
            const hits = search(userId, String(a.query ?? ''), Number(a.limit) || 10);
            if (!String(a.query ?? '').trim()) return ['Пустой запрос.', false];
            const rows = hits.map((h) => `- ${h.page.title} (id: ${h.page.id})\n  ${h.snippet.replace(/[⟦⟧]/g, '**')}`);
            return [rows.length ? rows.join('\n') : 'Ничего не найдено.', true];
        }
        case 'read_page': {
            const p = pageRow(userId, String(a.id ?? ''));
            return p ? [`# ${p.title}\n\n${markdown(p.content)}`, true] : ['Страница не найдена.', false];
        }
        case 'create_page': {
            const s = resolve(userId, 'space', String(a.space ?? ''));
            if (!s) return ['Пространство не найдено.', false];
            const f = a.folder ? resolve(userId, 'folder', String(a.folder)) ?? null : null;
            const id = newId();
            savePage(userId, id, { spaceId: s, folderId: f, title: String(a.title ?? ''), content: toJson(fromMarkdown(String(a.markdown ?? ''))) });
            return [`Страница создана, id: ${id}`, true];
        }
        case 'append_to_page': {
            const p = pageRow(userId, String(a.id ?? ''));
            if (!p) return ['Страница не найдена.', false];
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
