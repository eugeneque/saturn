import { randomBytes } from 'node:crypto';
import { member } from './api.ts';
import { blocks, fromMarkdown, plain, toJson } from './blocks.ts';
import { bearer, findSession } from './auth.ts';
import { addColumn, all, db, one, run, tx } from './db.ts';
import { HttpError, json, Router, str, type Ctx } from './http.ts';
import { open, seal } from './vault.ts';
import { mergePage } from './merge.ts';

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

-- Что удалено — чтобы приложения (macOS) убрали это у себя при синхронизации. kind: page или вид записи.
CREATE TABLE IF NOT EXISTS w_deleted (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    id         TEXT NOT NULL,
    deleted_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, kind, id)
);
CREATE INDEX IF NOT EXISTS w_deleted_at ON w_deleted(user_id, deleted_at);
CREATE INDEX IF NOT EXISTS w_records_updated ON w_records(user_id, updated_at);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS w_public_pages (
    user_id TEXT NOT NULL, page_id TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
    PRIMARY KEY(user_id, page_id),
    FOREIGN KEY(user_id, page_id) REFERENCES w_pages(user_id, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS w_page_recovery(user_id TEXT NOT NULL, source_id TEXT NOT NULL, recovery_id TEXT NOT NULL, copy_id TEXT NOT NULL, PRIMARY KEY(user_id, source_id, recovery_id));
CREATE TABLE IF NOT EXISTS w_space_members (owner_id TEXT NOT NULL, space_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(owner_id, space_id, user_id));
-- Доступ к отдельной странице: страница остаётся в «Личном» пространстве владельца, у приглашённого висит в «Сторонних».
CREATE TABLE IF NOT EXISTS w_page_shares (owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, page_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, PRIMARY KEY(owner_id, page_id, user_id));
CREATE TABLE IF NOT EXISTS w_space_invites (token_hash TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, space_id TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS w_space_email_invites (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, space_id TEXT NOT NULL, sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, email TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, decided_at INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS w_invite_pending ON w_space_email_invites(owner_id, space_id, email) WHERE status='pending';
`);

// updated_at страницы — время правки текста; changed_at — любое изменение (и перенос), по нему отдаются изменения.
addColumn('w_pages', 'changed_at', 'INTEGER NOT NULL DEFAULT 0');
db.exec('CREATE INDEX IF NOT EXISTS w_pages_changed ON w_pages(user_id, changed_at)');

export const ws = new Router();

const KINDS = new Set(['space', 'folder', 'widget', 'setting', 'event', 'model', 'mailAccount', 'mailFolder', 'calAccount', 'meeting', 'mcpLog', 'task']);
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
    run('DELETE FROM w_deleted WHERE user_id = ? AND kind = ? AND id = ?', userId, kind, id);
    run(
        `INSERT INTO w_records (user_id, kind, id, data, sort, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, kind, id) DO UPDATE SET data = excluded.data, sort = COALESCE(?, sort), updated_at = excluded.updated_at`,
        userId, kind, id, JSON.stringify(rest), sort ?? Date.now(), Date.now(), sort ?? null,
    );
}

export function deleteRecord(userId: string, kind: string, id: string) {
    const spaceId = kind === 'space' ? id : kind === 'folder' ? record(userId, 'folder', id)?.spaceId : undefined;
    if (spaceId) notifyDeleted(userId, String(spaceId), kind, id);
    run('DELETE FROM w_records WHERE user_id = ? AND kind = ? AND id = ?', userId, kind, id);
    tombstone(userId, kind, id);
}

export const tombstone = (userId: string, kind: string, id: string) =>
    run(`INSERT INTO w_deleted (user_id, kind, id, deleted_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, kind, id) DO UPDATE SET deleted_at = excluded.deleted_at`, userId, kind, id, Date.now());

export const setting = (userId: string, key: string): string | undefined => record(userId, 'setting', key)?.value;

// MARK: - Страницы

interface PageRow {
    id: string; space_id: string; folder_id: string | null; title: string; icon: string; cover: string;
    content: string; sort: number; created_at: number; updated_at: number; changed_at: number;
}
const pageMeta = (p: PageRow) => ({
    id: p.id, spaceId: p.space_id, folderId: p.folder_id, title: p.title, icon: p.icon, cover: p.cover,
    sort: p.sort, created: p.created_at, updated: p.updated_at, changed: p.changed_at,
});

export const pageRow = (userId: string, id: string) =>
    one<PageRow>('SELECT * FROM w_pages WHERE user_id = ? AND id = ?', userId, id);

export function pageList(userId: string) {
    return all<PageRow>('SELECT id, space_id, folder_id, title, icon, cover, sort, created_at, updated_at, changed_at FROM w_pages WHERE user_id = ? ORDER BY sort, created_at', userId).map(pageMeta);
}

// Старые клиенты не должны обходить объединение и заменять общую страницу целиком.
function requireMergeForShared(owner: string, id: string) {
    const page = pageRow(owner, id);
    const sharedSpace = page && one('SELECT 1 FROM w_space_members WHERE owner_id = ? AND space_id = ? LIMIT 1', owner, page.space_id);
    const sharedPage = one('SELECT 1 FROM w_page_shares WHERE owner_id = ? AND page_id = ? LIMIT 1', owner, id);
    if (sharedSpace || sharedPage) {
        throw new HttpError(409, 'Обновите приложение: общие страницы сохраняются с объединением изменений', 'merge_required');
    }
}

/**
 * Создаёт или меняет страницу; переданные поля заменяются, остальные остаются как были.
 * `updated` — время правки с устройства (синхронизация macOS), иначе — сейчас.
 */
export function savePage(userId: string, id: string, f: Record<string, unknown>, updated?: number) {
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
    run('DELETE FROM w_deleted WHERE user_id = ? AND kind = ? AND id = ?', userId, 'page', id);
    run(
        `INSERT INTO w_pages (user_id, id, space_id, folder_id, title, icon, cover, content, plain, sort, created_at, updated_at, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, id) DO UPDATE SET space_id = excluded.space_id, folder_id = excluded.folder_id, title = excluded.title,
            icon = excluded.icon, cover = excluded.cover, content = excluded.content, plain = excluded.plain, sort = excluded.sort,
            updated_at = excluded.updated_at, changed_at = excluded.changed_at`,
        userId, id, row.space_id, row.folder_id, row.title, row.icon, row.cover, content, 'content' in f || !old ? plain(content) : plainOf(userId, id),
        row.sort, Number(f.created) || old?.created_at || now, updated ?? (edited ? now : old!.updated_at), now,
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
    for (let i = 0; i < ids.length; i++) for (const f of folders) if (f.parentId === ids[i] && !ids.includes(f.id)) ids.push(f.id);
    return ids;
}

export function deletePage(userId: string, id: string) {
    const old = pageRow(userId, id);
    if (old) notifyDeleted(userId, old.space_id, 'page', id);
    run('DELETE FROM w_pages WHERE user_id = ? AND id = ?', userId, id);
    run('DELETE FROM w_page_shares WHERE owner_id = ? AND page_id = ?', userId, id);
    tombstone(userId, 'page', id);
}

const deletePagesWhere = (userId: string, column: 'folder_id' | 'space_id', value: string) => {
    for (const { id } of all<{ id: string }>(`SELECT id FROM w_pages WHERE user_id = ? AND ${column} = ?`, userId, value)) deletePage(userId, id);
};

function deleteFolders(userId: string, ids: string[]) {
    for (const id of ids) {
        deletePagesWhere(userId, 'folder_id', id);
        deleteRecord(userId, 'folder', id);
    }
}

/** Удаление записи. Пространство и папка уносят с собой всё содержимое, как в macOS (ON DELETE CASCADE). Вызывать в tx. */
function removeRecord(userId: string, kind: string, id: string) {
    if (kind === 'space') {
        deleteFolders(userId, records(userId, 'folder').filter((f) => f.spaceId === id).map((f) => f.id));
        deletePagesWhere(userId, 'space_id', id);
    } else if (kind === 'folder') {
        deleteFolders(userId, folderTree(userId, id));
    } else if (kind === 'mailAccount' || kind === 'calAccount' || kind === 'model') {
        run('DELETE FROM w_secrets WHERE user_id = ? AND key = ?', userId, `${kind}/${id}`);
        if (kind === 'mailAccount') run('DELETE FROM w_mail WHERE user_id = ? AND account_id = ?', userId, id);
    } else if (kind === 'mailFolder') {
        run('UPDATE w_mail SET folder_id = NULL WHERE user_id = ? AND folder_id = ?', userId, id);
    }
    deleteRecord(userId, kind, id);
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

function setTask(userId: string, pageId: string, block: number, path: number[], expectedTitle: string, done: boolean) {
    const p = pageRow(userId, pageId);
    if (!p) throw new HttpError(404, 'Страница не найдена');
    const list = blocks(p.content);
    let items = list[block]?.data?.items;
    if (!Array.isArray(items) || !path.length) throw new HttpError(409, 'Задача уже изменилась — обновите список');
    for (let i = 0; i < path.length; i++) {
        let item = items[path[i]];
        if (item == null) throw new HttpError(409, 'Задача уже изменилась — обновите список');
        if (typeof item !== 'object') item = items[path[i]] = { content: item, meta: {}, items: [] };
        if (i === path.length - 1) {
            const title = plain(toJson([{ type: 'paragraph', data: { text: item.content ?? '' } }]));
            if (title !== expectedTitle) throw new HttpError(409, 'Задача уже изменилась — обновите список');
            item.meta = { ...item.meta, checked: done };
        } else {
            items = item.items ?? (item.items = []);
            if (!Array.isArray(items)) throw new HttpError(409, 'Задача уже изменилась — обновите список');
        }
    }
    savePage(userId, pageId, { content: toJson(list) });
}

function notifyDeleted(owner: string, space: string, kind: string, id: string) {
    for (const m of all<{user_id: string}>('SELECT user_id FROM w_space_members WHERE owner_id=? AND space_id=?', owner, space)) tombstone(m.user_id, kind, id);
}

// Пространство хранится у владельца; участники получают доступ только к его содержимому.
function spaceOwner(userId: string, spaceId: string): string {
    if (record(userId, 'space', spaceId)) return userId;
    const m = one<{owner_id: string}>(`SELECT m.owner_id FROM w_space_members m JOIN w_records r ON r.user_id=m.owner_id AND r.kind='space' AND r.id=m.space_id WHERE m.user_id=? AND m.space_id=?`, userId, spaceId);
    if (!m) throw new HttpError(404, 'Пространство не найдено');
    return m.owner_id;
}
function itemOwner(userId: string, kind: 'page' | 'folder', id: string): string {
    if (kind === 'page' ? pageRow(userId, id) : record(userId, kind, id)) return userId;
    const members = all<{owner_id: string; space_id: string}>('SELECT owner_id, space_id FROM w_space_members WHERE user_id=?', userId);
    for (const m of members) {
        const item = kind === 'page' ? pageRow(m.owner_id, id) : record(m.owner_id, kind, id);
        if (item && (kind === 'page' ? (item as PageRow).space_id : (item as any).spaceId) === m.space_id && record(m.owner_id, 'space', m.space_id)) return m.owner_id;
    }
    if (kind === 'page') {
        // Доступ по приглашению на страницу: страница лежит у владельца в его пространстве.
        const sh = one<{owner_id: string}>('SELECT owner_id FROM w_page_shares WHERE user_id=? AND page_id=?', userId, id);
        if (sh && pageRow(sh.owner_id, id)) return sh.owner_id;
    }
    throw new HttpError(404, 'Объект не найден');
}
/** Доступ к странице: владелец, участник пространства или приглашённый на страницу. Приглашённый редактирует содержимое, но не управляет страницей. */
export function pageAccess(userId: string, id: string): { owner: string; via: 'own' | 'space' | 'share' } {
    if (pageRow(userId, id)) return { owner: userId, via: 'own' };
    const members = all<{owner_id: string; space_id: string}>('SELECT owner_id, space_id FROM w_space_members WHERE user_id=?', userId);
    for (const m of members) {
        const p = pageRow(m.owner_id, id);
        if (p && p.space_id === m.space_id && record(m.owner_id, 'space', m.space_id)) return { owner: m.owner_id, via: 'space' };
    }
    const sh = one<{owner_id: string}>('SELECT owner_id FROM w_page_shares WHERE user_id=? AND page_id=?', userId, id);
    if (sh && pageRow(sh.owner_id, id)) return { owner: sh.owner_id, via: 'share' };
    throw new HttpError(404, 'Страница не найдена');
}
function shared(userId: string) {
    return all<{owner_id: string; space_id: string}>(`SELECT m.owner_id, m.space_id FROM w_space_members m JOIN w_records r ON r.user_id=m.owner_id AND r.kind='space' AND r.id=m.space_id WHERE m.user_id=? AND m.owner_id<>m.user_id`, userId);
}
/** Командные пространства (Teamspaces в сайдбаре): свои, куда кого-то пригласили, и чужие, куда пригласили нас. Остальные — личные. */
function teamSpaces(userId: string) {
    const own = all<{ space_id: string }>(`SELECT space_id FROM w_space_members WHERE owner_id=?
        UNION SELECT space_id FROM w_space_email_invites WHERE owner_id=? AND status IN ('pending', 'accepted')`, userId, userId).map(r => r.space_id);
    return [...new Set([...own, ...shared(userId).map(m => m.space_id)])];
}
function pendingInvites(email: string) {
    return all<{id: string; space_id: string; sender_name: string; sender_email: string; data: string; created_at: number}>(`SELECT i.id, i.space_id, u.name AS sender_name, u.email AS sender_email, r.data, i.created_at
        FROM w_space_email_invites i JOIN users u ON u.id=i.sender_id
        JOIN w_records r ON r.user_id=i.owner_id AND r.kind='space' AND r.id=i.space_id
        WHERE i.email=? AND i.status='pending' ORDER BY i.created_at DESC`, email.toLowerCase())
        .map(i => ({ id: i.id, spaceId: i.space_id, spaceName: JSON.parse(i.data).name || 'Пространство', senderName: i.sender_name, senderEmail: i.sender_email, created: i.created_at }));
}
ws.on('GET', '/v1/w/invites', c => json(c.res, 200, { invitations: pendingInvites(member(c).email) }));
ws.on('POST', '/v1/w/invites', c => {
    const user = member(c), spaceId = idOf(c.body.spaceId);
    const owner = spaceOwner(user.id, spaceId);
    const email = str(c.body.email, 320).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Укажите корректную почту');
    if (email === user.email.toLowerCase()) throw new HttpError(400, 'Нельзя пригласить себя');
    const target = one<{id: string}>('SELECT id FROM users WHERE lower(email)=?', email);
    if (target && (target.id === owner || one('SELECT 1 FROM w_space_members WHERE owner_id=? AND space_id=? AND user_id=?', owner, spaceId, target.id))) throw new HttpError(409, 'Этот пользователь уже участвует в пространстве');
    const existing = one('SELECT 1 FROM w_space_email_invites WHERE owner_id=? AND space_id=? AND email=? AND status=\'pending\'', owner, spaceId, email);
    if (existing) throw new HttpError(409, 'Приглашение уже отправлено');
    run('INSERT INTO w_space_email_invites (id, owner_id, space_id, sender_id, email, created_at) VALUES (?, ?, ?, ?, ?, ?)', newId(), owner, spaceId, user.id, email, Date.now());
    json(c.res, 200, { ok: true });
});
ws.on('POST', '/v1/w/invites/:id/respond', c => {
    const user = member(c), id = idOf(c.params.id), action = str(c.body.action, 20);
    if (action !== 'accept' && action !== 'decline') throw new HttpError(400, 'Выберите действие');
    const invite = one<{owner_id: string; space_id: string}>('SELECT owner_id, space_id FROM w_space_email_invites WHERE id=? AND email=? AND status=\'pending\'', id, user.email.toLowerCase());
    if (!invite || !record(invite.owner_id, 'space', invite.space_id)) throw new HttpError(404, 'Приглашение не найдено');
    tx(() => {
        if (action === 'accept' && invite.owner_id !== user.id) run('INSERT OR IGNORE INTO w_space_members VALUES (?, ?, ?)', invite.owner_id, invite.space_id, user.id);
        run('UPDATE w_space_email_invites SET status=?, decided_at=? WHERE id=? AND status=\'pending\'', action === 'accept' ? 'accepted' : 'declined', Date.now(), id);
    });
    json(c.res, 200, { ok: true, spaceId: invite.space_id });
});

// Короткоживущие сеансы редактора, отдельно от данных страницы.
const presence = new Map<string, { owner: string; page: string; user: string; session: string; name: string; block: string; at: number }>();
ws.on('POST', '/v1/w/pages/:id/presence', c => {
    const user = member(c), page = idOf(c.params.id), owner = itemOwner(user.id, 'page', page);
    const session = str(c.body.session, 100);
    if (!/^[A-Za-z0-9-]{16,100}$/.test(session)) throw new HttpError(400, 'Неверный сеанс');
    const now = Date.now(), key = `${user.id}/${session}`;
    for (const [k, v] of presence) if (v.at < now - 30_000) presence.delete(k);
    if (c.body.leave === true) presence.delete(key);
    else presence.set(key, { owner, page, user: user.id, session, name: user.name || user.email, block: str(c.body.block, 200), at: now });
    const participants = [...presence.values()].filter(v => v.owner === owner && v.page === page && v.user !== user.id)
        .map(v => ({ userId: v.user, name: v.name, block: v.block }));
    json(c.res, 200, { participants });
});

// MARK: - Маршруты

ws.on('GET', '/v1/w/bootstrap', (c) => {
    const user = member(c);
    const out: Record<string, unknown> = { invitations: pendingInvites(user.email), team: teamSpaces(user.id), pages: pageList(user.id), secrets: all<{ key: string }>('SELECT key FROM w_secrets WHERE user_id = ?', user.id).map((r) => r.key) };
    for (const k of KINDS) if (k !== 'mcpLog') out[k] = records(user.id, k);
    for (const m of shared(user.id)) {
        (out.space as any[]).push({ ...record(m.owner_id, 'space', m.space_id), shared: true });
        (out.folder as any[]).push(...records(m.owner_id, 'folder').filter(f => f.spaceId === m.space_id));
        (out.pages as any[]).push(...pageList(m.owner_id).filter(p => p.spaceId === m.space_id));
    }
    // Страницы, куда пригласили напрямую: остаются у владельца в его пространстве, у приглашённого — в «Сторонних».
    out.sharedPages = all<{owner_id: string; page_id: string}>(
        'SELECT s.owner_id, s.page_id FROM w_page_shares s JOIN w_pages p ON p.user_id = s.owner_id AND p.id = s.page_id WHERE s.user_id = ?', user.id)
        .map((s) => {
            const p = pageRow(s.owner_id, s.page_id)!;
            const o = one<{name: string | null; email: string}>('SELECT name, email FROM users WHERE id = ?', s.owner_id)!;
            return { ...pageMeta(p), owner: { id: s.owner_id, name: o.name || '', email: o.email } };
        });
    // Участники командных пространств (для назначения задач): владелец + члены.
    const members: Record<string, {id: string; name: string; email: string}[]> = {};
    for (const sid of out.team as string[]) {
        const owner = spaceOwner(user.id, sid);
        const ids = [...new Set([owner, ...all<{user_id: string}>('SELECT user_id FROM w_space_members WHERE owner_id = ? AND space_id = ?', owner, sid).map(r => r.user_id)])];
        members[sid] = ids.map((id) => {
            const u = one<{name: string | null; email: string}>('SELECT name, email FROM users WHERE id = ?', id)!;
            return { id, name: u.name || '', email: u.email };
        });
    }
    out.members = members;
    json(c.res, 200, out);
});

ws.on('POST', '/v1/w/records', (c) => {
    const user = member(c);
    const kind = kindOf(c.body.kind), id = idOf(c.body.id);
    const data = c.body.data && typeof c.body.data === 'object' ? (c.body.data as Record<string, unknown>) : {};
    let owner = user.id;
    if (kind === 'space') { try { owner = spaceOwner(user.id, id); } catch { /* новое пространство */ } }
    if (kind === 'folder') {
        const existing = (() => { try { return itemOwner(user.id, 'folder', id); } catch { return null; } })();
        owner = spaceOwner(user.id, idOf(data.spaceId));
        if (!existing && record(owner, 'folder', id)) throw new HttpError(409, 'Идентификатор уже занят');
        if (data.parentId) { const parent = record(owner, 'folder', idOf(data.parentId)); if (!parent || parent.spaceId !== data.spaceId || parent.id === id) throw new HttpError(400, 'Неверная родительская папка'); }
        if (data.type === 'project' && data.parentId) throw new HttpError(400, 'Проект создаётся только в корне пространства');
        if (existing && record(existing, 'folder', id)?.spaceId !== data.spaceId) throw new HttpError(400, 'Перенос папки между пространствами невозможен');
        if (existing && existing !== owner) throw new HttpError(400, 'Перенос между владельцами невозможен');
    }
    const { shared: _shared, ...clean } = data;
    putRecord(owner, kind, id, clean, typeof c.body.sort === 'number' ? c.body.sort : undefined);
    // Владелец командного пространства — его участник: нужно для bootstrap.members и инвайтов.
    if (kind === 'space' && clean.type === 'team') run('INSERT OR IGNORE INTO w_space_members VALUES (?, ?, ?)', owner, id, user.id);
    json(c.res, 200, record(owner, kind, id));
});

ws.on('POST', '/v1/w/records/delete', (c) => {
    const user = member(c);
    const kind = kindOf(c.body.kind), id = idOf(c.body.id);
    const owner = kind === 'folder' ? itemOwner(user.id, 'folder', id) : user.id;
    if (kind === 'space' && !record(user.id, 'space', id)) throw new HttpError(403, 'Удалить пространство может только владелец');
    tx(() => { removeRecord(owner, kind, id); if (kind === 'space') { run('DELETE FROM w_space_members WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_space_invites WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_space_email_invites WHERE owner_id=? AND space_id=?', owner, id); } });
    json(c.res, 200, { ok: true });
});

/** Несколько записей разом — первый вход (пространства и виджеты), порядок после перетаскивания. */
ws.on('POST', '/v1/w/batch', (c) => {
    const user = member(c);
    const ops = Array.isArray(c.body.ops) ? (c.body.ops as Record<string, unknown>[]).slice(0, 500) : [];
    tx(() => {
        for (const op of ops) {
            const id = idOf(op.id);
            if (op.page) {
                const data = op.page as Record<string, unknown>;
                let owner: string;
                try { owner = itemOwner(user.id, 'page', id); } catch { owner = spaceOwner(user.id, idOf(data.spaceId)); }
                if (pageRow(owner, id)) requireMergeForShared(owner, id);
                savePage(owner, id, data);
            } else {
                const kind = kindOf(op.kind), data = (op.data ?? {}) as Record<string, unknown>;
                let owner = user.id;
                if (kind === 'space') { try { owner = spaceOwner(user.id, id); } catch { /* новое пространство */ } }
                if (kind === 'folder') {
                    try { owner = itemOwner(user.id, 'folder', id); } catch { owner = spaceOwner(user.id, idOf(data.spaceId)); }
                }
                const { shared: _shared, ...clean } = data;
                putRecord(owner, kind, id, clean, typeof op.sort === 'number' ? op.sort : undefined);
            }
        }
    });
    json(c.res, 200, { ok: true });
});

// Публиковать можно собственные страницы и страницы общих пространств, где пользователь участник; токен не раскрывает владельца.
ws.on('GET', '/v1/w/pages/:id/public', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share') throw new HttpError(403, 'Публиковать страницу может владелец');
    const link = one<{token: string}>('SELECT token FROM w_public_pages WHERE user_id=? AND page_id=?', owner, id);
    json(c.res, 200, { token: link?.token ?? null });
});
ws.on('POST', '/v1/w/pages/:id/public', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share') throw new HttpError(403, 'Публиковать страницу может владелец');
    if (c.body.revoke === true) {
        run('DELETE FROM w_public_pages WHERE user_id=? AND page_id=?', owner, id);
        return json(c.res, 200, { token: null });
    }
    run('INSERT OR IGNORE INTO w_public_pages(user_id, page_id, token) VALUES (?, ?, ?)', owner, id, randomBytes(32).toString('base64url'));
    const link = one<{token: string}>('SELECT token FROM w_public_pages WHERE user_id=? AND page_id=?', owner, id)!;
    json(c.res, 200, { token: link.token });
});
/** Комментарии к тексту — внутреннее обсуждение: по публичной ссылке не отдаются ни ветки, ни метки в тексте. */
function publicContent(content: string) {
    try {
        const doc = JSON.parse(content);
        if (!doc || typeof doc !== 'object') return content;
        delete doc.comments;
        return JSON.stringify(doc).replace(/<ins\b[^>]*>|<\/ins>/g, '');
    } catch { return content; }
}
ws.on('GET', '/v1/w/public/:token', c => {
    const link = one<{user_id: string; page_id: string}>('SELECT user_id, page_id FROM w_public_pages WHERE token=?', c.params.token);
    const p = link && pageRow(link.user_id, link.page_id);
    if (!p) throw new HttpError(404, 'Страница недоступна');
    c.res.setHeader('cache-control', 'no-store');
    const pref = (key: string) => setting(link!.user_id, `page.${link!.page_id}.${key}`) === '1';
    json(c.res, 200, { title: p.title, icon: p.icon, cover: p.cover, content: publicContent(p.content), wide: pref('wide'), smallText: pref('smallText') });
});

ws.on('GET', '/v1/w/pages/:id', (c) => {
    const user = member(c);
    const p = pageRow(itemOwner(user.id, 'page', c.params.id), c.params.id);
    if (!p) throw new HttpError(404, 'Страница не найдена');
    json(c.res, 200, { ...pageMeta(p), content: p.content });
});

// MARK: - Доступ к странице по приглашению («Сторонние» у приглашённого)

/** Кто имеет доступ к странице по приглашению. Видит владелец и участники пространства. */
ws.on('GET', '/v1/w/pages/:id/shares', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share') throw new HttpError(403, 'Управлять доступом может владелец страницы');
    const shares = all<{user_id: string; name: string | null; email: string}>(
        'SELECT s.user_id, u.name, u.email FROM w_page_shares s JOIN users u ON u.id = s.user_id WHERE s.owner_id = ? AND s.page_id = ? ORDER BY s.created_at', owner, id)
        .map(s => ({ userId: s.user_id, name: s.name || '', email: s.email }));
    json(c.res, 200, { shares });
});
ws.on('POST', '/v1/w/pages/:id/share', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share') throw new HttpError(403, 'Управлять доступом может владелец страницы');
    const email = str(c.body.email, 320).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Укажите корректную почту');
    if (email === user.email.toLowerCase()) throw new HttpError(400, 'Это ваша страница');
    const target = one<{id: string}>('SELECT id FROM users WHERE lower(email) = ?', email);
    if (!target) throw new HttpError(404, 'Пользователь с такой почтой не зарегистрирован в Saturn');
    if (target.id === owner) throw new HttpError(400, 'Это ваша страница');
    run('INSERT OR IGNORE INTO w_page_shares (owner_id, page_id, user_id, created_at) VALUES (?, ?, ?, ?)', owner, id, target.id, Date.now());
    json(c.res, 200, { ok: true });
});
ws.on('POST', '/v1/w/pages/:id/share/delete', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share') throw new HttpError(403, 'Управлять доступом может владелец страницы');
    const email = str(c.body.email, 320).trim().toLowerCase();
    const target = one<{id: string}>('SELECT id FROM users WHERE lower(email) = ?', email);
    if (!target) throw new HttpError(404, 'Пользователь не найден');
    run('DELETE FROM w_page_shares WHERE owner_id = ? AND page_id = ? AND user_id = ?', owner, id, target.id);
    json(c.res, 200, { ok: true });
});

/** Трёхстороннее объединение страницы: база, локальные изменения и актуальная серверная версия. */
ws.on('POST', '/v1/w/pages/:id/recover', c => {
    const user = member(c), id = idOf(c.params.id), recoveryId = idOf(c.body.recoveryId);
    const local = c.body.local;
    if (!local || typeof local !== 'object' || Array.isArray(local)) throw new HttpError(400, 'Нужна локальная версия');
    const value = local as Record<string, unknown>;
    let owner: string, source: PageRow | undefined;
    try {
        owner = itemOwner(user.id, 'page', id);
        source = pageRow(owner, id)!;
    } catch {
        if (one('SELECT 1 FROM w_deleted WHERE user_id=? AND kind=\'page\' AND id=?', user.id, id)) owner = user.id;
        else {
            const deleted = one<{ owner_id: string }>(`SELECT m.owner_id FROM w_space_members m
                JOIN w_deleted d ON d.user_id=m.owner_id AND d.kind='page' AND d.id=?
                WHERE m.user_id=? LIMIT 1`, id, user.id);
            if (!deleted) throw new HttpError(404, 'Страница не найдена');
            owner = deleted.owner_id;
        }
        const spaceId = str(value.spaceId, 200);
        if (!spaceId || spaceOwner(user.id, spaceId) !== owner) throw new HttpError(404, 'Страница не найдена');
    }
    let copyId = one<{ copy_id: string }>('SELECT copy_id FROM w_page_recovery WHERE user_id = ? AND source_id = ? AND recovery_id = ?', user.id, id, recoveryId)?.copy_id;
    if (!copyId) copyId = randomBytes(16).toString('hex');
    tx(() => {
        // delete/edit: исходный id тоже восстанавливаем, иначе клиент снова получит 404 при следующей отправке.
        if (!source) {
            savePage(owner, id, { content: value.content, title: value.title, icon: value.icon || '', cover: value.cover || '', spaceId: value.spaceId, folderId: value.folderId, sort: value.sort, created: value.created });
            source = pageRow(owner, id)!;
        }
        if (!one('SELECT 1 FROM w_page_recovery WHERE user_id=? AND source_id=? AND recovery_id=?', user.id, id, recoveryId)) {
            savePage(owner, copyId!, { content: value.content, title: `${str(value.title, 450)} — восстановленная копия`, icon: value.icon || '', cover: value.cover || '', spaceId: source!.space_id, folderId: source!.folder_id });
            run('INSERT INTO w_page_recovery(user_id, source_id, recovery_id, copy_id) VALUES(?, ?, ?, ?)', user.id, id, recoveryId, copyId!);
        }
    });
    source = pageRow(owner, id);
    const copy = pageRow(owner, copyId);
    if (!source || !copy) throw new HttpError(409, 'Восстановленная копия была удалена');
    json(c.res, 200, { copy: { ...pageMeta(copy), content: copy.content }, page: { ...pageMeta(source), content: source.content } });
});

ws.on('POST', '/v1/w/pages/:id/merge', c => {
    const user = member(c), id = idOf(c.params.id), owner = itemOwner(user.id, 'page', id);
    const old = pageRow(owner, id)!;
    const base = c.body.base, patch = c.body.patch;
    if (!base || typeof base !== 'object' || Array.isArray(base) || !patch || typeof patch !== 'object' || Array.isArray(patch)) throw new HttpError(400, 'Нужна базовая версия страницы');
    const current = { ...pageMeta(old), content: old.content };
    const fields = ['content', 'title', 'icon', 'cover', 'spaceId', 'folderId', 'sort'];
    const change = Object.fromEntries(Object.entries(patch).filter(([key]) => fields.includes(key)));
    if (Object.keys(change).some(key => !(key in (base as object)))) throw new HttpError(400, 'Неполная базовая версия страницы');
    const merged = mergePage(base as Record<string, unknown>, change, current);
    const target = String(merged.spaceId ?? old.space_id);
    if (spaceOwner(user.id, target) !== owner || (owner !== user.id && target !== old.space_id)) throw new HttpError(403, 'Нет доступа к пространству');
    const folderId = merged.folderId === undefined ? old.folder_id : merged.folderId;
    if (folderId) { const folder = record(owner, 'folder', idOf(folderId)); if (!folder || folder.spaceId !== target) throw new HttpError(400, 'Неверная папка'); }
    savePage(owner, id, merged, Math.max(Date.now(), old.updated_at + 1));
    const saved = pageRow(owner, id)!;
    json(c.res, 200, { ...pageMeta(saved), content: saved.content });
});

ws.on('POST', '/v1/w/pages/:id', (c) => {
    const user = member(c);
    const id = idOf(c.params.id);
    let owner: string;
    try { owner = itemOwner(user.id, 'page', id); } catch { owner = spaceOwner(user.id, idOf(c.body.spaceId)); }
    if (owner !== user.id && pageRow(owner, id)) {
        const existing = pageRow(owner, id)!;
        const viaShare = !!one('SELECT 1 FROM w_page_shares WHERE owner_id=? AND page_id=? AND user_id=?', owner, id, user.id);
        if (!viaShare && spaceOwner(user.id, existing.space_id) !== owner) throw new HttpError(404, 'Страница не найдена');
    }
    const targetSpace = String(c.body.spaceId || pageRow(owner, id)?.space_id || '');
    if (c.body.folderId) { const folder = record(owner, 'folder', idOf(c.body.folderId)); if (!folder || folder.spaceId !== targetSpace) throw new HttpError(400, 'Неверная папка'); }
    if (c.body.spaceId && spaceOwner(user.id, idOf(c.body.spaceId)) !== owner) throw new HttpError(400, 'Перенос между владельцами невозможен');
    requireMergeForShared(owner, id);
    json(c.res, 200, savePage(owner, id, c.body));
});

ws.on('POST', '/v1/w/pages/:id/delete', (c) => {
    const user = member(c);
    deletePage(itemOwner(user.id, 'page', c.params.id), c.params.id);
    json(c.res, 200, { ok: true });
});

ws.on('POST', '/v1/w/pages/:id/append', (c) => {
    const user = member(c);
    json(c.res, 200, appendMarkdown(itemOwner(user.id, 'page', c.params.id), c.params.id, str(c.body.markdown, 200_000), str(c.body.heading, 200) || undefined));
});

ws.on('GET', '/v1/w/search', (c) => {
    const user = member(c);
    json(c.res, 200, { hits: [ ...search(user.id, str(c.url.searchParams.get('q'), 200)), ...shared(user.id).flatMap(m => search(m.owner_id, str(c.url.searchParams.get('q'), 200)).filter(h => h.page.spaceId === m.space_id)) ] });
});

ws.on('GET', '/v1/w/tasks', (c) => json(c.res, 200, { tasks: (() => { const id = member(c).id; return [...tasks(id), ...shared(id).flatMap(m => tasks(m.owner_id).filter(t => pageRow(m.owner_id, t.pageId)?.space_id === m.space_id))]; })() }));

ws.on('POST', '/v1/w/tasks', (c) => {
    const user = member(c);
    const path = Array.isArray(c.body.path) ? (c.body.path as unknown[]).map(Number).filter(Number.isInteger) : [];
    setTask(itemOwner(user.id, 'page', idOf(c.body.pageId)), idOf(c.body.pageId), Number(c.body.block), path, str(c.body.title, 100_000), c.body.done === true);
    json(c.res, 200, { ok: true });
});

/** Объём базы для виджета «Статистика» и тепловой карты правок. */
ws.on('GET', '/v1/w/stats', (c) => {
    const user = member(c);
    const rows = all<{ plain: string; updated_at: number; created_at: number }>('SELECT plain, updated_at, created_at FROM w_pages WHERE user_id = ?', user.id);
    const words = rows.reduce((n, r) => n + (r.plain.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0);
    json(c.res, 200, { pages: rows.length, words, edits: rows.map((r) => r.updated_at), created: rows.map((r) => r.created_at) });
});

const secretKey = (v: unknown) => {
    const key = str(v, 200);
    if (!/^(mailAccount|calAccount|model)\/[\w-]+$/.test(key)) throw new HttpError(400, 'Неизвестный секрет');
    return key;
};

/**
 * Секреты: браузер их только пишет — пользуется ими сервер (почта, календари, модели).
 * Запись отмечает `secretAt` у ящика или модели, чтобы приложения забрали новый пароль при синхронизации.
 */
ws.on('POST', '/v1/w/secrets', (c) => {
    const user = member(c);
    const key = secretKey(c.body.key);
    if (typeof c.body.value === 'string' && c.body.value) {
        run('INSERT INTO w_secrets (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value',
            user.id, key, seal(c.body.value));
    } else {
        run('DELETE FROM w_secrets WHERE user_id = ? AND key = ?', user.id, key);
    }
    const [kind, id] = key.split('/');
    const owner = record(user.id, kind, id);
    const secretAt = Date.now();
    if (owner) putRecord(user.id, kind, id, { ...owner, secretAt });
    json(c.res, 200, { ok: true, secretAt });
});

/** Пароль ящика или ключ модели — только приложениям Saturn (macOS…): им нужен сам пароль, чтобы ходить в почту. */
const NATIVE = new Set(['macos', 'ios', 'android', 'windows']);
ws.on('POST', '/v1/w/secrets/reveal', (c) => {
    const user = member(c);
    const session = findSession(bearer(c.req.headers.authorization), 'app');
    if (!session || !NATIVE.has(session.platform)) throw new HttpError(403, 'Пароли выдаются только приложениям Saturn');
    json(c.res, 200, { value: secret(user.id, secretKey(c.body.key)) });
});

// MARK: - Синхронизация с приложениями

/** Что macOS держит у себя и сверяет с сервером: страницы и эти записи. */
const SYNCED = ['space', 'folder', 'mailAccount', 'calAccount', 'model'];

/** Всё, что изменилось или удалено с `since` (мс; включительно — повтор безвреден). `now` — следующий `since`. */
ws.on('GET', '/v1/w/changes', (c) => {
    const user = member(c);
    const since = Number(c.url.searchParams.get('since')) || 0;
    const now = Date.now();
    const pages = all<PageRow>('SELECT * FROM w_pages WHERE user_id = ? AND changed_at >= ?', user.id, since)
        .map((p) => ({ ...pageMeta(p), content: p.content }));
    const recs = all<RecordRow>(`SELECT kind, id, data, sort, updated_at FROM w_records
        WHERE user_id = ? AND updated_at >= ? AND kind IN (${SYNCED.map(() => '?').join(', ')})`, user.id, since, ...SYNCED)
        .map((r) => ({ kind: r.kind, ...parse(r) }));
    const deleted = all<{ kind: string; id: string }>('SELECT kind, id FROM w_deleted WHERE user_id = ? AND deleted_at >= ?', user.id, since);
    for (const m of shared(user.id)) {
        const space = record(m.owner_id, 'space', m.space_id);
        if (space) recs.push({ kind: 'space', ...space, shared: true });
        recs.push(...records(m.owner_id, 'folder').filter(f => f.spaceId === m.space_id).map(f => ({ kind: 'folder', ...f })));
        pages.push(...all<PageRow>('SELECT * FROM w_pages WHERE user_id=? AND space_id=?', m.owner_id, m.space_id).map(p => ({ ...pageMeta(p), content: p.content })));
    }
    json(c.res, 200, { now, pages, records: recs, deleted, team: teamSpaces(user.id) });
});

/**
 * Изменения с устройства: `{kind, id, data?, sort?, deleted?}`, kind — page или вид записи.
 * Страница с сервера новее (`updated` правки) — не перезаписывается, её id приходит в `skipped`.
 * Записи дополняются, а не заменяются: у ящика на сервере свои поля (lastUid, secretAt…).
 */
ws.on('POST', '/v1/w/sync', (c) => {
    const user = member(c);
    const ops = Array.isArray(c.body.ops) ? (c.body.ops as Record<string, unknown>[]).slice(0, 1000) : [];
    const skipped: string[] = [];
    tx(() => {
        for (const op of ops) {
            const id = idOf(op.id);
            const data = op.data && typeof op.data === 'object' ? (op.data as Record<string, unknown>) : {};
            if (op.kind === 'page') {
                let owner = user.id;
                try { owner = itemOwner(user.id, 'page', id); } catch {
                    if (op.deleted) continue;
                    owner = spaceOwner(user.id, idOf(data.spaceId));
                    if (pageRow(owner, id)) throw new HttpError(409, 'Идентификатор уже занят');
                }
                const old = pageRow(owner, id);
                if (op.deleted) { deletePage(owner, id); continue; }
                requireMergeForShared(owner, id);
                const target = idOf(data.spaceId || old?.space_id);
                if (spaceOwner(user.id, target) !== owner || (old && owner !== user.id && old.space_id !== target)) throw new HttpError(403, 'Нет доступа к пространству');
                if (data.folderId) { const folder = record(owner, 'folder', idOf(data.folderId)); if (!folder || folder.spaceId !== target) throw new HttpError(400, 'Неверная папка'); }
                const updated = Number(data.updated) || Date.now();
                if (old && old.updated_at > updated) { skipped.push(id); continue; }
                savePage(owner, id, data, updated);
                continue;
            }
            const kind = kindOf(op.kind);
            let owner = user.id;
            if (kind === 'space') {
                try { owner = spaceOwner(user.id, id); } catch { if (op.deleted) continue; }
                if (owner !== user.id && op.deleted) throw new HttpError(403, 'Удалить пространство может только владелец');
            } else if (kind === 'folder') {
                let existing: string | undefined;
                try { existing = itemOwner(user.id, 'folder', id); } catch { /* новая папка */ }
                if (op.deleted) { if (existing) removeRecord(existing, kind, id); continue; }
                owner = spaceOwner(user.id, idOf(data.spaceId));
                if (!existing && record(owner, kind, id)) throw new HttpError(409, 'Идентификатор уже занят');
                if (existing && (existing !== owner || record(existing, kind, id)?.spaceId !== data.spaceId)) throw new HttpError(400, 'Перенос папки между пространствами невозможен');
                if (data.parentId) { const parent = record(owner, kind, idOf(data.parentId)); if (!parent || parent.spaceId !== data.spaceId || parent.id === id) throw new HttpError(400, 'Неверная родительская папка'); }
                if (data.type === 'project' && data.parentId) throw new HttpError(400, 'Проект создаётся только в корне пространства');
            }
            if (op.deleted) {
                removeRecord(owner, kind, id);
                if (kind === 'space') { run('DELETE FROM w_space_members WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_space_invites WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_space_email_invites WHERE owner_id=? AND space_id=?', owner, id); }
                continue;
            }
            putRecord(owner, kind, id, { ...record(owner, kind, id), ...data }, typeof op.sort === 'number' ? op.sort : undefined);
        }
    });
    json(c.res, 200, { ok: true, skipped });
});

export function secret(userId: string, key: string) {
    const row = one<{ value: string }>('SELECT value FROM w_secrets WHERE user_id = ? AND key = ?', userId, key);
    return row ? open(row.value) : '';
}
