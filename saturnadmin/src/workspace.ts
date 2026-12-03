import { randomBytes } from 'node:crypto';
import { appUser, member } from './api.ts';
import { isAdminEmail } from './config.ts';
import { betaRequest, ensureUser, setBetaStatus } from './store.ts';
import { blocks, fromMarkdown, plain, toJson } from './blocks.ts';
import { bearer, findSession } from './auth.ts';
import { addColumn, all, db, one, run, tx } from './db.ts';
import { email as emailOf, HttpError, json, limit, Router, str, type Ctx } from './http.ts';
import { open, seal } from './vault.ts';
import { mergePage } from './merge.ts';
import { emit, openStream } from './events.ts';
import { cleanWiki, cleanWikiPage, WIKI_KINDS } from './wiki.ts';
import { categoryOf, checkWorkItem, cleanProjectConfig, configChanged, deliver, fieldChanges, knownStatus, STATUSES, webhookLog } from './workitems.ts';

/**
 * Данные веб-версии Artifact: то, что в macOS лежит в базе профиля (Data/Library.swift), здесь — на сервере,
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

// Доступ участника к проектам пространства: NULL — ко всему пространству, JSON-массив id проектов — только к ним.
addColumn('w_space_members', 'projects', 'TEXT');
addColumn('w_space_members', 'role', "TEXT NOT NULL DEFAULT 'member'");
addColumn('w_space_members', 'permissions', "TEXT NOT NULL DEFAULT '{}'");
addColumn('w_space_email_invites', 'projects', 'TEXT');
// Запись встречи, упомянутая на странице пространства: читать (и комментировать) её могут все, у кого есть доступ к пространству.
// Кто правил страницу: последняя правка каждого участника и нажатия «Сохранить» (с соавторами сеанса).
db.exec(`CREATE TABLE IF NOT EXISTS w_page_edits (owner_id TEXT NOT NULL, page_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(owner_id, page_id, user_id));
CREATE TABLE IF NOT EXISTS w_page_saves (owner_id TEXT NOT NULL, page_id TEXT NOT NULL, user_id TEXT NOT NULL, editors TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS w_page_saves_page ON w_page_saves(owner_id, page_id, at);`);
db.exec(`CREATE TABLE IF NOT EXISTS w_page_grants (
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, page_id TEXT NOT NULL,
    space_owner TEXT NOT NULL, space_id TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(owner_id, page_id, space_owner, space_id));`);

export const ws = new Router();

const KINDS = new Set(['space', 'folder', 'widget', 'setting', 'event', 'model', 'mailAccount', 'mailFolder', 'calAccount', 'meeting', 'mcpLog', 'task', 'pgroup', 'wiki', 'wikiPage']);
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

export function putRecord(userId: string, kind: string, id: string, data: Record<string, unknown>, sort?: number, actor = userId, auto?: { id: string; name: string }) {
    assertRecordWritable(userId, kind, id, data, actor);
    const old = kind === 'task' ? record(userId, kind, id) : undefined;
    const { id: _id, sort: _sort, updated: _u, ...rest } = data;
    if (kind === 'task') trackTask(old, rest, actor, projectOf(userId, rest.projectId), auto);
    run('DELETE FROM w_deleted WHERE user_id = ? AND kind = ? AND id = ?', userId, kind, id);
    run(
        `INSERT INTO w_records (user_id, kind, id, data, sort, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, kind, id) DO UPDATE SET data = excluded.data, sort = COALESCE(?, sort), updated_at = excluded.updated_at`,
        userId, kind, id, JSON.stringify(rest), sort ?? Date.now(), Date.now(), sort ?? null,
    );
    if (kind === 'task') {
        const status = (t: any) => t.status || (t.done ? 'done' : 'todo');
        const type = !old ? 'task.created' : status(rest) !== status(old)
            ? (categoryOf(status(rest), projectOf(userId, rest.projectId)) === 'done' ? 'task.closed' : 'task.moved')
            : old.projectId !== rest.projectId ? 'task.moved' : '';
        if (type) logProjectActivity(userId, String(rest.projectId || ''), type, id, String(rest.title || ''), actor);
        taskEvents(userId, id, old, rest, actor);
        linkHistory(userId, id, old, rest, actor);
    }
    touch(recordAudience(userId, kind, id, rest));

}

export const TASK_STATUSES = Object.keys(STATUSES);

/**
 * Путь задачи ведёт сервер: история, комментарии и автор каждого события берутся из прошлой записи и
 * сравнения с новой, а не из присланных клиентом данных. Комментарии только добавляются.
 */
function trackTask(old: Record<string, any> | undefined, next: Record<string, any>, actor: string, project: any = null, auto?: { id: string; name: string }) {
    const at = Date.now();
    const user = one<{ name: string; nickname: string; email: string }>('SELECT name, nickname, email FROM users WHERE id=?', actor);
    const by = { id: actor, name: user?.name || user?.nickname || user?.email || 'Участник' };
    // Статусы проекта (собственные блоки путей) считаются известными наравне со встроенными.
    const known = (s: unknown) => typeof s === 'string' && (TASK_STATUSES.includes(s) || knownStatus(s, project));
    const status = (t: any) => (known(t?.status) ? t.status : t?.done ? 'done' : 'todo');
    const isDone = (t: any) => categoryOf(status(t), project) === 'done';
    if (next.status !== undefined && !known(next.status)) throw new HttpError(400, 'Неизвестный статус задачи');
    // Клиенты, знающие только флаг done (приложения, чек-листы), меняют его без статуса.
    if (old && next.status === old.status && typeof next.done === 'boolean' && next.done !== isDone(old)) next.status = next.done ? 'done' : 'todo';
    const history: any[] = Array.isArray(old?.history) ? [...old!.history] : [];
    const log = (type: string, extra: Record<string, unknown> = {}) => history.push({ id: randomBytes(9).toString('base64url'), type, at, by, ...extra });
    if (!old) log('created');
    else {
        if (status(old) !== status(next)) log('status', { from: status(old), to: status(next) });
        if ((old.assignee || null) !== (next.assignee || null)) log('assignee', { to: next.assignee || null });
        if ((old.projectId || null) !== (next.projectId || null)) log('project', { to: next.projectId || null });
        if ((old.due || null) !== (next.due || null)) log('due', { to: next.due || null });
        for (const change of fieldChanges(old, next)) log('field', change);
    }
    // Срабатывание условия таскфлоу: по этой записи автоматизация не повторяется, пока задача на том же этапе.
    if (auto && old) log('automation', { rule: auto.id, name: auto.name });
    const oldComments: any[] = Array.isArray(old?.comments) ? old!.comments : [];
    const comments = [...oldComments];
    for (const c of Array.isArray(next.comments) ? next.comments : []) {
        const text = typeof c?.text === 'string' ? c.text.trim().slice(0, 5000) : '';
        if (!text || !c.id || comments.some(x => x.id === c.id)) continue;
        const comment = { id: String(c.id).slice(0, 64), text, at, by };
        comments.push(comment);
        log('comment', { comment: comment.id, text });
    }
    const oldFiles: any[] = Array.isArray(old?.files) ? old!.files : [];
    const files: any[] = [];
    for (const f of Array.isArray(next.files) ? next.files : []) {
        if (!f?.id || files.some(x => x.id === f.id)) continue;
        const prev = oldFiles.find(x => x.id === f.id);
        if (prev) { files.push(prev); continue; }
        const stored = one<{ name: string; mime: string; size: number }>('SELECT name, mime, size FROM w_files WHERE id=?', String(f.id));
        if (!stored) continue;
        const file = { id: String(f.id), name: stored.name, mime: stored.mime, size: stored.size, url: `/v1/f/${f.id}`, at, by };
        files.push(file);
        log('file', { file: file.id, name: file.name });
    }
    for (const f of oldFiles) if (!files.some(x => x.id === f.id)) log('file.removed', { name: f.name });
    next.history = history.slice(-500);
    next.comments = comments;
    next.files = files;
    next.status = status(next);
    next.done = isDone(next);
}

export function deleteRecord(userId: string, kind: string, id: string, actor = userId) {
    if (kind === 'task') trashTask(userId, id, actor);
    if (kind === 'task') { const t = record(userId, 'task', id); if (t?.projectId) void deliver(projectOf(userId, t.projectId), 'task.deleted', { task: { id, key: taskKeyOf(userId, t), title: t.title } }); }
    const spaceId = kind === 'space' ? id : kind === 'folder' || kind === 'task' || WIKI_KINDS.has(kind) ? record(userId, kind, id)?.spaceId : undefined;
    if (spaceId) notifyDeleted(userId, String(spaceId), kind, id);
    touch(spaceId ? spaceUsers(userId, String(spaceId)) : [userId]);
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

// MARK: - Живые уведомления (events.ts)

/** Владелец пространства и все его участники. */
const spaceUsers = (owner: string, spaceId: string) =>
    [owner, ...all<{ user_id: string }>('SELECT user_id FROM w_space_members WHERE owner_id=? AND space_id=?', owner, spaceId).map(r => r.user_id)];
/** Что-то в рабочем пространстве изменилось — клиенты этих людей перечитают данные. */
const touch = (users: Iterable<string>) => emit(users, 'workspace');
/** Кому видна страница: владелец, участники пространства с доступом к её проекту и приглашённые на неё. */
function pageAudience(owner: string, p: PageRow) {
    const out = new Set([owner]);
    let folders: Map<string, any> | undefined;
    for (const { user_id } of all<{ user_id: string }>('SELECT user_id FROM w_space_members WHERE owner_id=? AND space_id=?', owner, p.space_id)) {
        const allowed = allowedProjects(owner, p.space_id, user_id);
        if (allowed) {
            folders ??= new Map(records(owner, 'folder').filter((f) => f.spaceId === p.space_id).map((f) => [f.id as string, f]));
            const project = projectIn(folders, p.folder_id);
            if (!project || !allowed.includes(project)) continue;
        }
        out.add(user_id);
    }
    for (const { user_id } of all<{ user_id: string }>('SELECT user_id FROM w_page_shares WHERE owner_id=? AND page_id=?', owner, p.id)) out.add(user_id);
    return out;
}
/** Записи с пространством видят его участники, личные (настройки, виджеты, почта) — только владелец. */
function recordAudience(owner: string, kind: string, id: string, data: Record<string, unknown> | undefined) {
    const space = kind === 'space' ? id : typeof data?.spaceId === 'string' ? data.spaceId : '';
    return space ? spaceUsers(owner, space) : [owner];
}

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
export function savePage(userId: string, id: string, f: Record<string, unknown>, updated?: number, actor = userId) {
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
    if (actor !== userId && membership(userId, row.space_id, actor)) {
        if (old) assertWritable(userId, old.space_id, actor, old.folder_id);
        assertWritable(userId, row.space_id, actor, row.folder_id);
    }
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
    if (!old || old.title !== row.title || activityPageContent(old.content) !== activityPageContent(content) || old.icon !== row.icon || old.cover !== row.cover) {
        logPageActivity(userId, id, old ? 'page.edited' : 'page.created', actor);
    }
    const before = new Set(inlineActivityComments(old?.content || '').map(c => c.id));
    for (const comment of inlineActivityComments(content)) {
        if (!before.has(comment.id)) logPageActivity(userId, id, 'comment', actor, 'inline:' + comment.id);
    }
    const saved = pageRow(userId, id)!;
    const meta = pageMeta(saved);
    // Открытая у соавтора страница подтянет правку сама; остальным хватит новых названия и значка в списке.
    const audience = pageAudience(userId, saved);
    emit(audience, 'page', { id, title: meta.title, icon: meta.icon, updated: meta.updated, spaceId: meta.spaceId, folderId: meta.folderId, by: actor });
    // Страницу перенесли — тем, кто её больше не видит, нужно убрать её из списка.
    if (old && (old.space_id !== saved.space_id || old.folder_id !== saved.folder_id)) touch([...pageAudience(userId, old)].filter(u => !audience.has(u)));
    return meta;
}

const plainOf = (userId: string, id: string) => one<{ plain: string }>('SELECT plain FROM w_pages WHERE user_id = ? AND id = ?', userId, id)?.plain ?? '';

export function appendMarkdown(userId: string, id: string, md: string, heading?: string, actor = userId) {
    const p = pageRow(userId, id);
    if (!p) throw new HttpError(404, 'Страница не найдена');
    const extra = fromMarkdown(md);
    const head = heading ? [{ type: 'delimiter', data: {} }, { type: 'header', data: { text: heading, level: 3 } }] : [];
    return savePage(userId, id, { content: toJson([...blocks(p.content), ...head, ...extra]) }, undefined, actor);
}

/** Папка и всё, что внутри неё (вложенные папки и страницы). */
function folderTree(userId: string, folderId: string) {
    const folders = records(userId, 'folder');
    const ids = [folderId];
    for (let i = 0; i < ids.length; i++) for (const f of folders) if (f.parentId === ids[i] && !ids.includes(f.id)) ids.push(f.id);
    return ids;
}

export function deletePage(userId: string, id: string, actor = userId) {
    assertPageWritable(userId, id, actor);
    logPageActivity(userId, id, 'page.deleted', actor);
    const old = pageRow(userId, id);
    if (old) { trashPage(userId, old, actor); notifyDeleted(userId, old.space_id, 'page', id); touch(pageAudience(userId, old)); }
    run('DELETE FROM w_pages WHERE user_id = ? AND id = ?', userId, id);
    run('DELETE FROM w_page_shares WHERE owner_id = ? AND page_id = ?', userId, id);
    run('DELETE FROM w_page_grants WHERE owner_id = ? AND page_id = ?', userId, id);
    tombstone(userId, 'page', id);
}

const deletePagesWhere = (userId: string, column: 'folder_id' | 'space_id', value: string, actor = userId) => {
    for (const { id } of all<{ id: string }>(`SELECT id FROM w_pages WHERE user_id = ? AND ${column} = ?`, userId, value)) deletePage(userId, id, actor);
};

function deleteFolders(userId: string, ids: string[], actor = userId) {
    for (const id of ids) {
        deletePagesWhere(userId, 'folder_id', id, actor);
        deleteRecord(userId, 'folder', id);
    }
}

/** Удаление записи. Пространство и папка уносят с собой всё содержимое, как в macOS (ON DELETE CASCADE). Вызывать в tx. */
function removeRecord(userId: string, kind: string, id: string, actor = userId) {
    assertRecordWritable(userId, kind, id, record(userId, kind, id) || {}, actor);
    if (kind === 'space') {
        deleteFolders(userId, records(userId, 'folder').filter((f) => f.spaceId === id).map((f) => f.id), actor);
        deletePagesWhere(userId, 'space_id', id, actor);
    } else if (kind === 'folder') {
        deleteFolders(userId, folderTree(userId, id), actor);
    } else if (kind === 'wiki') {
        for (const p of records(userId, 'wikiPage').filter((x) => x.wikiId === id)) deleteRecord(userId, 'wikiPage', p.id, actor);
    } else if (kind === 'wikiPage') {
        // Вложенные страницы уходят вместе с родителем.
        const pages = records(userId, 'wikiPage'), gone = new Set([id]);
        for (let grew = true; grew;) { grew = false; for (const p of pages) if (!gone.has(p.id) && gone.has(p.parentId)) { gone.add(p.id); grew = true; } }
        gone.delete(id);
        for (const x of gone) deleteRecord(userId, 'wikiPage', x, actor);
    } else if (kind === 'mailAccount' || kind === 'calAccount' || kind === 'model') {
        run('DELETE FROM w_secrets WHERE user_id = ? AND key = ?', userId, `${kind}/${id}`);
        if (kind === 'mailAccount') run('DELETE FROM w_mail WHERE user_id = ? AND account_id = ?', userId, id);
    } else if (kind === 'mailFolder') {
        run('UPDATE w_mail SET folder_id = NULL WHERE user_id = ? AND folder_id = ?', userId, id);
    }
    deleteRecord(userId, kind, id, actor);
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

function setTask(userId: string, pageId: string, block: number, path: number[], expectedTitle: string, done: boolean, actor = userId) {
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
    savePage(userId, pageId, { content: toJson(list) }, undefined, actor);
}

// MARK: - Проекты и доступ участников

/** Проект, в котором лежит папка (корневая папка с type = project), или null. */
function projectIn(folders: Map<string, any>, folderId: string | null | undefined): string | null {
    let f = folderId ? folders.get(folderId) : undefined;
    for (let i = 0; f && i < 64; i++) {
        if (!f.parentId) return f.type === 'project' ? f.id : null;
        f = folders.get(f.parentId);
    }
    return null;
}

/** Какие проекты пространства видит участник: null — всё пространство. Владелец видит всё. */
export function allowedProjects(owner: string, spaceId: string, userId: string): string[] | null {
    if (owner === userId) return null;
    const r = one<{ projects: string | null }>('SELECT projects FROM w_space_members WHERE owner_id=? AND space_id=? AND user_id=?', owner, spaceId, userId);
    if (!r) return [];
    if (!r.projects) return null;
    try { const list = JSON.parse(r.projects); return Array.isArray(list) ? list.map(String) : null; } catch { return null; }
}

/** Фильтр видимости для участника: страницы и папки вне разрешённых проектов (и вне проектов вообще) скрыты. */
export function scopeOf(owner: string, spaceId: string, userId: string) {
    const allowed = allowedProjects(owner, spaceId, userId);
    const folders = new Map(records(owner, 'folder').filter((f) => f.spaceId === spaceId).map((f) => [f.id as string, f]));
    const ok = (folderId: string | null | undefined) => {
        if (!allowed) return true;
        const p = projectIn(folders, folderId);
        return !!p && allowed.includes(p);
    };
    return { allowed, folders, folderOk: (id: string) => ok(id), pageOk: (folderId: string | null | undefined) => ok(folderId), projectOf: (id: string | null | undefined) => projectIn(folders, id) };
}

/** Участник с ограниченным доступом пишет только внутрь разрешённых проектов. */
function assertWritable(owner: string, spaceId: string, userId: string, folderId: string | null | undefined) {
    const s = scopeOf(owner, spaceId, userId);
    if (projectPermission(owner, spaceId, userId, s.projectOf(folderId)) !== 'write') throw new HttpError(403, 'Доступ только для чтения или отозван');
}

/** Группа проектов — только для обзора списка: прав и доступа не меняет. Создаёт и правит владелец пространства. */
function checkGroup(userId: string, id: string, data: Record<string, any>) {
    const space = idOf(data.spaceId);
    if (spaceOwner(userId, space) !== userId) throw new HttpError(403, 'Группы проектов меняет владелец пространства');
    data.name = str(data.name, 80);
    if (!data.name) throw new HttpError(400, 'У группы нужно название');
}
/** Удаление группы возвращает её проекты в общий список. */
function ungroup(owner: string, id: string) {
    for (const f of records(owner, 'folder')) if (f.type === 'project' && f.groupId === id) {
        const { id: _i, sort: _s, updated: _u, ...rest } = f;
        delete rest.groupId;
        run('UPDATE w_records SET data = ?, updated_at = ? WHERE user_id = ? AND kind = ? AND id = ?', JSON.stringify(rest), Date.now(), owner, 'folder', f.id);
    }
}

/** Код задач проекта: латиница и цифры, 2–5 символов, с буквы. */
const PROJECT_CODE = /^[A-Z][A-Z0-9]{1,4}$/;
function checkProject(owner: string, id: string, data: Record<string, unknown>, actor = owner) {
    if (data.type !== 'project') return;
    const saved = record(owner, 'folder', id);
    cleanProjectConfig(data, saved);
    if (data.groupId && !record(owner, 'pgroup', String(data.groupId))) data.groupId = null;
    // В роли проекта входят только участники его пространства.
    if (Array.isArray(data.roles) && data.spaceId) {
        const users = new Set(spaceUsers(owner, String(data.spaceId)));
        data.roles = (data.roles as any[]).map((r) => ({ ...r, members: r.members.filter((m: string) => users.has(m)) }));
    }
    if (actor !== owner && configChanged(saved, data) && !isManager(owner, String(data.spaceId), actor))
        throw new HttpError(403, 'Типы, поля, версии и правила проекта меняют Архитектор и Модераторы');
    if (data.code == null || data.code === '') return;
    const code = String(data.code).toUpperCase();
    if (!PROJECT_CODE.test(code)) throw new HttpError(400, 'Код проекта — от 2 до 5 латинских букв и цифр, начиная с буквы');
    const clash = records(owner, 'folder').find((f) => f.type === 'project' && f.spaceId === data.spaceId && f.id !== id && String(f.code || '').toUpperCase() === code);
    if (clash) throw new HttpError(409, `Код ${code} уже занят проектом «${clash.name}»`);
    data.code = code;
}

/** Задача хранится у владельца пространства (или у автора, если без пространства или создана раньше так). */
function taskOwner(userId: string, id: string, spaceId: unknown): string {
    if (record(userId, 'task', id)) return userId;
    for (const m of shared(userId)) if (record(m.owner_id, 'task', id)) return m.owner_id;
    return spaceId ? spaceOwner(userId, idOf(spaceId)) : userId;
}

/** Вики и её страницы хранятся у владельца пространства, как задачи. */
function wikiOwner(userId: string, kind: string, id: string, spaceId?: unknown): string {
    if (record(userId, kind, id)) return userId;
    for (const m of shared(userId)) {
        const w = record(m.owner_id, kind, id);
        if (w && w.spaceId === m.space_id) {
            const allowed = scopeOf(m.owner_id, m.space_id, userId).allowed;
            if (!allowed || allowed.includes(String(w.projectId))) return m.owner_id;
        }
    }
    if (spaceId) return spaceOwner(userId, idOf(spaceId));
    throw new HttpError(404, 'Вики не найдена');
}

/**
 * Проверка и очистка вики или её страницы. Место (пространство, проект, вики) не меняется после создания;
 * писать может участник с правом записи в проект (вики пространства — участник без ограничения по проектам).
 * Возвращает владельца, у которого хранится запись; data заменяется очищенными полями.
 */
function prepareWiki(userId: string, kind: string, id: string, data: Record<string, unknown>): string {
    const owner = wikiOwner(userId, kind, id, data.spaceId);
    const old = record(owner, kind, id);
    const clean: Record<string, any> = kind === 'wiki' ? cleanWiki(data) : cleanWikiPage(data);
    if (old) { clean.spaceId = old.spaceId; clean.projectId = old.projectId || null; if (kind === 'wikiPage') clean.wikiId = old.wikiId; clean.createdBy = old.createdBy || null; }
    else clean.createdBy = userId;
    if (!clean.spaceId || !record(owner, 'space', clean.spaceId)) throw new HttpError(400, 'Пространство не найдено');
    if (kind === 'wikiPage') {
        const wiki = record(owner, 'wiki', clean.wikiId);
        if (!wiki || wiki.spaceId !== clean.spaceId) throw new HttpError(400, 'Вики не найдена');
        clean.projectId = wiki.projectId || null;
        if (clean.parentId) {
            const pages = new Map(records(owner, 'wikiPage').filter((p) => p.wikiId === clean.wikiId).map((p) => [p.id as string, p]));
            if (!pages.has(clean.parentId) || clean.parentId === id) throw new HttpError(400, 'Неверная родительская страница');
            for (let p = pages.get(clean.parentId), i = 0; p && i < 100; p = pages.get(p.parentId), i++) if (p.id === id) throw new HttpError(400, 'Страницу нельзя вложить в её же подстраницу');
        }
    }
    if (clean.projectId && projectOf(owner, clean.projectId)?.spaceId !== clean.spaceId) throw new HttpError(400, 'Проект не найден');
    if (owner !== userId) assertWritable(owner, clean.spaceId, userId, clean.projectId);
    const u = one<{ name: string | null; email: string }>('SELECT name, email FROM users WHERE id=?', userId);
    clean.updatedBy = { id: userId, name: u?.name || u?.email || '' };
    for (const k of Object.keys(data)) delete data[k];
    Object.assign(data, clean);
    return owner;
}

/** Номер задачи в проекте: следующий после наибольшего, назначает сервер — так ключи (SYNT-12) не повторяются. */
function prepareTask(owner: string, userId: string, id: string, data: Record<string, unknown>) {
    const old = record(owner, 'task', id);
    if (data.spaceId && owner !== userId) {
        const s = scopeOf(owner, String(data.spaceId), userId);
        if (s.allowed && !(data.projectId && s.allowed.includes(String(data.projectId)))) throw new HttpError(403, 'Нет доступа к этому проекту');
    }
    const project = data.projectId ? record(owner, 'folder', String(data.projectId)) : null;
    if (data.projectId && (!project || project.type !== 'project' || project.spaceId !== data.spaceId)) throw new HttpError(400, 'Проект не найден');
    const space = String(data.spaceId || old?.spaceId || '');
    const members = space ? new Set(spaceUsers(owner, space)) : new Set([owner]);
    const readable = space && owner !== userId ? scopeOf(owner, space, userId).allowed : null;
    checkWorkItem(old, data, {
        id, actor: userId, project: project as any, manager: !space || isManager(owner, space, userId),
        canRead: (t) => !readable || (!!t.projectId && readable.includes(String(t.projectId))),
        task: (x) => record(owner, 'task', x), page: (x) => { try { const pr = pageRow(pageAccess(userId, x).owner, x); return pr ? { spaceId: pr.space_id } : undefined; } catch { return undefined; } }, children: (x) => records(owner, 'task').filter((t) => t.parentId === x), isMember: (x) => members.has(x),
    });
    if (!data.projectId) { delete data.number; return; }
    if (old && old.projectId === data.projectId && old.number) { data.number = old.number; return; }
    const max = records(owner, 'task').filter((t) => t.projectId === data.projectId).reduce((n, t) => Math.max(n, Number(t.number) || 0), 0);
    data.number = max + 1;
}

const isManager = (owner: string, space: string, user: string) => ['architect', 'moderator'].includes(memberRole(owner, space, user));
const projectOf = (owner: string, id: unknown) => { const p = id ? record(owner, 'folder', String(id)) : undefined; return p?.type === 'project' ? (p as any) : null; };
const taskKeyOf = (owner: string, t: Record<string, any>) => { const p = projectOf(owner, t.projectId); return p?.code && t.number ? `${p.code}-${t.number}` : ''; };

// MARK: - Уведомления и вебхуки задач

db.exec(`CREATE TABLE IF NOT EXISTS w_task_notifications (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
    actor_id TEXT NOT NULL, owner_id TEXT NOT NULL, task_id TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL, read_at INTEGER);
CREATE INDEX IF NOT EXISTS w_task_notifications_user ON w_task_notifications(user_id, created_at DESC);`);

/** @-упоминание: ник, имя без пробелов или почта до @ — без учёта регистра. */
function mentioned(owner: string, space: string, text: string) {
    const handles = new Set([...text.matchAll(/@([\p{L}\p{N}_.-]+)/gu)].map((m) => m[1].toLowerCase().replace(/[.]+$/, '')));
    if (!handles.size) return [];
    return spaceUsers(owner, space).filter((id) => {
        const u = one<{ name: string | null; nickname: string; email: string }>('SELECT name, nickname, email FROM users WHERE id=?', id);
        if (!u) return false;
        const names = [u.nickname, (u.name || '').replace(/\s+/g, ''), (u.name || '').split(/\s+/)[0], u.email.split('@')[0]].filter(Boolean).map((x) => x.toLowerCase());
        return names.some((n) => handles.has(n));
    });
}
function notifyTask(user: string, kind: string, actor: string, owner: string, task: string, text = '') {
    if (!user || user === actor) return;
    run('INSERT INTO w_task_notifications (id, user_id, kind, actor_id, owner_id, task_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', newId(), user, kind, actor, owner, task, text.slice(0, 300), Date.now());
}
/**
 * История второй стороны связи: когда у элемента появляется или снимается связь, у элемента на другом конце
 * пишется событие `link` / `link.removed` (rel — тип связи, item — id того, кто связал). Название и ключ в историю
 * не кладутся: их разрешает чтение с учётом прав, поэтому недоступный элемент ничем себя не раскрывает.
 */
function linkHistory(owner: string, id: string, old: Record<string, any> | undefined, next: Record<string, any>, actor: string) {
    const key = (r: any) => `${r.type}:${r.to}`;
    const before = new Map<string, any>((old?.relations || []).map((r: any) => [key(r), r]));
    const after = new Map<string, any>((next.relations || []).map((r: any) => [key(r), r]));
    const changes = [...[...after].filter(([k]) => !before.has(k)).map(([, r]) => ['link', r] as const), ...[...before].filter(([k]) => !after.has(k)).map(([, r]) => ['link.removed', r] as const)];
    if (!changes.length) return;
    const user = one<{ name: string; nickname: string; email: string }>('SELECT name, nickname, email FROM users WHERE id=?', actor);
    const by = { id: actor, name: user?.name || user?.nickname || user?.email || 'Участник' };
    const at = Date.now();
    for (const [type, r] of changes) {
        const target = record(owner, 'task', String(r.to));
        if (!target || target.id === id) continue;
        const history = [...(Array.isArray(target.history) ? target.history : []), { id: newId(), type, at, by, rel: r.type, item: id, dir: 'in' }].slice(-500);
        const { id: _i, sort: _s, updated: _u, ...data } = target;
        run('UPDATE w_records SET data = ?, updated_at = ? WHERE user_id = ? AND kind = ? AND id = ?', JSON.stringify({ ...data, history }), at, owner, 'task', target.id);
        touch(recordAudience(owner, 'task', target.id, target));
    }
}

/** Связь элемента в обе стороны. Элемент вне доступных проектов отдаётся без содержимого: `accessible: false`. */
export function linksOf(userId: string, owner: string, t: Record<string, any>) {
    const visible = new Map(visibleItems(userId).map((i) => [i.task.id as string, i]));
    const space = records(owner, 'task').filter((x) => x.spaceId === t.spaceId);
    const brief = (x: { owner: string; task: Record<string, any> }) => {
        const p = projectOf(x.owner, x.task.projectId);
        return { id: x.task.id, key: taskKeyOf(x.owner, x.task) || null, title: x.task.title ?? '', itemType: x.task.type || 'task', status: x.task.status ?? null,
            project: p?.id ?? null, projectName: p?.name ?? null, projectCode: p?.code ?? null, versionId: x.task.versionId ?? null };
    };
    const out: Record<string, unknown>[] = [];
    for (const r of t.relations || []) {
        const x = visible.get(r.to);
        if (x) out.push({ type: r.type, direction: 'out', accessible: true, ...brief(x) });
        else if (space.some((a) => a.id === r.to)) out.push({ type: r.type, direction: 'out', accessible: false });
    }
    for (const a of space) for (const r of a.relations || []) {
        if (r.to !== t.id) continue;
        const x = visible.get(a.id);
        out.push(x ? { type: r.type, direction: 'in', accessible: true, ...brief(x) } : { type: r.type, direction: 'in', accessible: false });
    }
    return out;
}

/** Для каждого доступного элемента: связи, которые на него ведут от недоступных проектов (тип связи, без содержимого). */
function closedLinks(userId: string) {
    const out: Record<string, { type: string }[]> = {};
    for (const m of shared(userId)) {
        const sc = scopeOf(m.owner_id, m.space_id, userId);
        if (!sc.allowed) continue;
        const tasks = records(m.owner_id, 'task').filter((t) => t.spaceId === m.space_id);
        const open = new Set(tasks.filter((t) => sc.allowed!.includes(String(t.projectId))).map((t) => t.id as string));
        for (const t of tasks) {
            if (open.has(t.id)) continue;
            for (const r of t.relations || []) if (open.has(r.to)) (out[r.to] ??= []).push({ type: r.type });
        }
    }
    return out;
}

/** Уведомления участникам (упоминания, назначение, смена статуса) и вебхуки проекта после сохранения задачи. */
function taskEvents(owner: string, id: string, old: Record<string, any> | undefined, t: Record<string, any>, actor: string) {
    const space = String(t.spaceId || '');
    const fresh = (t.comments || []).filter((c: any) => !(old?.comments || []).some((x: any) => x.id === c.id));
    if (space) {
        for (const c of fresh) for (const u of mentioned(owner, space, c.text)) notifyTask(u, 'mention', actor, owner, id, c.text);
        if (t.assignee && t.assignee !== old?.assignee) notifyTask(t.assignee, 'assigned', actor, owner, id, t.title);
        if (old && old.status !== t.status) for (const u of new Set([t.assignee, t.creator])) if (u) notifyTask(u, 'status', actor, owner, id, t.status);
    }
    const project = projectOf(owner, t.projectId);
    if (!project?.webhooks?.length) return;
    const payload = { task: { id, key: taskKeyOf(owner, t), title: t.title, type: t.type, status: t.status, assignee: t.assignee || null, versionId: t.versionId || null, parentId: t.parentId || null, fields: t.fields || {} }, actor };
    if (!old) void deliver(project, 'task.created', payload);
    else {
        if (old.status !== t.status) void deliver(project, 'task.status', { ...payload, from: old.status, to: t.status });
        for (const c of fresh) void deliver(project, 'task.comment', { ...payload, comment: { id: c.id, text: c.text } });
        void deliver(project, 'task.updated', payload);
    }
}

export function taskNotifications(userId: string, limit = 50) {
    return all<{ id: string; kind: string; actor_id: string; owner_id: string; task_id: string; text: string; created_at: number; read_at: number | null }>(
        'SELECT * FROM w_task_notifications WHERE user_id=? ORDER BY created_at DESC LIMIT ?', userId, limit).flatMap((n) => {
        const t = record(n.owner_id, 'task', n.task_id);
        if (!t || !t.spaceId) return [];
        try { if (spaceOwner(userId, String(t.spaceId)) !== n.owner_id) return []; } catch { return []; }
        const s = scopeOf(n.owner_id, String(t.spaceId), userId);
        if (s.allowed && !(t.projectId && s.allowed.includes(String(t.projectId)))) return [];
        return [{ id: n.id, kind: 'task.' + n.kind, actorId: n.actor_id, taskId: n.task_id, taskKey: taskKeyOf(n.owner_id, t), taskTitle: t.title || '',
            preview: n.text, created: n.created_at, read: !!n.read_at }];
    });
}

/** Записи встреч, упомянутые на страницах пространств, где состоит пользователь. Только чтение и комментарии. */
function grantedPage(userId: string, id: string): string | null {
    for (const g of all<{ owner_id: string; space_owner: string; space_id: string }>('SELECT owner_id, space_owner, space_id FROM w_page_grants WHERE page_id=?', id)) {
        if (!pageRow(g.owner_id, id)) continue;
        if (g.space_owner === userId && record(userId, 'space', g.space_id)) return g.owner_id;
        if (one('SELECT 1 FROM w_space_members WHERE owner_id=? AND space_id=? AND user_id=?', g.space_owner, g.space_id, userId)) return g.owner_id;
    }
    return null;
}
function grantedPages(userId: string) {
    const spaces = [...records(userId, 'space').map((s) => ({ owner: userId, id: s.id as string })), ...shared(userId).map((m) => ({ owner: m.owner_id, id: m.space_id }))];
    const seen = new Set<string>();
    const out: any[] = [];
    for (const s of spaces) {
        for (const g of all<{ owner_id: string; page_id: string }>('SELECT owner_id, page_id FROM w_page_grants WHERE space_owner=? AND space_id=?', s.owner, s.id)) {
            const key = g.owner_id + '/' + g.page_id;
            if (g.owner_id === userId || seen.has(key)) continue;
            const p = pageRow(g.owner_id, g.page_id);
            if (!p) continue;
            seen.add(key);
            out.push({ ...pageMeta(p), readOnly: true, granted: true });
        }
    }
    return out;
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
        if (item && (kind === 'page' ? (item as PageRow).space_id : (item as any).spaceId) === m.space_id && record(m.owner_id, 'space', m.space_id)) {
            const s = scopeOf(m.owner_id, m.space_id, userId);
            if (kind === 'page' ? s.pageOk((item as PageRow).folder_id) : s.folderOk(id)) return m.owner_id;
        }
    }
    if (kind === 'page') {
        // Доступ по приглашению на страницу: страница лежит у владельца в его пространстве.
        const sh = one<{owner_id: string}>('SELECT owner_id FROM w_page_shares WHERE user_id=? AND page_id=?', userId, id);
        if (sh && pageRow(sh.owner_id, id)) return sh.owner_id;
    }
    throw new HttpError(404, 'Объект не найден');
}
/** Доступ к странице: владелец, участник пространства или приглашённый на страницу. Приглашённый редактирует содержимое, но не управляет страницей. */
/**
 * Запись встречи по умолчанию не комментируют: обсуждение включается, когда её упомянули в пространстве
 * или перенесли из «Записей» (флаг commentable в записи встречи владельца).
 */
export function assertCommentable(owner: string, pageId: string) {
    const row = one<{ c: number | null }>("SELECT json_extract(data, '$.commentable') AS c FROM w_records WHERE user_id = ? AND kind = 'meeting' AND json_extract(data, '$.pageId') = ? LIMIT 1", owner, pageId);
    // Старые записи, открытые по упоминанию до появления флага, по-прежнему можно обсуждать.
    if (row && !row.c && !one('SELECT 1 FROM w_page_grants WHERE owner_id = ? AND page_id = ? LIMIT 1', owner, pageId)) throw new HttpError(403, 'Комментарии к записи встречи включатся, когда её упомянут на странице или перенесут в пространство');
}

export function pageAccess(userId: string, id: string): { owner: string; via: 'own' | 'space' | 'share' | 'grant' } {
    if (pageRow(userId, id)) return { owner: userId, via: 'own' };
    const members = all<{owner_id: string; space_id: string}>('SELECT owner_id, space_id FROM w_space_members WHERE user_id=?', userId);
    for (const m of members) {
        const p = pageRow(m.owner_id, id);
        if (p && p.space_id === m.space_id && record(m.owner_id, 'space', m.space_id) && scopeOf(m.owner_id, m.space_id, userId).pageOk(p.folder_id)) return { owner: m.owner_id, via: 'space' };
    }
    const sh = one<{owner_id: string}>('SELECT owner_id FROM w_page_shares WHERE user_id=? AND page_id=?', userId, id);
    if (sh && pageRow(sh.owner_id, id)) return { owner: sh.owner_id, via: 'share' };
    const granted = grantedPage(userId, id);
    if (granted) return { owner: granted, via: 'grant' };
    throw new HttpError(404, 'Страница не найдена');
}
function shared(userId: string) {
    return all<{owner_id: string; space_id: string}>(`SELECT m.owner_id, m.space_id FROM w_space_members m JOIN w_records r ON r.user_id=m.owner_id AND r.kind='space' AND r.id=m.space_id WHERE m.user_id=? AND m.owner_id<>m.user_id`, userId);
}
/** Командные пространства (Teamspaces в сайдбаре): свои, куда кого-то пригласили, и чужие, куда пригласили нас. Остальные — личные. */
function teamSpaces(userId: string) {
    const own = all<{ space_id: string }>(`SELECT space_id FROM w_space_members WHERE owner_id=?
        UNION SELECT space_id FROM w_space_email_invites WHERE owner_id=? AND status IN ('pending', 'accepted')
        UNION SELECT space_id FROM w_invite_links WHERE owner_id=? AND revoked_at IS NULL`, userId, userId, userId).map(r => r.space_id);
    return [...new Set([...own, ...shared(userId).map(m => m.space_id)])];
}
function pendingInvites(email: string) {
    return all<{id: string; space_id: string; sender_name: string; sender_email: string; data: string; created_at: number}>(`SELECT i.id, i.space_id, u.name AS sender_name, u.email AS sender_email, r.data, i.created_at
        FROM w_space_email_invites i JOIN users u ON u.id=i.sender_id
        JOIN w_records r ON r.user_id=i.owner_id AND r.kind='space' AND r.id=i.space_id
        WHERE i.email=? AND i.status='pending' ORDER BY i.created_at DESC`, email.toLowerCase())
        .map(i => ({ id: i.id, spaceId: i.space_id, spaceName: JSON.parse(i.data).name || 'Пространство', spaceIcon: String(JSON.parse(i.data).icon || '').slice(0, 16), senderName: i.sender_name, senderEmail: i.sender_email, created: i.created_at }));
}
ws.on('GET', '/v1/w/invites', c => json(c.res, 200, { invitations: pendingInvites(member(c).email) }));
ws.on('POST', '/v1/w/invites', c => {
    const user = member(c), spaceId = idOf(c.body.spaceId);
    const owner = spaceOwner(user.id, spaceId);
    if (owner !== user.id) throw new HttpError(403, 'Приглашать людей может создатель пространства');
    const projects = projectList(owner, spaceId, c.body.projects);
    const email = str(c.body.email, 320).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Укажите корректную почту');
    if (email === user.email.toLowerCase()) throw new HttpError(400, 'Нельзя пригласить себя');
    const target = one<{id: string}>('SELECT id FROM users WHERE lower(email)=?', email);
    if (target && (target.id === owner || one('SELECT 1 FROM w_space_members WHERE owner_id=? AND space_id=? AND user_id=?', owner, spaceId, target.id))) throw new HttpError(409, 'Этот пользователь уже участвует в пространстве');
    const existing = one('SELECT 1 FROM w_space_email_invites WHERE owner_id=? AND space_id=? AND email=? AND status=\'pending\'', owner, spaceId, email);
    if (existing) throw new HttpError(409, 'Приглашение уже отправлено');
    run('INSERT INTO w_space_email_invites (id, owner_id, space_id, sender_id, email, created_at, projects) VALUES (?, ?, ?, ?, ?, ?, ?)', newId(), owner, spaceId, user.id, email, Date.now(), projects ? JSON.stringify(projects) : null);
    touch(target ? [owner, target.id] : [owner]);
    json(c.res, 200, { ok: true });
});
ws.on('POST', '/v1/w/invites/:id/respond', c => {
    const user = member(c), id = idOf(c.params.id), action = str(c.body.action, 20);
    if (action !== 'accept' && action !== 'decline') throw new HttpError(400, 'Выберите действие');
    const invite = one<{owner_id: string; space_id: string; projects: string | null}>('SELECT owner_id, space_id, projects FROM w_space_email_invites WHERE id=? AND email=? AND status=\'pending\'', id, user.email.toLowerCase());
    if (!invite || !record(invite.owner_id, 'space', invite.space_id)) throw new HttpError(404, 'Приглашение не найдено');
    tx(() => {
        if (action === 'accept' && invite.owner_id !== user.id) run('INSERT OR IGNORE INTO w_space_members (owner_id, space_id, user_id, projects) VALUES (?, ?, ?, ?)', invite.owner_id, invite.space_id, user.id, invite.projects);
        run('UPDATE w_space_email_invites SET status=?, decided_at=? WHERE id=? AND status=\'pending\'', action === 'accept' ? 'accepted' : 'declined', Date.now(), id);
    });
    touch([...spaceUsers(invite.owner_id, invite.space_id), user.id]);
    json(c.res, 200, { ok: true, spaceId: invite.space_id });
});

/** Список проектов из запроса: null — доступ ко всему пространству; иначе только существующие проекты этого пространства. */
function projectList(owner: string, spaceId: string, v: unknown): string[] | null {
    if (v == null) return null;
    if (!Array.isArray(v)) throw new HttpError(400, 'Список проектов — массив');
    const projects = new Set(records(owner, 'folder').filter((f) => f.type === 'project' && f.spaceId === spaceId).map((f) => f.id as string));
    return [...new Set(v.map(String))].filter((id) => projects.has(id));
}

function ownSpace(c: Ctx) {
    const user = member(c), spaceId = idOf(c.params.id);
    if (!record(user.id, 'space', spaceId)) throw new HttpError(403, 'Управлять пространством может его создатель');
    return { user, spaceId };
}

/** Участники пространства и их доступ к проектам — для настроек пространства. Видит только создатель. */
ws.on('GET', '/v1/w/spaces/:id/access', c => {
    const { user, spaceId } = ownSpace(c);
    const members = all<{ user_id: string; projects: string | null; role: string; name: string | null; email: string }>(
        'SELECT m.user_id, m.projects, m.role, u.name, u.email FROM w_space_members m JOIN users u ON u.id = m.user_id WHERE m.owner_id=? AND m.space_id=? AND m.user_id<>? ORDER BY u.email', user.id, spaceId, user.id)
        .map((m) => ({ id: m.user_id, name: m.name || '', email: m.email, role: m.role, projects: m.projects ? JSON.parse(m.projects) : null }));
    const invites = all<{ id: string; email: string; projects: string | null; created_at: number }>(
        "SELECT id, email, projects, created_at FROM w_space_email_invites WHERE owner_id=? AND space_id=? AND status='pending' ORDER BY created_at DESC", user.id, spaceId)
        .map((i) => ({ id: i.id, email: i.email, projects: i.projects ? JSON.parse(i.projects) : null, created: i.created_at }));
    json(c.res, 200, { owner: { id: user.id, name: user.name || '', email: user.email }, members, invites, space: record(user.id, 'space', spaceId) });
});
ws.on('POST', '/v1/w/spaces/:id/access', c => {
    const { user, spaceId } = ownSpace(c);
    const target = idOf(c.body.userId);
    if (!one('SELECT 1 FROM w_space_members WHERE owner_id=? AND space_id=? AND user_id=?', user.id, spaceId, target) || target === user.id) throw new HttpError(404, 'Участник не найден');
    const projects = projectList(user.id, spaceId, c.body.projects);
    run('UPDATE w_space_members SET projects=? WHERE owner_id=? AND space_id=? AND user_id=?', projects ? JSON.stringify(projects) : null, user.id, spaceId, target);
    touch([user.id, target]);
    json(c.res, 200, { ok: true });
});
ws.on('POST', '/v1/w/spaces/:id/members/remove', c => {
    const { user, spaceId } = ownSpace(c);
    const target = idOf(c.body.userId);
    if (target === user.id) throw new HttpError(400, 'Создатель не может покинуть своё пространство');
    run('DELETE FROM w_space_members WHERE owner_id=? AND space_id=? AND user_id=?', user.id, spaceId, target);
    touch([...spaceUsers(user.id, spaceId), target]);
    json(c.res, 200, { ok: true });
});
ws.on('POST', '/v1/w/spaces/:id/invites/cancel', c => {
    const { user, spaceId } = ownSpace(c);
    run("UPDATE w_space_email_invites SET status='cancelled', decided_at=? WHERE id=? AND owner_id=? AND space_id=? AND status='pending'", Date.now(), idOf(c.body.inviteId), user.id, spaceId);
    json(c.res, 200, { ok: true });
});
/** Участник сам выходит из чужого пространства. */
ws.on('POST', '/v1/w/spaces/:id/leave', c => {
    const user = member(c), spaceId = idOf(c.params.id);
    const owner = spaceOwner(user.id, spaceId);
    if (owner === user.id) throw new HttpError(400, 'Создатель не может покинуть своё пространство');
    run('DELETE FROM w_space_members WHERE owner_id=? AND space_id=? AND user_id=?', owner, spaceId, user.id);
    touch([...spaceUsers(owner, spaceId), user.id]);
    json(c.res, 200, { ok: true });
});

/**
 * Упоминание записи встречи на странице пространства открывает её всем, у кого есть доступ к этому пространству
 * (только чтение и комментарии). Открыть можно только свою запись встречи.
 */
ws.on('POST', '/v1/w/pages/:id/grant', c => {
    const user = member(c), id = idOf(c.params.id), spaceId = idOf(c.body.spaceId);
    if (!pageRow(user.id, id)) throw new HttpError(404, 'Страница не найдена');
    if (!records(user.id, 'meeting').some((m) => m.pageId === id)) throw new HttpError(400, 'Открыть доступ по упоминанию можно только к записи встречи');
    const owner = spaceOwner(user.id, spaceId);
    tx(() => {
        run('INSERT OR IGNORE INTO w_page_grants (owner_id, page_id, space_owner, space_id, created_at) VALUES (?, ?, ?, ?, ?)', user.id, id, owner, spaceId, Date.now());
        // Упомянули в пространстве — участники могут обсуждать запись.
        run("UPDATE w_records SET data = json_set(data, '$.commentable', json('true')), updated_at = ? WHERE user_id = ? AND kind = 'meeting' AND json_extract(data, '$.pageId') = ?", Date.now(), user.id, id);
    });
    json(c.res, 200, { ok: true });
});
ws.on('POST', '/v1/w/pages/:id/grant/delete', c => {
    const user = member(c), id = idOf(c.params.id);
    run('DELETE FROM w_page_grants WHERE owner_id=? AND page_id=?', user.id, id);
    json(c.res, 200, { ok: true });
});

// Короткоживущие сеансы редактора, отдельно от данных страницы.
const presence = new Map<string, { owner: string; page: string; user: string; session: string; name: string; block: string; editing: boolean; color: number; at: number }>();
const flag = (v: unknown) => v === true || v === 'true' || v === '1';
const userName = (id: string) => { const u = one<{ name: string | null; email: string }>('SELECT name, email FROM users WHERE id = ?', id); return u ? u.name || u.email : ''; };

/** Кто последним правил страницу и кто сохранил её последним (с соавторами того сеанса). */
function pageHistory(owner: string, page: string) {
    const edit = one<{ user_id: string; at: number }>('SELECT user_id, at FROM w_page_edits WHERE owner_id=? AND page_id=? ORDER BY at DESC LIMIT 1', owner, page);
    const save = one<{ user_id: string; editors: string; at: number }>('SELECT user_id, editors, at FROM w_page_saves WHERE owner_id=? AND page_id=? ORDER BY at DESC LIMIT 1', owner, page);
    let editors: string[] = [];
    try { editors = save ? JSON.parse(save.editors) : []; } catch {}
    return {
        lastEdit: edit ? { userId: edit.user_id, name: userName(edit.user_id), at: edit.at } : null,
        lastSave: save ? { userId: save.user_id, name: userName(save.user_id), at: save.at, editors: editors.map(id => ({ userId: id, name: userName(id) })) } : null,
    };
}

function noteEdit(owner: string, page: string, userId: string, at = Date.now()) {
    run('INSERT INTO w_page_edits (owner_id, page_id, user_id, at) VALUES (?, ?, ?, ?) ON CONFLICT (owner_id, page_id, user_id) DO UPDATE SET at = excluded.at', owner, page, userId, at);
}

/**
 * Присутствие в редакторе. editing — участник в режиме правки (его аватар «Редактирует», а курсор — флажок),
 * edited — с прошлого раза он что-то изменил (для «изменена @user»). Цвет флажка выдаётся первый свободный
 * среди тех, кто сейчас на странице, — у двух соавторов цвета не совпадают.
 */
ws.on('POST', '/v1/w/pages/:id/presence', c => {
    const user = member(c), page = idOf(c.params.id), owner = pageAccess(user.id, page).owner;
    const session = str(c.body.session, 100);
    if (!/^[A-Za-z0-9-]{16,100}$/.test(session)) throw new HttpError(400, 'Неверный сеанс');
    const now = Date.now(), key = `${user.id}/${session}`;
    for (const [k, v] of presence) if (v.at < now - 30_000) presence.delete(k);
    if (flag(c.body.edited)) noteEdit(owner, page, user.id, now);
    if (flag(c.body.leave)) presence.delete(key);
    else {
        const here = [...presence.values()].filter(v => v.owner === owner && v.page === page && `${v.user}/${v.session}` !== key);
        let color = presence.get(key)?.color ?? -1;
        if (color < 0 || here.some(v => v.color === color)) { color = 0; while (here.some(v => v.color === color)) color++; }
        presence.set(key, { owner, page, user: user.id, session, name: user.name || user.email, block: str(c.body.block, 200), editing: flag(c.body.editing), color, at: now });
    }
    const participants = [...presence.values()].filter(v => v.owner === owner && v.page === page && v.user !== user.id)
        .map(v => ({ userId: v.user, name: v.name, block: v.block, editing: v.editing, color: v.color }));
    json(c.res, 200, { participants, ...pageHistory(owner, page) });
});

/** «Сохранить»: участник закончил правку. Соавторы сеанса — все, кто правил после прошлого сохранения. */
ws.on('POST', '/v1/w/pages/:id/saved', c => {
    const user = member(c), page = idOf(c.params.id), owner = pageAccess(user.id, page).owner;
    const now = Date.now();
    if (flag(c.body.edited)) noteEdit(owner, page, user.id, now);
    const prev = one<{ at: number }>('SELECT at FROM w_page_saves WHERE owner_id=? AND page_id=? ORDER BY at DESC LIMIT 1', owner, page)?.at ?? 0;
    const editors = all<{ user_id: string }>('SELECT user_id FROM w_page_edits WHERE owner_id=? AND page_id=? AND at > ? ORDER BY at DESC', owner, page, prev).map(r => r.user_id);
    if (!editors.includes(user.id) && flag(c.body.edited)) editors.unshift(user.id);
    // Сохранивший — первым в списке.
    const ordered = [user.id, ...editors.filter(id => id !== user.id)].filter(id => editors.includes(id));
    if (ordered.length) run('INSERT INTO w_page_saves (owner_id, page_id, user_id, editors, at) VALUES (?, ?, ?, ?, ?)', owner, page, user.id, JSON.stringify(ordered), now);
    json(c.res, 200, pageHistory(owner, page));
});

/**
 * Кто сейчас в пространстве: приложение участника раз в ~20 с отмечается здесь (и на какой задаче работает).
 * Отвечает остальными участниками, отметившимися за последние 60 с, — для аватаров «онлайн» на доске задач.
 */
const spacePresence = new Map<string, { owner: string; space: string; user: string; name: string; email: string; task: string; at: number }>();
ws.on('POST', '/v1/w/spaces/:id/presence', c => {
    const user = member(c), space = idOf(c.params.id), owner = spaceOwner(user.id, space);
    const session = str(c.body.session, 100);
    if (!/^[A-Za-z0-9-]{16,100}$/.test(session)) throw new HttpError(400, 'Неверный сеанс');
    const now = Date.now(), key = `${user.id}/${session}`;
    for (const [k, v] of spacePresence) if (v.at < now - 60_000) spacePresence.delete(k);
    if (c.body.leave === true) spacePresence.delete(key);
    else spacePresence.set(key, { owner, space, user: user.id, name: user.name || '', email: user.email, task: str(c.body.task, 100), at: now });
    const online = new Map<string, { userId: string; name: string; email: string; task: string }>();
    for (const v of spacePresence.values()) {
        if (v.owner !== owner || v.space !== space || v.user === user.id) continue;
        const prev = online.get(v.user);
        if (!prev || (!prev.task && v.task)) online.set(v.user, { userId: v.user, name: v.name, email: v.email, task: v.task });
    }
    json(c.res, 200, { online: [...online.values()] });
});

// MARK: - Маршруты

/** Участники общих пространств (для назначения задач): владелец + члены. */
function spaceMembers(userId: string) {
    const members: Record<string, {id: string; name: string; email: string; role: string}[]> = {};
    for (const sid of teamSpaces(userId)) {
        let owner: string;
        try { owner = spaceOwner(userId, sid); } catch { continue; }
        const ids = [...new Set([owner, ...all<{user_id: string}>('SELECT user_id FROM w_space_members WHERE owner_id = ? AND space_id = ?', owner, sid).map(r => r.user_id)])];
        members[sid] = ids.map((id) => {
            const u = one<{name: string | null; email: string}>('SELECT name, email FROM users WHERE id = ?', id)!;
            return { id, name: u.name || '', email: u.email, role: memberRole(owner, sid, id) };
        });
    }
    return members;
}

/** Живые уведомления: один поток на вкладку вместо опроса (events.ts). */
ws.on('GET', '/v1/w/events', (c) => {
    const user = member(c);
    const session = str(c.url.searchParams.get('session') || c.req.headers['x-saturn-session'], 100);
    openStream(c.res, user.id, session);
});

ws.on('GET', '/v1/w/bootstrap', (c) => {
    const user = member(c);
    const out: Record<string, unknown> = { invitations: pendingInvites(user.email), team: teamSpaces(user.id), pages: pageList(user.id), secrets: all<{ key: string }>('SELECT key FROM w_secrets WHERE user_id = ?', user.id).map((r) => r.key) };
    for (const k of KINDS) if (k !== 'mcpLog') out[k] = records(user.id, k);
    for (const m of shared(user.id)) {
        const scope = scopeOf(m.owner_id, m.space_id, user.id);
        (out.space as any[]).push({ ...record(m.owner_id, 'space', m.space_id), shared: true, role: memberRole(m.owner_id, m.space_id, user.id), projectPermissions: JSON.parse(membership(m.owner_id, m.space_id, user.id)?.permissions || '{}'), ...(scope.allowed ? { projects: scope.allowed } : {}) });
        (out.folder as any[]).push(...records(m.owner_id, 'folder').filter(f => f.spaceId === m.space_id && scope.folderOk(f.id)));
        // Группы проектов: участнику с ограниченным доступом видны только те, где есть доступный ему проект.
        const inGroup = new Set(records(m.owner_id, 'folder').filter(f => f.type === 'project' && f.spaceId === m.space_id && f.groupId && scope.folderOk(f.id)).map(f => f.groupId));
        (out.pgroup as any[]).push(...records(m.owner_id, 'pgroup').filter(g => g.spaceId === m.space_id && (!scope.allowed || inGroup.has(g.id))));
        (out.pages as any[]).push(...pageList(m.owner_id).filter(p => p.spaceId === m.space_id && scope.pageOk(p.folderId)));
        (out.task as any[]).push(...records(m.owner_id, 'task').filter(t => t.spaceId === m.space_id && (!scope.allowed || scope.allowed.includes(String(t.projectId)))));
        for (const k of WIKI_KINDS) (out[k] as any[]).push(...records(m.owner_id, k).filter(w => w.spaceId === m.space_id && (!scope.allowed || scope.allowed.includes(String(w.projectId))))
            .map(w => ({ ...w, readOnly: projectPermission(m.owner_id, m.space_id, user.id, w.projectId || null) !== 'write' })));
    }
    // Записи встреч, упомянутые на страницах моих пространств: открываются по ссылке, только чтение.
    out.closedLinks = closedLinks(user.id);
    out.linkedPages = grantedPages(user.id);
    // Страницы, куда пригласили напрямую: остаются у владельца в его пространстве, у приглашённого — в «Сторонних».
    out.sharedPages = all<{owner_id: string; page_id: string}>(
        'SELECT s.owner_id, s.page_id FROM w_page_shares s JOIN w_pages p ON p.user_id = s.owner_id AND p.id = s.page_id WHERE s.user_id = ?', user.id)
        .map((s) => {
            const p = pageRow(s.owner_id, s.page_id)!;
            const o = one<{name: string | null; email: string}>('SELECT name, email FROM users WHERE id = ?', s.owner_id)!;
            return { ...pageMeta(p), owner: { id: s.owner_id, name: o.name || '', email: o.email } };
        });
    out.members = spaceMembers(user.id);
    json(c.res, 200, out);
});

ws.on('POST', '/v1/w/records', (c) => {
    const user = member(c);
    const kind = kindOf(c.body.kind), id = idOf(c.body.id);
    const data = c.body.data && typeof c.body.data === 'object' ? (c.body.data as Record<string, unknown>) : {};
    let owner = user.id;
    if (kind === 'space') {
        try { owner = spaceOwner(user.id, id); } catch { /* новое пространство */ }
        if (owner !== user.id) throw new HttpError(403, 'Настройки пространства меняет его создатель');
    }
    if (kind === 'task') { owner = taskOwner(user.id, id, data.spaceId); prepareTask(owner, user.id, id, data); }
    if (kind === 'pgroup') checkGroup(user.id, id, data);
    if (WIKI_KINDS.has(kind)) {
        owner = prepareWiki(user.id, kind, id, data);
        putRecord(owner, kind, id, data, typeof c.body.sort === 'number' ? c.body.sort : undefined, user.id);
        return json(c.res, 200, record(owner, kind, id));
    }
    if (kind === 'folder') {
        const existing = (() => { try { return itemOwner(user.id, 'folder', id); } catch { return null; } })();
        owner = spaceOwner(user.id, idOf(data.spaceId));
        if (owner !== user.id) {
            if (data.type === 'project' && !existing) throw new HttpError(403, 'Проекты создаёт владелец пространства');
            assertWritable(owner, String(data.spaceId), user.id, data.type === 'project' ? id : (data.parentId as string | null));
        }
        checkProject(owner, id, data, user.id);
        if (!existing && record(owner, 'folder', id)) throw new HttpError(409, 'Идентификатор уже занят');
        if (data.parentId) { const parent = record(owner, 'folder', idOf(data.parentId)); if (!parent || parent.spaceId !== data.spaceId || parent.id === id) throw new HttpError(400, 'Неверная родительская папка'); }
        if (data.type === 'project' && data.parentId) throw new HttpError(400, 'Проект создаётся только в корне пространства');
        if (existing && record(existing, 'folder', id)?.spaceId !== data.spaceId) throw new HttpError(400, 'Перенос папки между пространствами невозможен');
        if (data.parentId && folderTree(owner, id).includes(String(data.parentId))) throw new HttpError(400, 'Папку нельзя переместить внутрь неё самой');
        if (existing && existing !== owner) throw new HttpError(400, 'Перенос между владельцами невозможен');
    }
    const { shared: _shared, ...clean } = data;
    putRecord(owner, kind, id, clean, typeof c.body.sort === 'number' ? c.body.sort : undefined, user.id);
    // Владелец командного пространства — его участник: нужно для bootstrap.members и инвайтов.
    if (kind === 'space' && clean.type === 'team') run('INSERT OR IGNORE INTO w_space_members (owner_id, space_id, user_id) VALUES (?, ?, ?)', owner, id, user.id);
    json(c.res, 200, record(owner, kind, id));
});

ws.on('POST', '/v1/w/records/delete', (c) => {
    const user = member(c);
    const kind = kindOf(c.body.kind), id = idOf(c.body.id);
    const owner = kind === 'folder' ? itemOwner(user.id, 'folder', id) : kind === 'task' ? taskOwner(user.id, id, null) : WIKI_KINDS.has(kind) ? wikiOwner(user.id, kind, id) : user.id;
    if (kind === 'space' && !record(user.id, 'space', id)) throw new HttpError(403, 'Удалить пространство может только владелец');
    if (kind === 'folder' && owner !== user.id) {
        const f = record(owner, 'folder', id);
        if (f?.type === 'project') throw new HttpError(403, 'Удалить проект может только владелец пространства');
        assertWritable(owner, String(f?.spaceId), user.id, id);
    }
    tx(() => { if (kind === 'pgroup') ungroup(owner, id); removeRecord(owner, kind, id, user.id); if (kind === 'space') { run('DELETE FROM w_space_members WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_space_invites WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_space_email_invites WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_invite_links WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_page_grants WHERE space_owner=? AND space_id=?', owner, id); } });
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
                savePage(owner, id, data, undefined, user.id);
            } else {
                const kind = kindOf(op.kind), data = (op.data ?? {}) as Record<string, unknown>;
                if (WIKI_KINDS.has(kind)) throw new HttpError(400, 'Вики сохраняется через /v1/w/records');
                let owner = user.id;
                if (kind === 'space') { try { owner = spaceOwner(user.id, id); } catch { /* новое пространство */ } if (owner !== user.id) continue; }
                if (kind === 'task') { owner = taskOwner(user.id, id, data.spaceId); prepareTask(owner, user.id, id, data); }
                if (kind === 'folder') {
                    try { owner = itemOwner(user.id, 'folder', id); } catch { owner = spaceOwner(user.id, idOf(data.spaceId)); }
                    checkProject(owner, id, data, user.id);
                }
                const { shared: _shared, ...clean } = data;
                putRecord(owner, kind, id, clean, typeof op.sort === 'number' ? op.sort : undefined, user.id);
            }
        }
    });
    json(c.res, 200, { ok: true });
});

// Публиковать можно собственные страницы и страницы общих пространств, где пользователь участник; токен не раскрывает владельца.
ws.on('GET', '/v1/w/pages/:id/public', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share' || via === 'grant') throw new HttpError(403, 'Публиковать страницу может владелец');
    assertPageWritable(owner, id, user.id);
    const link = one<{token: string}>('SELECT token FROM w_public_pages WHERE user_id=? AND page_id=?', owner, id);
    json(c.res, 200, { token: link?.token ?? null });
});
ws.on('POST', '/v1/w/pages/:id/public', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share' || via === 'grant') throw new HttpError(403, 'Публиковать страницу может владелец');
    assertPageWritable(owner, id, user.id);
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
    const pref = (key: string) => setting(link!.user_id, `page.${link!.page_id}.${key}`);
    // «На всю ширину» включено по умолчанию, как в приложении (saturnweb/src/page.js): выключает только явный '0'.
    json(c.res, 200, { title: p.title, icon: p.icon, cover: p.cover, content: publicContent(p.content), wide: pref('wide') !== '0', smallText: pref('smallText') === '1' });
});

/** Ссылки из текста страниц: на страницы (#page:, блок «Ссылка на страницу») и задачи (#task:). */
export function contentLinks(content: string) {
    const pages = new Set<string>(), tasks = new Set<string>();
    for (const [, id] of content.matchAll(/#page:([\w-]+)/g)) pages.add(id);
    for (const [, id] of content.matchAll(/"type"\s*:\s*"pageLink"\s*,\s*"data"\s*:\s*\{\s*"id"\s*:\s*"([\w-]+)"/g)) pages.add(id);
    for (const [, key] of content.matchAll(/#task:([\w-]+)/g)) tasks.add(key.toUpperCase());
    return { pages: [...pages], tasks: [...tasks] };
}

/** Связи страниц для виджета Graph View: только страницы, к которым у пользователя есть доступ. */
ws.on('POST', '/v1/w/graph', (c) => {
    const user = member(c);
    const ids = (Array.isArray(c.body.ids) ? c.body.ids : []).slice(0, 500).map(String);
    const links: Record<string, { pages: string[]; tasks: string[] }> = {};
    for (const id of ids) {
        try {
            const p = pageRow(pageAccess(user.id, id).owner, id);
            if (p) links[id] = contentLinks(p.content || '');
        } catch { /* нет доступа — пропускаем */ }
    }
    json(c.res, 200, { links });
});

ws.on('GET', '/v1/w/pages/:id', (c) => {
    const user = member(c);
    const { owner, via } = pageAccess(user.id, c.params.id);
    const p = pageRow(owner, c.params.id);
    if (!p) throw new HttpError(404, 'Страница не найдена');
    json(c.res, 200, { ...pageMeta(p), content: p.content, ...(via === 'grant' || (via === 'space' && projectPermission(owner, p.space_id, user.id, scopeOf(owner, p.space_id, user.id).projectOf(p.folder_id)) !== 'write') ? { readOnly: true } : {}) });
});

// MARK: - Доступ к странице по приглашению («Сторонние» у приглашённого)

/** Кто имеет доступ к странице по приглашению. Видит владелец и участники пространства. */
ws.on('GET', '/v1/w/pages/:id/shares', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share' || via === 'grant') throw new HttpError(403, 'Управлять доступом может владелец страницы');
    assertPageWritable(owner, id, user.id);
    const shares = all<{user_id: string; name: string | null; email: string}>(
        'SELECT s.user_id, u.name, u.email FROM w_page_shares s JOIN users u ON u.id = s.user_id WHERE s.owner_id = ? AND s.page_id = ? ORDER BY s.created_at', owner, id)
        .map(s => ({ userId: s.user_id, name: s.name || '', email: s.email }));
    json(c.res, 200, { shares });
});
ws.on('POST', '/v1/w/pages/:id/share', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share' || via === 'grant') throw new HttpError(403, 'Управлять доступом может владелец страницы');
    assertPageWritable(owner, id, user.id);
    const email = str(c.body.email, 320).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Укажите корректную почту');
    if (email === user.email.toLowerCase()) throw new HttpError(400, 'Это ваша страница');
    const target = one<{id: string}>('SELECT id FROM users WHERE lower(email) = ?', email);
    if (!target) throw new HttpError(404, 'Пользователь с такой почтой не зарегистрирован в Artifact');
    if (target.id === owner) throw new HttpError(400, 'Это ваша страница');
    run('INSERT OR IGNORE INTO w_page_shares (owner_id, page_id, user_id, created_at) VALUES (?, ?, ?, ?)', owner, id, target.id, Date.now());
    touch([owner, target.id]);
    json(c.res, 200, { ok: true });
});
ws.on('POST', '/v1/w/pages/:id/share/delete', c => {
    const user = member(c), id = idOf(c.params.id), { owner, via } = pageAccess(user.id, id);
    if (via === 'share' || via === 'grant') throw new HttpError(403, 'Управлять доступом может владелец страницы');
    assertPageWritable(owner, id, user.id);
    const email = str(c.body.email, 320).trim().toLowerCase();
    const target = one<{id: string}>('SELECT id FROM users WHERE lower(email) = ?', email);
    if (!target) throw new HttpError(404, 'Пользователь не найден');
    run('DELETE FROM w_page_shares WHERE owner_id = ? AND page_id = ? AND user_id = ?', owner, id, target.id);
    touch([owner, target.id]);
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
            savePage(owner, id, { content: value.content, title: value.title, icon: value.icon || '', cover: value.cover || '', spaceId: value.spaceId, folderId: value.folderId, sort: value.sort, created: value.created }, undefined, user.id);
            source = pageRow(owner, id)!;
        }
        if (!one('SELECT 1 FROM w_page_recovery WHERE user_id=? AND source_id=? AND recovery_id=?', user.id, id, recoveryId)) {
            savePage(owner, copyId!, { content: value.content, title: `${str(value.title, 450)} — восстановленная копия`, icon: value.icon || '', cover: value.cover || '', spaceId: source!.space_id, folderId: source!.folder_id }, undefined, user.id);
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
    if (owner !== user.id && folderId !== old.folder_id) assertWritable(owner, target, user.id, folderId as string | null);
    savePage(owner, id, merged, Math.max(Date.now(), old.updated_at + 1), user.id);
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
    if (owner !== user.id && targetSpace && !one('SELECT 1 FROM w_page_shares WHERE owner_id=? AND page_id=? AND user_id=?', owner, id, user.id)) {
        assertWritable(owner, targetSpace, user.id, 'folderId' in c.body ? (c.body.folderId as string | null) : pageRow(owner, id)?.folder_id);
    }
    requireMergeForShared(owner, id);
    json(c.res, 200, savePage(owner, id, c.body, undefined, user.id));
});

/** Содержимое новой главной проекта — то же, что создают приложения: вступление и сетка виджетов. */
export function projectHomeContent() {
    return JSON.stringify({ time: Date.now(), version: '2.31.7', blocks: [
        { id: 'intro', type: 'paragraph', data: { text: 'О проекте: цели, сроки, команда. Ниже — сетка виджетов, её можно двигать и дополнять через «/» → Widget Polygon.' } },
        { id: 'grid', type: 'polygon', data: { rows: 7, widgets: [
            { id: 'w-tasks', kind: 'tasks', x: 0, y: 0, w: 6, h: 4 },
            { id: 'w-progress', kind: 'progress', x: 6, y: 0, w: 3, h: 2 },
            { id: 'w-countdown', kind: 'countdown', x: 9, y: 0, w: 3, h: 2 },
            { id: 'w-deadlines', kind: 'deadlines', x: 6, y: 2, w: 6, h: 2 },
            { id: 'w-folders', kind: 'folders', x: 0, y: 4, w: 12, h: 3 },
        ] } },
        { id: 'after', type: 'paragraph', data: { text: '' } },
    ] });
}

/**
 * Главная проекта («Обзор») — одна страница на проект у владельца пространства, её видят и правят все участники
 * с доступом к проекту. Участник не создаёт её у себя (мог бы затереть общую ещё до синхронизации) — просит сервер:
 * тот создаёт страницу, только если её нет.
 */
ws.on('POST', '/v1/w/projects/:id/home', (c) => {
    const user = member(c), id = idOf(c.params.id);
    const owner = itemOwner(user.id, 'folder', id);
    const project = record(owner, 'folder', id);
    if (!project || project.type !== 'project') throw new HttpError(400, 'Это не проект');
    const page = `home-${id}`;
    if (!pageRow(owner, page)) savePage(owner, page, { spaceId: project.spaceId, folderId: id, title: project.name || 'Проект', content: projectHomeContent() }, undefined, owner);
    json(c.res, 200, { id: page });
});

ws.on('POST', '/v1/w/pages/:id/delete', (c) => {
    const user = member(c);
    deletePage(itemOwner(user.id, 'page', c.params.id), c.params.id, user.id);
    json(c.res, 200, { ok: true });
});

ws.on('POST', '/v1/w/pages/:id/append', (c) => {
    const user = member(c);
    json(c.res, 200, appendMarkdown(itemOwner(user.id, 'page', c.params.id), c.params.id, str(c.body.markdown, 200_000), str(c.body.heading, 200) || undefined, user.id));
});

ws.on('GET', '/v1/w/search', (c) => {
    const user = member(c);
    json(c.res, 200, { hits: [ ...search(user.id, str(c.url.searchParams.get('q'), 200)), ...shared(user.id).flatMap(m => { const sc = scopeOf(m.owner_id, m.space_id, user.id); return search(m.owner_id, str(c.url.searchParams.get('q'), 200)).filter(h => h.page.spaceId === m.space_id && sc.pageOk(h.page.folderId)); }) ] });
});

ws.on('GET', '/v1/w/tasks', (c) => json(c.res, 200, { tasks: (() => { const id = member(c).id; return [...tasks(id), ...shared(id).flatMap(m => { const sc = scopeOf(m.owner_id, m.space_id, id); return tasks(m.owner_id).filter(t => { const p = pageRow(m.owner_id, t.pageId); return p?.space_id === m.space_id && sc.pageOk(p.folder_id); }); })]; })() }));

ws.on('POST', '/v1/w/tasks', (c) => {
    const user = member(c);
    const path = Array.isArray(c.body.path) ? (c.body.path as unknown[]).map(Number).filter(Number.isInteger) : [];
    setTask(itemOwner(user.id, 'page', idOf(c.body.pageId)), idOf(c.body.pageId), Number(c.body.block), path, str(c.body.title, 100_000), c.body.done === true, user.id);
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

/** Пароль ящика или ключ модели — только приложениям Artifact (macOS…): им нужен сам пароль, чтобы ходить в почту. */
const NATIVE = new Set(['macos', 'ios', 'android', 'windows']);
ws.on('POST', '/v1/w/secrets/reveal', (c) => {
    const user = member(c);
    const session = findSession(bearer(c.req.headers.authorization), 'app');
    if (!session || !NATIVE.has(session.platform)) throw new HttpError(403, 'Пароли выдаются только приложениям Artifact');
    json(c.res, 200, { value: secret(user.id, secretKey(c.body.key)) });
});

// MARK: - Синхронизация с приложениями

/** Что macOS держит у себя и сверяет с сервером: страницы и эти записи. */
const SYNCED = ['space', 'folder', 'mailAccount', 'calAccount', 'model', 'task'];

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
        const sc = scopeOf(m.owner_id, m.space_id, user.id);
        if (space) recs.push({ kind: 'space', ...space, shared: true, role: memberRole(m.owner_id, m.space_id, user.id), projectPermissions: JSON.parse(membership(m.owner_id, m.space_id, user.id)?.permissions || '{}'), ...(sc.allowed ? { projects: sc.allowed } : {}) });
        recs.push(...records(m.owner_id, 'folder').filter(f => f.spaceId === m.space_id && sc.folderOk(f.id)).map(f => ({ kind: 'folder', ...f })));
        pages.push(...all<PageRow>('SELECT * FROM w_pages WHERE user_id=? AND space_id=?', m.owner_id, m.space_id).filter(p => sc.pageOk(p.folder_id)).map(p => ({ ...pageMeta(p), content: p.content })));
        recs.push(...records(m.owner_id, 'task').filter(t => t.spaceId === m.space_id && (!sc.allowed || sc.allowed.includes(String(t.projectId)))).map(t => ({ kind: 'task', ...t })));
    }
    json(c.res, 200, { now, pages, records: recs, deleted, team: teamSpaces(user.id), members: spaceMembers(user.id) });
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
                if (op.deleted) { deletePage(owner, id, user.id); continue; }
                requireMergeForShared(owner, id);
                const target = idOf(data.spaceId || old?.space_id);
                if (spaceOwner(user.id, target) !== owner || (old && owner !== user.id && old.space_id !== target)) throw new HttpError(403, 'Нет доступа к пространству');
                if (data.folderId) { const folder = record(owner, 'folder', idOf(data.folderId)); if (!folder || folder.spaceId !== target) throw new HttpError(400, 'Неверная папка'); }
                const updated = Number(data.updated) || Date.now();
                if (old && old.updated_at > updated) { skipped.push(id); continue; }
                savePage(owner, id, data, updated, user.id);
                continue;
            }
            const kind = kindOf(op.kind);
            if (WIKI_KINDS.has(kind)) continue; // вики есть только в вебе и сохраняется через /v1/w/records
            let owner = user.id;
            if (kind === 'task') {
                // Задачи из приложений — по тем же правилам, что из веба: у владельца пространства, номер выдаёт сервер.
                let existing: string | undefined;
                try { existing = taskOwner(user.id, id, null); if (!record(existing, 'task', id)) existing = undefined; } catch { /* новая */ }
                if (op.deleted) { if (existing) removeRecord(existing, kind, id, user.id); continue; }
                const merged = { ...(existing ? record(existing, 'task', id) : {}), ...data } as Record<string, unknown>;
                const { id: _i, sort: _s, updated: _u, ...clean } = merged;
                owner = existing ?? taskOwner(user.id, id, clean.spaceId);
                prepareTask(owner, user.id, id, clean);
                putRecord(owner, kind, id, clean, typeof op.sort === 'number' ? op.sort : undefined, user.id);
                continue;
            }
            if (kind === 'pgroup' && !op.deleted) { try { checkGroup(user.id, id, data); } catch { continue; } }
            if (kind === 'space') {
                try { owner = spaceOwner(user.id, id); } catch { if (op.deleted) continue; }
                if (owner !== user.id && op.deleted) throw new HttpError(403, 'Удалить пространство может только владелец');
                if (owner !== user.id) continue;
            } else if (kind === 'folder') {
                let existing: string | undefined;
                try { existing = itemOwner(user.id, 'folder', id); } catch { /* новая папка */ }
                if (op.deleted) { if (existing) removeRecord(existing, kind, id, user.id); continue; }
                owner = spaceOwner(user.id, idOf(data.spaceId));
                if (!existing && record(owner, kind, id)) throw new HttpError(409, 'Идентификатор уже занят');
                if (existing && (existing !== owner || record(existing, kind, id)?.spaceId !== data.spaceId)) throw new HttpError(400, 'Перенос папки между пространствами невозможен');
                if (data.parentId) { const parent = record(owner, kind, idOf(data.parentId)); if (!parent || parent.spaceId !== data.spaceId || parent.id === id) throw new HttpError(400, 'Неверная родительская папка'); }
                if (data.type === 'project' && data.parentId) throw new HttpError(400, 'Проект создаётся только в корне пространства');
                if (data.type === 'project' || record(owner, kind, id)?.type === 'project') checkProject(owner, id, { ...record(owner, kind, id), ...data }, user.id);
            }
            if (op.deleted) {
                if (kind === 'pgroup') ungroup(owner, id);
                removeRecord(owner, kind, id, user.id);
                if (kind === 'space') { run('DELETE FROM w_space_members WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_space_invites WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_space_email_invites WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_invite_links WHERE owner_id=? AND space_id=?', owner, id); run('DELETE FROM w_page_grants WHERE space_owner=? AND space_id=?', owner, id); }
                continue;
            }
            putRecord(owner, kind, id, { ...record(owner, kind, id), ...data }, typeof op.sort === 'number' ? op.sort : undefined, user.id);
        }
    });
    json(c.res, 200, { ok: true, skipped });
});

export function secret(userId: string, key: string) {
    const row = one<{ value: string }>('SELECT value FROM w_secrets WHERE user_id = ? AND key = ?', userId, key);
    return row ? open(row.value) : '';
}


// Durable project history; snapshots preserve titles after deletion.
db.exec(`CREATE TABLE IF NOT EXISTS w_project_activity (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, owner_id TEXT NOT NULL, project_id TEXT NOT NULL,
    type TEXT NOT NULL, target_id TEXT NOT NULL, title TEXT NOT NULL, actor_id TEXT NOT NULL,
    at INTEGER NOT NULL, comment_id TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS w_project_activity_project ON w_project_activity(owner_id, project_id, seq DESC);`);

/** Ignore discussion metadata, comment anchors and Editor.js save timestamps. */
export function activityPageContent(content: string): string {
    try {
        const { comments, time, version, ...document } = JSON.parse(content);
        const normalize = (value: any): any => {
            if (typeof value === 'string') return value.replace(/<ins\b(?=[^>]*\bclass=["'][^"']*\bsaturn-comment\b)[^>]*>([\s\S]*?)<\/ins>/gi, '$1');
            if (Array.isArray(value)) return value.map(normalize);
            if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, normalize(value[k])]));
            return value;
        };
        return JSON.stringify(normalize(document));
    } catch { return content; }
}

function inlineActivityComments(content: string): { id: string; text: string; author?: any; parentId?: string }[] {
    try {
        const comments = JSON.parse(content).comments;
        return Array.isArray(comments) ? comments.filter(c => c && typeof c === 'object').flatMap(c => [{ ...c, parentId: '' }, ...(Array.isArray(c.replies) ? c.replies.filter((r: any) => r && typeof r === 'object').map((r: any) => ({ ...r, parentId: c.id })) : [])])
            .filter(c => c && typeof c.id === 'string' && typeof c.text === 'string') : [];
    } catch { return []; }
}
function activityComment(owner: string, project: string, target: string, comment: string) {
    const empty = { preview: '', replyTo: null as null | { id: string; author: string; text: string } };
    if (!comment) return empty;
    const p = pageRow(owner, target);
    if (!p || scopeOf(owner, p.space_id, owner).projectOf(p.folder_id) !== project) return empty;
    if (comment.startsWith('inline:')) {
        const comments = inlineActivityComments(p.content);
        const current = comments.find(c => c.id === comment.slice(7));
        const parent = comments.find(c => c.id === current?.parentId);
        return { preview: current?.text || '', replyTo: current?.parentId ? {
            id: 'inline:' + current.parentId, author: typeof parent?.author === 'string' ? parent.author : parent?.author?.name || 'Участник', text: parent?.text || 'Комментарий удалён',
        } : null };
    }
    const current = one<any>('SELECT * FROM w_comments WHERE id=? AND owner_id=? AND page_id=?', comment, owner, target);
    const parent = current?.reply_to ? one<any>('SELECT * FROM w_comments WHERE id=? AND owner_id=? AND page_id=?', current.reply_to, owner, target) : null;
    return { preview: current && !current.deleted_at ? current.text : '', replyTo: current?.reply_to ? {
        id: current.reply_to, author: parent ? activityActor(parent.author_id).name : 'Участник', text: parent && !parent.deleted_at ? parent.text : 'Комментарий удалён',
    } : null };
}
function activityActor(id: string) {
    const user = one<{name: string; nickname: string}>('SELECT name, nickname FROM users WHERE id=?', id);
    const photo = setting(id, 'profile.avatar') || '';
    return { id, name: user?.name || user?.nickname || 'Участник', photo: photo.length < 600 && /^(\/v1\/f\/|https:\/\/)/.test(photo) ? photo : '' };
}

export function logProjectActivity(owner: string, project: string, type: string, target: string, title: string, actor: string, comment = '') {
    const folder = project && record(owner, 'folder', project);
    if (!folder || folder.type !== 'project' || folder.parentId) return;
    // Coalesce autosaves from the same editor; do not fabricate events for unchanged saves.
    const last = type === 'page.edited' ? one<any>('SELECT * FROM w_project_activity WHERE owner_id=? AND project_id=? ORDER BY seq DESC LIMIT 1', owner, project) : null;
    if (last?.type === type && last.target_id === target && last.actor_id === actor && Date.now() - last.at < 60_000) {
        run('UPDATE w_project_activity SET title=?, at=? WHERE seq=?', title, Date.now(), last.seq);
        return;
    }
    run('INSERT INTO w_project_activity(owner_id, project_id, type, target_id, title, actor_id, at, comment_id) VALUES(?,?,?,?,?,?,?,?)', owner, project, type, target, title, actor, Date.now(), comment);
}
export function logPageActivity(owner: string, id: string, type: string, actor: string, comment = '') {
    const p = pageRow(owner, id);
    if (!p) return;
    const project = scopeOf(owner, p.space_id, owner).projectOf(p.folder_id);
    if (project) logProjectActivity(owner, project, type, id, p.title, actor, comment);
}

ws.on('GET', '/v1/w/projects/:id/activity', c => {
    const user = member(c), project = idOf(c.params.id);
    const owner = itemOwner(user.id, 'folder', project);
    const folder = record(owner, 'folder', project);
    if (!folder || folder.type !== 'project' || folder.parentId) throw new HttpError(404, 'Проект не найден');
    const types = c.url.searchParams.has('types') ? c.url.searchParams.get('types')!.split(',').filter(Boolean) : [];
    const known = new Set(['page.created', 'page.edited', 'page.deleted', 'comment', 'task.created', 'task.moved', 'task.closed']);
    if (types.some(t => !known.has(t))) throw new HttpError(400, 'Неизвестный тип события');
    const limit = Math.min(100, Math.max(1, Math.floor(Number(c.url.searchParams.get('limit'))) || 50));
    const filter = c.url.searchParams.has('types') ? (types.length ? ` AND a.type IN (${types.map(() => '?').join(',')})` : ' AND 0') : '';
    const events = all<any>(`SELECT a.*, COALESCE(NULLIF(u.name,''), NULLIF(u.nickname,''), 'Участник') AS actor
        FROM w_project_activity a LEFT JOIN users u ON u.id=a.actor_id
        WHERE a.owner_id=? AND a.project_id=?${filter} ORDER BY a.seq DESC LIMIT ?`, owner, project, ...types, limit);
    json(c.res, 200, { project, events: events.map(e => ({
        id: e.seq, project, type: e.type, title: e.title, actor: e.actor, actorProfile: activityActor(e.actor_id), at: e.at,
        page: e.type.startsWith('page.') || e.type === 'comment' ? (pageRow(owner, e.target_id) && scopeOf(owner, folder.spaceId, user.id).projectOf(pageRow(owner, e.target_id)?.folder_id) === project ? e.target_id : '') : '',
        task: e.type.startsWith('task.') ? (() => { const t = record(owner, 'task', e.target_id); return t?.projectId === project ? `${folder.code}-${t.number}` : ''; })() : '',
        commentId: e.comment_id, ...activityComment(owner, project, e.target_id, e.comment_id),
    })) });
});

// Roles belong to a space; read/write permissions belong to a project.
function membership(owner: string, space: string, user: string) {
    return one<{role: string; permissions: string; projects: string | null}>('SELECT role, permissions, projects FROM w_space_members WHERE owner_id=? AND space_id=? AND user_id=?', owner, space, user);
}
function memberRole(owner: string, space: string, user: string) {
    return owner === user ? 'architect' : membership(owner, space, user)?.role || 'member';
}
function projectPermission(owner: string, space: string, user: string, project: string | null) {
    if (owner === user) return 'write';
    const m = membership(owner, space, user);
    if (!m) return 'none';
    const allowed = allowedProjects(owner, space, user);
    if (allowed && (!project || !allowed.includes(project))) return 'none';
    return project ? JSON.parse(m.permissions || '{}')[project] || 'write' : 'write';
}
export function assertPageWritable(owner: string, id: string, actor: string) {
    const p = pageRow(owner, id);
    if (p && membership(owner, p.space_id, actor)) assertWritable(owner, p.space_id, actor, p.folder_id);
}
function assertRecordWritable(owner: string, kind: string, id: string, data: Record<string, any>, actor: string) {
    if (owner === actor || !['folder', 'task', 'wiki', 'wikiPage'].includes(kind)) return;
    const old = record(owner, kind, id);
    for (const value of [old, data].filter(Boolean)) {
        const folder = kind === 'task' || WIKI_KINDS.has(kind) ? value.projectId || null : value.type === 'project' ? id : value.parentId;
        assertWritable(owner, String(value.spaceId || old?.spaceId || ''), actor, folder);
    }
}

/** Вебхуки проекта: журнал последних доставок и проверочное событие. Только Архитектор и Модераторы. */
function managedProject(c: Ctx) {
    const user = member(c), id = idOf(c.params.id), owner = itemOwner(user.id, 'folder', id);
    const p = projectOf(owner, id);
    if (!p) throw new HttpError(404, 'Проект не найден');
    if (!isManager(owner, String(p.spaceId), user.id)) throw new HttpError(403, 'Вебхуки настраивают Архитектор и Модераторы');
    return { user, owner, p };
}
ws.on('GET', '/v1/w/projects/:id/webhooks/log', c => json(c.res, 200, { log: webhookLog(managedProject(c).p.id) }));
ws.on('POST', '/v1/w/projects/:id/webhooks/test', async c => {
    const { p, user } = managedProject(c);
    const hook = str(c.body.hookId, 40);
    if (!p.webhooks?.some((w: any) => w.id === hook)) throw new HttpError(404, 'Вебхук не найден — сохраните его');
    const [status] = await deliver(p, 'ping', { actor: user.id, message: 'Проверка вебхука Artifact' }, hook);
    json(c.res, 200, { status });
});

ws.on('GET', '/v1/w/projects/:id/access', c => {
    const user = member(c), id = idOf(c.params.id), owner = itemOwner(user.id, 'folder', id);
    const project = record(owner, 'folder', id);
    if (project?.type !== 'project') throw new HttpError(404, 'Проект не найден');
    const space = String(project.spaceId), role = memberRole(owner, space, user.id);
    const architect = one<{id: string; name: string; email: string}>('SELECT id, name, email FROM users WHERE id=?', owner)!;
    const members = all<{user_id: string; name: string; email: string; role: string}>('SELECT m.user_id, m.role, u.name, u.email FROM w_space_members m JOIN users u ON u.id=m.user_id WHERE m.owner_id=? AND m.space_id=? AND m.user_id<>? ORDER BY u.name, u.email', owner, space, owner)
        .map(m => ({ id: m.user_id, name: m.name, email: m.email, role: m.role, permission: projectPermission(owner, space, m.user_id, id) }))
        .filter(m => role === 'architect' || m.permission !== 'none');
    json(c.res, 200, { role, members: [{ ...architect, role: 'architect', permission: 'write' }, ...members] });
});
ws.on('POST', '/v1/w/projects/:id/access', c => {
    const user = member(c), id = idOf(c.params.id), owner = itemOwner(user.id, 'folder', id);
    const p = record(owner, 'folder', id);
    if (p?.type !== 'project') throw new HttpError(404, 'Проект не найден');
    const space = String(p.spaceId), role = memberRole(owner, space, user.id), target = idOf(c.body.userId);
    if (!['architect', 'moderator'].includes(role)) throw new HttpError(403, 'Права меняет Архитектор или Модератор');
    if (target === owner) throw new HttpError(403, 'Права Архитектора нельзя изменить');
    const m = membership(owner, space, target);
    if (!m) throw new HttpError(404, 'Участник не найден');
    const permission = c.body.permission;
    if (!['none', 'read', 'write'].includes(String(permission))) throw new HttpError(400, 'Неверные права');
    const previous = projectPermission(owner, space, target, id);
    if (role !== 'architect' && (permission === 'none' || previous === 'none')) throw new HttpError(403, 'Доступ предоставляет и отзывает только Архитектор');
    const permissions = JSON.parse(m.permissions || '{}');
    permissions[id] = permission === 'read' ? 'read' : 'write';
    let projects = allowedProjects(owner, space, target);
    if (permission === 'none') projects = (projects || records(owner, 'folder').filter(f => f.spaceId === space && f.type === 'project').map(f => String(f.id))).filter(x => x !== id);
    else if (projects && !projects.includes(id)) projects.push(id);
    run('UPDATE w_space_members SET projects=?, permissions=? WHERE owner_id=? AND space_id=? AND user_id=?', projects ? JSON.stringify(projects) : null, JSON.stringify(permissions), owner, space, target);
    touch([owner, target, user.id]);
    json(c.res, 200, { ok: true });
});
ws.on('POST', '/v1/w/spaces/:id/role', c => {
    const { user, spaceId } = ownSpace(c), target = idOf(c.body.userId);
    if (target === user.id) throw new HttpError(403, 'Используйте передачу пространства');
    if (!membership(user.id, spaceId, target)) throw new HttpError(404, 'Участник не найден');
    if (!['member', 'moderator'].includes(String(c.body.role))) throw new HttpError(400, 'Неверная роль');
    run('UPDATE w_space_members SET role=? WHERE owner_id=? AND space_id=? AND user_id=?', String(c.body.role), user.id, spaceId, target);
    touch([user.id, target]);
    json(c.res, 200, { ok: true });
});

ws.on('POST', '/v1/w/spaces/:id/transfer', c => {
    const { user, spaceId } = ownSpace(c), target = idOf(c.body.userId), owner = user.id;
    if (target === owner || !membership(owner, spaceId, target)) throw new HttpError(400, 'Выберите другого участника пространства');
    // Move the complete space atomically, preserving IDs, links, authors and history.
    tx(() => {
        db.exec('PRAGMA defer_foreign_keys = ON');
        const pages = all<{id: string}>('SELECT id FROM w_pages WHERE user_id=? AND space_id=?', owner, spaceId);
        const recs = all<{kind: string; id: string}>('SELECT kind, id FROM w_records WHERE user_id=? AND ((kind=\'space\' AND id=?) OR json_extract(data, \'$.spaceId\')=?)', owner, spaceId, spaceId);
        for (const r of recs) if (record(target, r.kind, r.id)) throw new HttpError(409, 'У получателя уже есть запись с таким идентификатором');
        for (const p of pages) if (pageRow(target, p.id)) throw new HttpError(409, 'У получателя уже есть страница с таким идентификатором');
        for (const p of pages) {
            const source = pageRow(owner, p.id)!;
            for (const match of (source.content + ' ' + source.cover).matchAll(/\/v1\/f\/([A-Za-z0-9_.-]+)/g)) {
                run('UPDATE w_files SET user_id=? WHERE user_id=? AND id=?', target, owner, match[1]);
            }
            for (const table of ['w_page_shares', 'w_page_edits', 'w_page_saves', 'w_page_grants', 'w_comments', 'w_notifications']) {
                run(`UPDATE ${table} SET owner_id=? WHERE owner_id=? AND page_id=?`, target, owner, p.id);
            }
            run('UPDATE w_public_pages SET user_id=? WHERE user_id=? AND page_id=?', target, owner, p.id);
            run('UPDATE w_page_recovery SET user_id=? WHERE user_id=? AND source_id=?', target, owner, p.id);
        }
        run('UPDATE w_pages SET user_id=?, changed_at=? WHERE user_id=? AND space_id=?', target, Date.now(), owner, spaceId);
        for (const r of recs) {
            run('UPDATE w_records SET user_id=?, updated_at=? WHERE user_id=? AND kind=? AND id=?', target, Date.now(), owner, r.kind, r.id);
            if (r.kind === 'folder') run('UPDATE w_project_activity SET owner_id=? WHERE owner_id=? AND project_id=?', target, owner, r.id);
        }
        run("INSERT OR IGNORE INTO w_space_members(owner_id, space_id, user_id) VALUES(?,?,?)", owner, spaceId, owner);
        run("UPDATE w_space_members SET role='member', projects=NULL, permissions='{}' WHERE owner_id=? AND space_id=? AND user_id IN (?,?)", owner, spaceId, owner, target);
        for (const table of ['w_space_members', 'w_space_invites', 'w_space_email_invites', 'w_invite_links']) run(`UPDATE ${table} SET owner_id=? WHERE owner_id=? AND space_id=?`, target, owner, spaceId);
        run('UPDATE w_page_grants SET space_owner=? WHERE space_owner=? AND space_id=?', target, owner, spaceId);
    });
    touch(spaceUsers(target, spaceId));
    json(c.res, 200, { ok: true });
});

// MARK: - Приглашения по ссылке

/**
 * Ссылка-приглашение в пространство или в один его проект. Создают Архитектор и Модераторы; срок — от часа до
 * бессрочной, бессрочных ссылок может быть сколько угодно. Каждый, кто открыл ссылку, попадает в w_invite_link_uses:
 * opened → accepted / declined, — создатель и управляющие видят ответы в настройках.
 */
db.exec(`CREATE TABLE IF NOT EXISTS w_invite_links (
    id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, space_id TEXT NOT NULL, project_id TEXT,
    creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, expires_at INTEGER, revoked_at INTEGER);
CREATE INDEX IF NOT EXISTS w_invite_links_space ON w_invite_links(owner_id, space_id);
CREATE TABLE IF NOT EXISTS w_invite_link_uses (
    link_id TEXT NOT NULL REFERENCES w_invite_links(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'opened', opened_at INTEGER NOT NULL, decided_at INTEGER,
    PRIMARY KEY(link_id, user_id));`);

export const INVITE_TTL: Record<string, number | null> = { '1h': 3600_000, '1d': 86400_000, '3d': 3 * 86400_000, '7d': 7 * 86400_000, '30d': 30 * 86400_000, never: null };
interface LinkRow { id: string; token: string; owner_id: string; space_id: string; project_id: string | null; creator_id: string; created_at: number; expires_at: number | null; revoked_at: number | null }

/** Кто может приглашать: Архитектор и Модераторы; в проект — если у Модератора есть к нему доступ. */
function canInvite(owner: string, spaceId: string, userId: string, projectId: string | null) {
    const role = memberRole(owner, spaceId, userId);
    if (role === 'architect') return true;
    return role === 'moderator' && projectPermission(owner, spaceId, userId, projectId) !== 'none';
}
function inviteScope(userId: string, spaceId: string, projectId: string | null) {
    const owner = spaceOwner(userId, spaceId);
    if (projectId) {
        const p = record(owner, 'folder', projectId);
        if (p?.type !== 'project' || p.spaceId !== spaceId) throw new HttpError(404, 'Проект не найден');
    }
    if (!canInvite(owner, spaceId, userId, projectId)) throw new HttpError(403, 'Приглашать могут Архитектор и Модераторы');
    return owner;
}
const linkState = (l: LinkRow, now = Date.now()) => (l.revoked_at ? 'revoked' : l.expires_at && l.expires_at <= now ? 'expired' : 'active');

ws.on('POST', '/v1/w/invite-links', c => {
    const user = member(c), spaceId = idOf(c.body.spaceId), projectId = c.body.projectId ? idOf(c.body.projectId) : null;
    const ttl = str(c.body.ttl, 10);
    if (!(ttl in INVITE_TTL)) throw new HttpError(400, 'Выберите срок действия ссылки');
    const owner = inviteScope(user.id, spaceId, projectId);
    const now = Date.now(), id = newId(), token = randomBytes(18).toString('base64url');
    const expires = INVITE_TTL[ttl] === null ? null : now + INVITE_TTL[ttl]!;
    run('INSERT INTO w_invite_links (id, token, owner_id, space_id, project_id, creator_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, token, owner, spaceId, projectId, user.id, now, expires);
    touch([owner, user.id]);
    json(c.res, 201, { id, token, expiresAt: expires, createdAt: now });
});

/** Ссылки пространства (или одного проекта) с откликами — для настроек. Видят Архитектор и Модераторы. */
ws.on('GET', '/v1/w/invite-links', c => {
    const user = member(c), spaceId = idOf(c.url.searchParams.get('spaceId')), projectId = c.url.searchParams.get('projectId') || null;
    const owner = inviteScope(user.id, spaceId, projectId);
    const rows = all<LinkRow & { creator_name: string | null; creator_email: string }>(`SELECT l.*, u.name AS creator_name, u.email AS creator_email FROM w_invite_links l JOIN users u ON u.id=l.creator_id
        WHERE l.owner_id=? AND l.space_id=? ${projectId ? 'AND l.project_id=?' : ''} ORDER BY l.created_at DESC LIMIT 200`, ...(projectId ? [owner, spaceId, projectId] : [owner, spaceId]));
    const now = Date.now();
    const links = rows.map(l => ({
        id: l.id, token: l.token, projectId: l.project_id, createdAt: l.created_at, expiresAt: l.expires_at, revokedAt: l.revoked_at, state: linkState(l, now),
        creator: { id: l.creator_id, name: l.creator_name || '', email: l.creator_email },
        uses: all<{ user_id: string; status: string; opened_at: number; decided_at: number | null; name: string | null; email: string }>(
            'SELECT x.user_id, x.status, x.opened_at, x.decided_at, u.name, u.email FROM w_invite_link_uses x JOIN users u ON u.id=x.user_id WHERE x.link_id=? ORDER BY COALESCE(x.decided_at, x.opened_at) DESC', l.id)
            .map(x => ({ id: x.user_id, name: x.name || '', email: x.email, status: x.status, openedAt: x.opened_at, decidedAt: x.decided_at })),
    }));
    json(c.res, 200, { links });
});

ws.on('POST', '/v1/w/invite-links/:id/revoke', c => {
    const user = member(c);
    const l = one<LinkRow>('SELECT * FROM w_invite_links WHERE id=?', idOf(c.params.id));
    if (!l) throw new HttpError(404, 'Ссылка не найдена');
    inviteScope(user.id, l.space_id, l.project_id);
    run('UPDATE w_invite_links SET revoked_at=? WHERE id=? AND revoked_at IS NULL', Date.now(), l.id);
    touch([l.owner_id, user.id]);
    json(c.res, 200, { ok: true });
});

/** Действующая ссылка по токену: не отозвана, не истекла, пространство и проект на месте. */
function liveLink(token: string) {
    const l = /^[A-Za-z0-9_-]{16,64}$/.test(token) ? one<LinkRow>('SELECT * FROM w_invite_links WHERE token=?', token) : undefined;
    if (!l) throw new HttpError(404, 'Приглашение не найдено. Проверьте ссылку или попросите новую.', 'invite_missing');
    const state = linkState(l);
    if (state === 'revoked') throw new HttpError(410, 'Это приглашение отозвали. Попросите новую ссылку.', 'invite_revoked');
    if (state === 'expired') throw new HttpError(410, 'Срок действия приглашения истёк. Попросите новую ссылку.', 'invite_expired');
    const space = record(l.owner_id, 'space', l.space_id);
    const project = l.project_id ? record(l.owner_id, 'folder', l.project_id) : undefined;
    if (!space || (l.project_id && project?.type !== 'project')) throw new HttpError(410, 'Пространство или проект из приглашения удалены.', 'invite_gone');
    return { l, space, project };
}

/** Уже ли человек внутри того, куда зовут. */
function joinedAlready(l: LinkRow, userId: string) {
    if (l.owner_id === userId) return true;
    if (!membership(l.owner_id, l.space_id, userId)) return false;
    if (!l.project_id) return true;
    return projectPermission(l.owner_id, l.space_id, userId, l.project_id) !== 'none';
}

function noteOpened(l: LinkRow, userId: string) {
    if (userId === l.creator_id) return;
    run('INSERT OR IGNORE INTO w_invite_link_uses (link_id, user_id, status, opened_at) VALUES (?, ?, ?, ?)', l.id, userId, 'opened', Date.now());
}

/** Страница приглашения: что за пространство или проект и кто зовёт. Без входа — тоже, чтобы показать регистрацию. */
ws.on('GET', '/v1/w/join/:token', c => {
    limit(`join:ip:${c.ip}`, 120, 10 * 60_000);
    const { l, space, project } = liveLink(c.params.token);
    const inviter = one<{ name: string | null; email: string }>('SELECT name, email FROM users WHERE id=?', l.creator_id)!;
    const session = findSession(bearer(c.req.headers.authorization), 'app');
    let me: Record<string, unknown> | null = null;
    if (session) {
        noteOpened(l, session.subject);
        const use = one<{ status: string }>('SELECT status FROM w_invite_link_uses WHERE link_id=? AND user_id=?', l.id, session.subject);
        me = { joined: joinedAlready(l, session.subject), status: use?.status || null, self: session.subject === l.creator_id };
        touch([l.owner_id, l.creator_id]);
    }
    json(c.res, 200, {
        kind: l.project_id ? 'project' : 'space',
        space: { id: l.space_id, name: String(space.name || 'Пространство'), icon: String(space.icon || ''), iconImage: String(space.iconImage || '') },
        project: project ? { id: l.project_id, name: String(project.name || 'Проект'), icon: String(project.icon || ''), iconImage: String(project.iconImage || ''), code: String(project.code || '') } : null,
        inviter: { name: inviter.name || inviter.email.split('@')[0], avatar: setting(l.creator_id, 'profile.avatar') || '', color: setting(l.creator_id, 'profile.color') || '' },
        expiresAt: l.expires_at,
        me,
    });
});

/** Пришёл по приглашению — значит, допущен в Artifact: заявку в бету одобряем сразу. */
function admitByInvite(userId: string, userEmail: string, linkId: string) {
    if (isAdminEmail(userEmail) || betaRequest(userId)?.status === 'approved') return;
    setBetaStatus(userId, 'approved', 'invite:' + linkId);
}

/** Регистрация по приглашению: аккаунт и допуск. Войти человек дальше по обычному письму с кодом. */
ws.on('POST', '/v1/w/join/:token/register', c => {
    limit(`join-register:ip:${c.ip}`, 10, 10 * 60_000);
    const { l } = liveLink(c.params.token);
    const e = emailOf(c.body.email);
    const name = str(c.body.name, 100);
    const existing = one<{ id: string }>('SELECT id FROM users WHERE lower(email)=?', e);
    if (!existing && !name) throw new HttpError(400, 'Как к вам обращаться?');
    if (!existing && !(c.body.consent === true)) throw new HttpError(400, 'Нужно согласие на обработку персональных данных');
    const user = ensureUser(e, name);
    if (user.blocked) throw new HttpError(403, 'Аккаунт заблокирован', 'blocked');
    admitByInvite(user.id, user.email, l.id);
    noteOpened(l, user.id);
    touch([l.owner_id, l.creator_id]);
    json(c.res, 200, { ok: true, existing: !!existing });
});

/** Ответ на приглашение. Вход нужен, допуск в бету — нет: приглашение его и даёт. */
ws.on('POST', '/v1/w/join/:token', c => {
    const { user } = appUser(c);
    const action = str(c.body.action, 20);
    if (action !== 'accept' && action !== 'decline') throw new HttpError(400, 'Выберите действие');
    const { l } = liveLink(c.params.token);
    if (user.id === l.creator_id) throw new HttpError(400, 'Это ваше приглашение — отправьте ссылку тому, кого зовёте');
    const now = Date.now();
    tx(() => {
        if (action === 'accept') {
            admitByInvite(user.id, user.email, l.id);
            const m = membership(l.owner_id, l.space_id, user.id);
            if (l.owner_id !== user.id) {
                if (!m) run('INSERT INTO w_space_members (owner_id, space_id, user_id, projects) VALUES (?, ?, ?, ?)', l.owner_id, l.space_id, user.id, l.project_id ? JSON.stringify([l.project_id]) : null);
                else if (l.project_id && !joinedAlready(l, user.id)) {
                    const projects = allowedProjects(l.owner_id, l.space_id, user.id) || [];
                    const permissions = JSON.parse(m.permissions || '{}');
                    delete permissions[l.project_id];
                    run('UPDATE w_space_members SET projects=?, permissions=? WHERE owner_id=? AND space_id=? AND user_id=?', JSON.stringify([...new Set([...projects, l.project_id])]), JSON.stringify(permissions), l.owner_id, l.space_id, user.id);
                }
            }
        }
        run(`INSERT INTO w_invite_link_uses (link_id, user_id, status, opened_at, decided_at) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(link_id, user_id) DO UPDATE SET status=excluded.status, decided_at=excluded.decided_at`, l.id, user.id, action === 'accept' ? 'accepted' : 'declined', now, now);
    });
    touch([...spaceUsers(l.owner_id, l.space_id), l.creator_id, user.id]);
    json(c.res, 200, { ok: true, spaceId: l.space_id, projectId: l.project_id });
});

// MARK: - Рабочие элементы для интеграций (items API)

/** Рабочие элементы, видимые пользователю: свои и общих пространств в пределах доступных ему проектов. */
export function visibleItems(userId: string) {
    const out: { owner: string; task: Record<string, any> }[] = records(userId, 'task').map((task) => ({ owner: userId, task }));
    for (const m of shared(userId)) {
        const sc = scopeOf(m.owner_id, m.space_id, userId);
        for (const task of records(m.owner_id, 'task'))
            if (task.spaceId === m.space_id && (!sc.allowed || sc.allowed.includes(String(task.projectId)))) out.push({ owner: m.owner_id, task });
    }
    return out;
}

export const itemKey = (owner: string, t: Record<string, any>) => taskKeyOf(owner, t);
export const itemProject = (owner: string, id: unknown) => projectOf(owner, id);

/** Создание или частичное изменение элемента теми же проверками, что и `/v1/w/records` (роли, переходы, обязательные поля). */
export function writeItem(userId: string, id: string, patch: Record<string, unknown>) {
    const owner = taskOwner(userId, id, patch.spaceId);
    const old = record(owner, 'task', id);
    const { id: _id, sort: _s, updated: _u, key: _k, ...rest } = patch as Record<string, any>;
    const data: Record<string, any> = old ? { ...old, ...rest, fields: rest.fields ? { ...(old.fields || {}), ...rest.fields } : old.fields } : { ...rest };
    delete data.id; delete data.sort; delete data.updated;
    // История, комментарии и файлы ведёт сервер; новые комментарии и файлы допускаются только в виде добавления.
    if (!old) { delete data.history; delete data.comments; } else { data.history = old.history; if (rest.comments === undefined) data.comments = old.comments; if (rest.files === undefined) data.files = old.files; }
    if (!data.spaceId) throw new HttpError(400, 'Нужно пространство (spaceId)');
    tx(() => { prepareTask(owner, userId, id, data); putRecord(owner, 'task', id, data, undefined, userId); });
    return { owner, task: record(owner, 'task', id)! };
}

// MARK: - Корзина задач

/** Удалённая задача хранится целиком (с историей и комментариями) 30 дней и может быть возвращена с прежним ключом. */
db.exec(`CREATE TABLE IF NOT EXISTS w_trash (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, task_id TEXT NOT NULL,
    space_id TEXT NOT NULL DEFAULT '', project_id TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', task_key TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL, deleted_by TEXT NOT NULL, deleted_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS w_trash_owner ON w_trash(owner_id, deleted_at DESC);`);
addColumn('w_trash', 'kind', "TEXT NOT NULL DEFAULT 'task'");
export const TRASH_DAYS = 30;

function trashTask(owner: string, id: string, actor: string) {
    const t = record(owner, 'task', id);
    if (!t) return;
    const { id: _i, sort: _s, updated: _u, ...data } = t;
    const now = Date.now();
    run('DELETE FROM w_trash WHERE expires_at < ?', now);
    run('INSERT INTO w_trash (id, owner_id, task_id, space_id, project_id, title, task_key, data, deleted_by, deleted_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        newId(), owner, id, String(t.spaceId || ''), String(t.projectId || ''), String(t.title || '').slice(0, 300), taskKeyOf(owner, t), JSON.stringify(data), actor, now, now + TRASH_DAYS * 86_400_000);
}

export interface TrashRow { kind: string; id: string; owner_id: string; task_id: string; space_id: string; project_id: string; title: string; task_key: string; deleted_by: string; deleted_at: number; expires_at: number }

/** Корзина, видимая пользователю: своя и общих пространств в пределах доступных проектов. */
export function trashFor(userId: string, kind?: string) {
    run('DELETE FROM w_trash WHERE expires_at < ?', Date.now());
    const cols = 'kind, id, owner_id, task_id, space_id, project_id, title, task_key, deleted_by, deleted_at, expires_at';
    const out = all<TrashRow>(`SELECT ${cols} FROM w_trash WHERE owner_id = ? ORDER BY deleted_at DESC`, userId);
    for (const m of shared(userId)) {
        const sc = scopeOf(m.owner_id, m.space_id, userId);
        out.push(...all<TrashRow>(`SELECT ${cols} FROM w_trash WHERE owner_id = ? AND space_id = ?`, m.owner_id, m.space_id).filter((r) => !sc.allowed || sc.allowed.includes(r.project_id)));
    }
    return out.filter((r) => !kind || r.kind === kind).sort((a, b) => b.deleted_at - a.deleted_at);
}

/** Возвращает задачу из корзины с прежними id, ключом и историей. Нужны права записи в проект; проект должен существовать. */
export function restoreTask(userId: string, trashId: string) {
    const row = trashFor(userId, 'task').find((r) => r.id === trashId);
    if (!row) throw new HttpError(404, 'В корзине такой задачи нет');
    const owner = row.owner_id;
    const full = one<{ data: string }>('SELECT data FROM w_trash WHERE id = ?', trashId)!;
    const data: Record<string, any> = JSON.parse(full.data);
    if (record(owner, 'task', row.task_id)) throw new HttpError(409, 'Задача с таким идентификатором уже есть');
    if (data.projectId && projectOf(owner, data.projectId)?.spaceId !== data.spaceId) throw new HttpError(409, 'Проект задачи удалён — вернуть её некуда');
    assertRecordWritable(owner, 'task', row.task_id, data, userId);
    // Номер, который успели занять (задача была последней), заменяется следующим свободным.
    if (data.projectId && data.number && records(owner, 'task').some((t) => t.projectId === data.projectId && t.number === data.number)) {
        data.number = records(owner, 'task').filter((t) => t.projectId === data.projectId).reduce((n, t) => Math.max(n, Number(t.number) || 0), 0) + 1;
    }
    const by = one<{ name: string; nickname: string; email: string }>('SELECT name, nickname, email FROM users WHERE id=?', userId);
    data.history = [...(Array.isArray(data.history) ? data.history : []), { id: newId(), type: 'restored', at: Date.now(), by: { id: userId, name: by?.name || by?.nickname || by?.email || 'Участник' } }].slice(-500);
    tx(() => {
        run('DELETE FROM w_deleted WHERE user_id = ? AND kind = ? AND id = ?', owner, 'task', row.task_id);
        run('INSERT INTO w_records (user_id, kind, id, data, sort, updated_at) VALUES (?, ?, ?, ?, ?, ?)', owner, 'task', row.task_id, JSON.stringify(data), Date.now(), Date.now());
        run('DELETE FROM w_trash WHERE id = ?', trashId);
    });
    touch(recordAudience(owner, 'task', row.task_id, data));
    return { owner, task: record(owner, 'task', row.task_id)! };
}

/** Окончательное удаление из корзины: удалившему, владельцу пространства и Модераторам. */
export function purgeTrash(userId: string, trashId: string) {
    const row = trashFor(userId).find((r) => r.id === trashId);
    if (!row) throw new HttpError(404, 'В корзине такой задачи нет');
    if (row.deleted_by !== userId && row.owner_id !== userId && !isManager(row.owner_id, row.space_id, userId)) throw new HttpError(403, 'Очистить корзину могут удаливший, Архитектор и Модераторы');
    run('DELETE FROM w_trash WHERE id = ?', trashId);
}

// MARK: - Связь «задача ↔ документация»

/** Страницы, связанные с задачей: явные ссылки (`pageLinks`) и упоминания `#task:КЛЮЧ` в тексте страниц пространства. */
export function pagesOfTask(userId: string, owner: string, t: Record<string, any>) {
    const key = taskKeyOf(owner, t).toUpperCase();
    const space = String(t.spaceId || '');
    const sc = scopeOf(owner, space, userId);
    const out = new Map<string, { id: string; title: string; icon: string; via: 'link' | 'mention' | 'both' }>();
    const add = (p: PageRow, via: 'link' | 'mention') => {
        if (!sc.pageOk(p.folder_id)) return;
        const prev = out.get(p.id);
        out.set(p.id, { id: p.id, title: p.title, icon: p.icon, via: prev && prev.via !== via ? 'both' : via });
    };
    for (const id of Array.isArray(t.pageLinks) ? t.pageLinks : []) { const p = pageRow(owner, String(id)); if (p) add(p, 'link'); }
    if (key) for (const p of all<PageRow>('SELECT * FROM w_pages WHERE user_id = ? AND space_id = ? AND content LIKE ?', owner, space, `%#task:%`))
        if (contentLinks(p.content || '').tasks.includes(key)) add(p, 'mention');
    return [...out.values()];
}

/** Удалённая страница: содержимое, название, значок и обложка хранятся целиком; комментарии страницы остаются в базе и вернутся вместе с ней. */
function trashPage(owner: string, p: PageRow, actor: string) {
    const project = scopeOf(owner, p.space_id, owner).projectOf(p.folder_id);
    const now = Date.now();
    run('DELETE FROM w_trash WHERE expires_at < ?', now);
    const { content, ...meta } = p;
    run("INSERT INTO w_trash (kind, id, owner_id, task_id, space_id, project_id, title, task_key, data, deleted_by, deleted_at, expires_at) VALUES ('page', ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)",
        newId(), owner, p.id, p.space_id, project ?? '', p.title.slice(0, 300), JSON.stringify({ ...meta, content }), actor, now, now + TRASH_DAYS * 86_400_000);
}

/** Возвращает страницу из корзины на прежнее место; если папки уже нет — в корень проекта (или пространства). */
export function restorePage(userId: string, trashId: string) {
    const row = trashFor(userId, 'page').find((r) => r.id === trashId);
    if (!row) throw new HttpError(404, 'В корзине такой страницы нет');
    const owner = row.owner_id;
    const d: Record<string, any> = JSON.parse(one<{ data: string }>('SELECT data FROM w_trash WHERE id = ?', trashId)!.data);
    if (!record(owner, 'space', row.space_id)) throw new HttpError(409, 'Пространство удалено — вернуть страницу некуда');
    if (pageRow(owner, row.task_id)) throw new HttpError(409, 'Страница с таким идентификатором уже есть');
    let folder: string | null = d.folder_id || null;
    if (folder && !record(owner, 'folder', folder)) folder = row.project_id && record(owner, 'folder', row.project_id) ? row.project_id : null;
    const meta = tx(() => {
        const m = savePage(owner, row.task_id, { spaceId: d.space_id, folderId: folder, title: d.title, icon: d.icon, cover: d.cover, content: d.content, sort: d.sort, created: d.created_at }, d.updated_at, userId);
        run('DELETE FROM w_trash WHERE id = ?', trashId);
        return m;
    });
    return meta;
}
