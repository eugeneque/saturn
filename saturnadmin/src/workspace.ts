import { randomBytes } from 'node:crypto';
import { member } from './api.ts';
import { blocks, fromMarkdown, plain, toJson } from './blocks.ts';
import { all, db, one, run, tx } from './db.ts';
import { HttpError, json, Router, str, type Ctx } from './http.ts';
import { open, seal } from './vault.ts';

/**
 * Данные веб-версии Saturn: то, что в macOS лежит в базе профиля (Data/Library.swift), здесь — на сервере,
 * по пользователю. Страницы — своя таблица (поиск, задачи, MCP), остальное — записи «вид + id + JSON».
 */
db.exec(`
CREATE TABLE IF NOT EXISTS w_pages (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id         TEXT NOT NULL,
    space_id   TEXT NOT NULL,
    folder_id  TEXT,
    title      TEXT NOT NULL DEFAULT '',
    icon       TEXT NOT NULL DEFAULT '',
    cover      TEXT NOT NULL DEFAULT '',
    content    TEXT NOT NULL DEFAULT '',
    plain      TEXT NOT NULL DEFAULT '',
    sort       REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS w_pages_updated ON w_pages(user_id, updated_at DESC);

-- space, folder, widget, setting, event, model, mailAccount, mailFolder, calAccount, meeting, mcpLog
CREATE TABLE IF NOT EXISTS w_records (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    id         TEXT NOT NULL,
    data       TEXT NOT NULL DEFAULT '{}',
    sort       REAL NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, kind, id)
);

-- Пароли почты и календарей, ключи моделей: только зашифрованными (vault.ts), наружу не отдаются.
CREATE TABLE IF NOT EXISTS w_secrets (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key     TEXT NOT NULL,
    value   TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
);
`);

export const ws = new Router();

const KINDS = new Set(['space', 'folder', 'widget', 'setting', 'event', 'model', 'mailAccount', 'mailFolder', 'calAccount', 'meeting', 'mcpLog']);
const kindOf = (v: unknown) => {
    const k = str(v, 40);
    if (!KINDS.has(k)) throw new HttpError(400, 'Неизвестный вид данных');
    return k;
};
const idOf = (v: unknown) => {
    const id = str(v, 200);
    if (!id) throw new HttpError(400, 'Нужен id');
    return id;
};
export const newId = () => randomBytes(12).toString('base64url');

// MARK: - Записи

interface RecordRow { kind: string; id: string; data: string; sort: number; updated_at: number }
const parse = (r: RecordRow) => ({ id: r.id, sort: r.sort, updated: r.updated_at, ...JSON.parse(r.data) });

export function records(userId: string, kind: string) {
    return all<RecordRow>('SELECT kind, id, data, sort, updated_at FROM w_records WHERE user_id = ? AND kind = ? ORDER BY sort, updated_at', userId, kind).map(parse);
}

export function record(userId: string, kind: string, id: string) {
    const r = one<RecordRow>('SELECT kind, id, data, sort, updated_at FROM w_records WHERE user_id = ? AND kind = ? AND id = ?', userId, kind, id);
    return r ? parse(r) : undefined;
}

export function putRecord(userId: string, kind: string, id: string, data: Record<string, unknown>, sort?: number) {
    const { id: _id, sort: _sort, updated: _u, ...rest } = data;
    run(
        `INSERT INTO w_records (user_id, kind, id, data, sort, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, kind, id) DO UPDATE SET data = excluded.data, sort = COALESCE(?, sort), updated_at = excluded.updated_at`,
        userId, kind, id, JSON.stringify(rest), sort ?? Date.now(), Date.now(), sort ?? null,
    );
}

export const deleteRecord = (userId: string, kind: string, id: string) =>
    run('DELETE FROM w_records WHERE user_id = ? AND kind = ? AND id = ?', userId, kind, id);

export const setting = (userId: string, key: string): string | undefined => record(userId, 'setting', key)?.value;

// MARK: - Страницы

interface PageRow {
    id: string; space_id: string; folder_id: string | null; title: string; icon: string; cover: string;
    content: string; sort: number; created_at: number; updated_at: number;
}
const pageMeta = (p: PageRow) => ({
    id: p.id, spaceId: p.space_id, folderId: p.folder_id, title: p.title, icon: p.icon, cover: p.cover,
    sort: p.sort, created: p.created_at, updated: p.updated_at,
});

export const pageRow = (userId: string, id: string) =>
    one<PageRow>('SELECT * FROM w_pages WHERE user_id = ? AND id = ?', userId, id);

export function pageList(userId: string) {
    return all<PageRow>('SELECT id, space_id, folder_id, title, icon, cover, sort, created_at, updated_at FROM w_pages WHERE user_id = ? ORDER BY sort, created_at', userId).map(pageMeta);
}

/** Создаёт или меняет страницу; переданные поля заменяются, остальные остаются как были. */
export function savePage(userId: string, id: string, f: Record<string, unknown>) {
    const now = Date.now();
    const old = pageRow(userId, id);
    const pick = <T>(key: string, fallback: T): T => (key in f ? (f[key] as T) : fallback);
    const content = pick('content', old?.content ?? '');
    if (typeof content !== 'string') throw new HttpError(400, 'Содержимое страницы — строка JSON');
    const row = {
        space_id: str(pick('spaceId', old?.space_id ?? ''), 200),
        folder_id: pick<string | null>('folderId', old?.folder_id ?? null) || null,
        title: str(pick('title', old?.title ?? ''), 500),
        icon: str(pick('icon', old?.icon ?? ''), 40),
        cover: str(pick('cover', old?.cover ?? ''), 4000),
        sort: Number(pick('sort', old?.sort ?? now / 1000)) || 0,
    };
    if (!row.space_id) throw new HttpError(400, 'Нужно пространство');
    // Только содержимое и заголовок считаются правкой страницы; перенос в папку дату не трогает.
    const edited = 'content' in f || 'title' in f || 'icon' in f || 'cover' in f || !old;
    run(
        `INSERT INTO w_pages (user_id, id, space_id, folder_id, title, icon, cover, content, plain, sort, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, id) DO UPDATE SET space_id = excluded.space_id, folder_id = excluded.folder_id, title = excluded.title,
            icon = excluded.icon, cover = excluded.cover, content = excluded.content, plain = excluded.plain, sort = excluded.sort,
            updated_at = excluded.updated_at`,
        userId, id, row.space_id, row.folder_id, row.title, row.icon, row.cover, content, 'content' in f || !old ? plain(content) : plainOf(userId, id),
        row.sort, Number(f.created) || old?.created_at || now, edited ? now : old!.updated_at,
    );
    return pageMeta(pageRow(userId, id)!);
}

const plainOf = (userId: string, id: string) => one<{ plain: string }>('SELECT plain FROM w_pages WHERE user_id = ? AND id = ?', userId, id)?.plain ?? '';

export function appendMarkdown(userId: string, id: string, md: string, heading?: string) {
    const p = pageRow(userId, id);
    if (!p) throw new HttpError(404, 'Страница не найдена');
    const extra = fromMarkdown(md);
    const head = heading ? [{ type: 'delimiter', data: {} }, { type: 'header', data: { text: heading, level: 3 } }] : [];
    return savePage(userId, id, { content: toJson([...blocks(p.content), ...head, ...extra]) });
}

/** Папка и всё, что внутри неё (вложенные папки и страницы). */
function folderTree(userId: string, folderId: string) {
    const folders = records(userId, 'folder');
    const ids = [folderId];
    for (let i = 0; i < ids.length; i++) for (const f of folders) if (f.parentId === ids[i]) ids.push(f.id);
    return ids;
}

function deleteFolders(userId: string, ids: string[]) {
    for (const id of ids) {
        run('DELETE FROM w_pages WHERE user_id = ? AND folder_id = ?', userId, id);
        deleteRecord(userId, 'folder', id);
    }
}

// MARK: - Поиск

/**
 * Все слова запроса должны встретиться в заголовке или тексте; заголовок весит больше.
 * Фильтр — в JS: lower() в SQLite не знает кириллицы, а база одного человека целиком помещается в память.
 */
export function search(userId: string, q: string, limit = 40) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    if (!terms.length) return [];
    const rows = all<PageRow & { plain: string }>(`SELECT id, space_id, folder_id, title, icon, cover, plain, sort, created_at, updated_at
        FROM w_pages WHERE user_id = ?`, userId);
    const count = (hay: string, t: string) => Math.min(hay.split(t).length - 1, 5);
    const scored = rows.flatMap((r) => {
        const title = r.title.toLowerCase(), body = r.plain.toLowerCase();
        if (!terms.every((t) => title.includes(t) || body.includes(t))) return [];
        return [{ r, score: terms.reduce((s, t) => s + (title.includes(t) ? 4 : 0) + count(body, t), 0) }];
    });
    return scored.sort((a, b) => b.score - a.score || b.r.updated_at - a.r.updated_at).slice(0, limit)
        .map(({ r }) => ({ page: pageMeta(r), snippet: snippet(r.plain, terms) }));
}

/** Фрагмент вокруг первого найденного слова, найденное — в ⟦скобках⟧, как сниппет FTS в macOS. */
function snippet(text: string, terms: string[]) {
    const lower = text.toLowerCase();
    const at = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0), Infinity);
    if (!Number.isFinite(at)) return '';
    const from = Math.max(0, at - 60);
    let s = (from > 0 ? '…' : '') + text.slice(from, at + 120).replace(/\s+/g, ' ') + (at + 120 < text.length ? '…' : '');
    for (const t of terms) s = s.replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `⟦${m}⟧`);
    return s;
}

// MARK: - Задачи (чек-листы со всех страниц — виджет «Задачи»)

interface Task { pageId: string; block: number; path: number[]; pageTitle: string; title: string; done: boolean }

function collect(items: any[], path: number[], page: PageRow, block: number): Task[] {
    return items.flatMap((raw, i) => {
        const item = raw && typeof raw === 'object' ? raw : { content: raw };
        const p = [...path, i];
        const title = plain(toJson([{ type: 'paragraph', data: { text: item.content ?? '' } }]));
        return [{ pageId: page.id, block, path: p, pageTitle: page.title || 'Без названия', title, done: !!item.meta?.checked },
            ...collect(item.items ?? [], p, page, block)];
    });
}

export function tasks(userId: string) {
    const pages = all<PageRow>("SELECT id, title, content, updated_at FROM w_pages WHERE user_id = ? AND content LIKE '%checklist%' ORDER BY updated_at DESC", userId);
    const list = pages.flatMap((p) => blocks(p.content).flatMap((b, i) =>
        b?.type === 'list' && b.data?.style === 'checklist' ? collect(b.data.items ?? [], [], p, i) : []));
    return list.sort((a, b) => Number(a.done) - Number(b.done));
}

function setTask(userId: string, pageId: string, block: number, path: number[], done: boolean) {
    const p = pageRow(userId, pageId);
    if (!p) throw new HttpError(404, 'Страница не найдена');
    const list = blocks(p.content);
    let items = list[block]?.data?.items;
    if (!Array.isArray(items) || !path.length) throw new HttpError(409, 'Задача уже изменилась — обновите список');
    for (let i = 0; i < path.length; i++) {
        let item = items[path[i]];
        if (item == null) throw new HttpError(409, 'Задача уже изменилась — обновите список');
        if (typeof item !== 'object') item = items[path[i]] = { content: item, meta: {}, items: [] };
        if (i === path.length - 1) item.meta = { ...item.meta, checked: done };
        else items = item.items ?? (item.items = []);
    }
    savePage(userId, pageId, { content: toJson(list) });
}

// MARK: - Маршруты

ws.on('GET', '/v1/w/bootstrap', (c) => {
    const user = member(c);
    const out: Record<string, unknown> = { pages: pageList(user.id), secrets: all<{ key: string }>('SELECT key FROM w_secrets WHERE user_id = ?', user.id).map((r) => r.key) };
    for (const k of KINDS) if (k !== 'mcpLog') out[k] = records(user.id, k);
    json(c.res, 200, out);
});

ws.on('POST', '/v1/w/records', (c) => {
    const user = member(c);
    const kind = kindOf(c.body.kind), id = idOf(c.body.id);
    const data = c.body.data && typeof c.body.data === 'object' ? (c.body.data as Record<string, unknown>) : {};
    putRecord(user.id, kind, id, data, typeof c.body.sort === 'number' ? c.body.sort : undefined);
    json(c.res, 200, record(user.id, kind, id));
});

/** Удаление. Пространство и папка уносят с собой всё содержимое, как в macOS (ON DELETE CASCADE). */
ws.on('POST', '/v1/w/records/delete', (c) => {
    const user = member(c);
    const kind = kindOf(c.body.kind), id = idOf(c.body.id);
    tx(() => {
        if (kind === 'space') {
            deleteFolders(user.id, records(user.id, 'folder').filter((f) => f.spaceId === id).map((f) => f.id));
            run('DELETE FROM w_pages WHERE user_id = ? AND space_id = ?', user.id, id);
        } else if (kind === 'folder') {
            deleteFolders(user.id, folderTree(user.id, id));
        } else if (kind === 'mailAccount' || kind === 'calAccount' || kind === 'model') {
            run('DELETE FROM w_secrets WHERE user_id = ? AND key = ?', user.id, `${kind}/${id}`);
            if (kind === 'mailAccount') run('DELETE FROM w_mail WHERE user_id = ? AND account_id = ?', user.id, id);
        } else if (kind === 'mailFolder') {
            run('UPDATE w_mail SET folder_id = NULL WHERE user_id = ? AND folder_id = ?', user.id, id);
        }
        deleteRecord(user.id, kind, id);
    });
    json(c.res, 200, { ok: true });
});

/** Несколько записей разом — первый вход (пространства и виджеты), порядок после перетаскивания. */
ws.on('POST', '/v1/w/batch', (c) => {
    const user = member(c);
    const ops = Array.isArray(c.body.ops) ? (c.body.ops as Record<string, unknown>[]).slice(0, 500) : [];
    tx(() => {
        for (const op of ops) {
            if (op.page) savePage(user.id, idOf(op.id), op.page as Record<string, unknown>);
            else putRecord(user.id, kindOf(op.kind), idOf(op.id), (op.data ?? {}) as Record<string, unknown>, typeof op.sort === 'number' ? op.sort : undefined);
        }
    });
    json(c.res, 200, { ok: true });
});

ws.on('GET', '/v1/w/pages/:id', (c) => {
    const user = member(c);
    const p = pageRow(user.id, c.params.id);
    if (!p) throw new HttpError(404, 'Страница не найдена');
    json(c.res, 200, { ...pageMeta(p), content: p.content });
});

ws.on('POST', '/v1/w/pages/:id', (c) => {
    const user = member(c);
    json(c.res, 200, savePage(user.id, idOf(c.params.id), c.body));
});

ws.on('POST', '/v1/w/pages/:id/delete', (c) => {
    const user = member(c);
    run('DELETE FROM w_pages WHERE user_id = ? AND id = ?', user.id, c.params.id);
    json(c.res, 200, { ok: true });
});

ws.on('POST', '/v1/w/pages/:id/append', (c) => {
    const user = member(c);
    json(c.res, 200, appendMarkdown(user.id, c.params.id, str(c.body.markdown, 200_000), str(c.body.heading, 200) || undefined));
});

ws.on('GET', '/v1/w/search', (c) => {
    const user = member(c);
    json(c.res, 200, { hits: search(user.id, str(c.url.searchParams.get('q'), 200)) });
});

ws.on('GET', '/v1/w/tasks', (c) => json(c.res, 200, { tasks: tasks(member(c).id) }));

ws.on('POST', '/v1/w/tasks', (c) => {
    const user = member(c);
    const path = Array.isArray(c.body.path) ? (c.body.path as unknown[]).map(Number).filter(Number.isInteger) : [];
    setTask(user.id, idOf(c.body.pageId), Number(c.body.block), path, c.body.done === true);
    json(c.res, 200, { ok: true });
});

/** Объём базы для виджета «Статистика» и тепловой карты правок. */
ws.on('GET', '/v1/w/stats', (c) => {
    const user = member(c);
    const rows = all<{ plain: string; updated_at: number; created_at: number }>('SELECT plain, updated_at, created_at FROM w_pages WHERE user_id = ?', user.id);
    const words = rows.reduce((n, r) => n + (r.plain.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0);
    json(c.res, 200, { pages: rows.length, words, edits: rows.map((r) => r.updated_at), created: rows.map((r) => r.created_at) });
});

/** Секреты: пишутся, но не читаются — пользуется ими только сервер (почта, календари, модели). */
ws.on('POST', '/v1/w/secrets', (c) => {
    const user = member(c);
    const key = str(c.body.key, 200);
    if (!/^(mailAccount|calAccount|model)\/[\w-]+$/.test(key)) throw new HttpError(400, 'Неизвестный секрет');
    if (typeof c.body.value === 'string' && c.body.value) {
        run('INSERT INTO w_secrets (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value',
            user.id, key, seal(c.body.value));
    } else {
        run('DELETE FROM w_secrets WHERE user_id = ? AND key = ?', user.id, key);
    }
    json(c.res, 200, { ok: true });
});

export function secret(userId: string, key: string) {
    const row = one<{ value: string }>('SELECT value FROM w_secrets WHERE user_id = ? AND key = ?', userId, key);
    return row ? open(row.value) : '';
}
