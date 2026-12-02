import { member } from './api.ts';
import { all, db, one, run, tx } from './db.ts';
import { HttpError, json, str } from './http.ts';
import { assertCommentable, assertPageWritable, logPageActivity, newId, pageAccess, pageRow, setting, taskNotifications, ws } from './workspace.ts';

/**
 * Обсуждение страницы: комментарии в конце документа, ответы на них, эмодзи-реакции и уведомления об ответах.
 * Хранится отдельно от содержимого страницы — правки текста и слияние версий (merge.ts) его не касаются,
 * а по публичной ссылке оно не отдаётся. Видят и пишут все, у кого есть доступ к странице (pageAccess).
 *
 * Ветка — корневой комментарий и ответы под ним (`parent_id` — корень). Ответить можно и на ответ:
 * тогда `reply_to` указывает, кому ответили, и уведомление получает именно его автор.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS w_comments (
    id         TEXT PRIMARY KEY,
    owner_id   TEXT NOT NULL,
    page_id    TEXT NOT NULL,
    parent_id  TEXT,
    reply_to   TEXT,
    author_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    edited_at  INTEGER,
    deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS w_comments_page ON w_comments(owner_id, page_id, created_at);
CREATE TABLE IF NOT EXISTS w_comment_reactions (
    comment_id TEXT NOT NULL REFERENCES w_comments(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (comment_id, user_id, emoji)
);
CREATE TABLE IF NOT EXISTS w_notifications (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    actor_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    owner_id   TEXT NOT NULL,
    page_id    TEXT NOT NULL,
    comment_id TEXT NOT NULL REFERENCES w_comments(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    read_at    INTEGER
);
CREATE INDEX IF NOT EXISTS w_notifications_user ON w_notifications(user_id, created_at DESC);
`);

const MAX_TEXT = 4000;
const MAX_EMOJI_PER_COMMENT = 24;

interface CommentRow { id: string; owner_id: string; page_id: string; parent_id: string | null; reply_to: string | null; author_id: string; text: string; created_at: number; edited_at: number | null; deleted_at: number | null }

const people = new Map<string, { at: number; v: Person }>();
interface Person { id: string; name: string; color: string; photo: string }
/** Имя и аватар участника: почту другим участникам не показываем — только имя или ник. */
function person(id: string): Person {
    const hit = people.get(id);
    if (hit && hit.at > Date.now() - 30_000) return hit.v;
    const u = one<{ name: string | null; nickname: string | null; email: string }>('SELECT name, nickname, email FROM users WHERE id=?', id);
    const photo = setting(id, 'profile.avatar') || '';
    const v = {
        id,
        name: u ? (u.name || u.nickname || u.email.split('@')[0]) : 'Участник',
        color: setting(id, 'profile.color') || '',
        photo: photo.length < 600 && /^(\/v1\/f\/|https:\/\/)/.test(photo) ? photo : '',
    };
    people.set(id, { at: Date.now(), v });
    return v;
}

function textOf(v: unknown) {
    const text = str(v, MAX_TEXT + 1).replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
    if (!text) throw new HttpError(400, 'Напишите комментарий');
    if (text.length > MAX_TEXT) throw new HttpError(400, `Комментарий длиннее ${MAX_TEXT} символов`);
    return text;
}

function emojiOf(v: unknown) {
    const e = str(v, 32).trim();
    if (!e || e.length > 16 || !/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(e) || /[\p{L}\s<>]/u.test(e))
        throw new HttpError(400, 'Выберите эмодзи');
    return e;
}

/** Комментарий и доступ к его странице. */
function commentFor(userId: string, id: string) {
    const c = one<CommentRow>('SELECT * FROM w_comments WHERE id=?', str(id, 100));
    if (!c) throw new HttpError(404, 'Комментарий не найден');
    const { owner } = pageAccess(userId, c.page_id);
    if (owner !== c.owner_id) throw new HttpError(404, 'Комментарий не найден');
    return c;
}

export function discussion(userId: string, pageId: string) {
    const { owner } = pageAccess(userId, pageId);
    const rows = all<CommentRow>('SELECT * FROM w_comments WHERE owner_id=? AND page_id=? ORDER BY created_at, id', owner, pageId);
    const reactions = all<{ comment_id: string; user_id: string; emoji: string }>(
        `SELECT r.comment_id, r.user_id, r.emoji FROM w_comment_reactions r JOIN w_comments c ON c.id=r.comment_id
         WHERE c.owner_id=? AND c.page_id=? ORDER BY r.created_at`, owner, pageId);
    const byComment = new Map<string, Map<string, string[]>>();
    for (const r of reactions) {
        const m = byComment.get(r.comment_id) ?? new Map<string, string[]>();
        m.set(r.emoji, [...(m.get(r.emoji) ?? []), r.user_id]);
        byComment.set(r.comment_id, m);
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    const hasReplies = new Set(rows.filter((r) => r.parent_id && !r.deleted_at).map((r) => r.parent_id));
    const comments = rows
        // Удалённый ответ исчезает; удалённый корень остаётся заглушкой, пока под ним есть живые ответы.
        .filter((r) => !r.deleted_at || (!r.parent_id && hasReplies.has(r.id)))
        .map((r) => {
            const target = r.reply_to ? byId.get(r.reply_to) : undefined;
            return {
                id: r.id,
                parentId: r.parent_id,
                replyTo: r.reply_to,
                replyToName: target && target.id !== r.parent_id ? person(target.author_id).name : '',
                author: r.deleted_at ? null : person(r.author_id),
                text: r.deleted_at ? '' : r.text,
                deleted: !!r.deleted_at,
                created: r.created_at,
                edited: r.edited_at,
                mine: r.author_id === userId,
                reactions: [...(byComment.get(r.id) ?? new Map<string, string[]>()).entries()].map(([emoji, users]) => ({
                    emoji, count: users.length, mine: users.includes(userId), names: users.slice(0, 12).map((u) => person(u).name),
                })),
            };
        });
    return { comments, me: person(userId), canModerate: owner === userId };
}

function notify(userId: string, kind: string, actorId: string, c: { owner_id: string; page_id: string; id: string }) {
    if (userId === actorId) return;
    // Уведомляем только тех, у кого ещё есть доступ к странице.
    try { if (pageAccess(userId, c.page_id).owner !== c.owner_id) return; } catch { return; }
    run('INSERT INTO w_notifications (id, user_id, kind, actor_id, owner_id, page_id, comment_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        newId(), userId, kind, actorId, c.owner_id, c.page_id, c.id, Date.now());
}

export function notifications(userId: string, limit = 50) {
    const rows = all<{ id: string; kind: string; actor_id: string; owner_id: string; page_id: string; comment_id: string; created_at: number; read_at: number | null; text: string; deleted_at: number | null }>(
        `SELECT n.id, n.kind, n.actor_id, n.owner_id, n.page_id, n.comment_id, n.created_at, n.read_at, c.text, c.deleted_at
         FROM w_notifications n JOIN w_comments c ON c.id=n.comment_id
         WHERE n.user_id=? ORDER BY n.created_at DESC LIMIT ?`, userId, limit);
    const out = [];
    for (const n of rows) {
        if (n.deleted_at) continue;
        let ok = false;
        try { ok = pageAccess(userId, n.page_id).owner === n.owner_id; } catch { /* доступ отозван */ }
        if (!ok) continue;
        const page = pageRow(n.owner_id, n.page_id);
        out.push({
            id: n.id, kind: n.kind, actor: person(n.actor_id), pageId: n.page_id, pageTitle: page?.title || 'Без названия',
            commentId: n.comment_id, preview: n.text.replace(/\s+/g, ' ').slice(0, 160), created: n.created_at, read: !!n.read_at,
        });
    }
    // Упоминания, назначения и смена статуса в задачах — в той же ленте «Входящих».
    const tasks = taskNotifications(userId, limit).map((n) => ({ ...n, actor: person(n.actorId) }));
    const merged = [...out, ...tasks].sort((a, b) => b.created - a.created).slice(0, limit);
    return { notifications: merged, unread: merged.filter((n) => !n.read).length };
}

// MARK: - Маршруты

ws.on('GET', '/v1/w/pages/:id/comments', (c) => {
    const user = member(c);
    json(c.res, 200, discussion(user.id, str(c.params.id, 200)));
});

ws.on('POST', '/v1/w/pages/:id/comments', (c) => {
    const user = member(c), pageId = str(c.params.id, 200);
    const { owner } = pageAccess(user.id, pageId);
    assertPageWritable(owner, pageId, user.id);
    assertCommentable(owner, pageId);
    const text = textOf(c.body.text);
    let parent: string | null = null, replyTo: string | null = null, target: CommentRow | undefined;
    if (c.body.replyTo) {
        target = one<CommentRow>('SELECT * FROM w_comments WHERE id=? AND owner_id=? AND page_id=?', str(c.body.replyTo, 100), owner, pageId);
        if (!target || (target.deleted_at && target.parent_id)) throw new HttpError(404, 'Комментарий, на который вы отвечаете, удалён');
        parent = target.parent_id ?? target.id;
        replyTo = target.id;
    }
    const id = newId();
    const row = { id, owner_id: owner, page_id: pageId };
    tx(() => {
        run('INSERT INTO w_comments (id, owner_id, page_id, parent_id, reply_to, author_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            id, owner, pageId, parent, replyTo, user.id, text, Date.now());
        logPageActivity(owner, pageId, 'comment', user.id, id);
        if (target && !target.deleted_at) notify(target.author_id, 'reply', user.id, row);
    });
    json(c.res, 200, { id, ...discussion(user.id, pageId) });
});

ws.on('POST', '/v1/w/comments/:id', (c) => {
    const user = member(c), row = commentFor(user.id, c.params.id);
    assertPageWritable(row.owner_id, row.page_id, user.id);
    if (row.author_id !== user.id || row.deleted_at) throw new HttpError(403, 'Изменить можно только свой комментарий');
    run('UPDATE w_comments SET text=?, edited_at=? WHERE id=?', textOf(c.body.text), Date.now(), row.id);
    json(c.res, 200, discussion(user.id, row.page_id));
});

ws.on('POST', '/v1/w/comments/:id/delete', (c) => {
    const user = member(c), row = commentFor(user.id, c.params.id);
    assertPageWritable(row.owner_id, row.page_id, user.id);
    // Удалить может автор и владелец страницы.
    if (row.author_id !== user.id && row.owner_id !== user.id) throw new HttpError(403, 'Удалить можно только свой комментарий');
    tx(() => {
        run('UPDATE w_comments SET deleted_at=?, text=\'\' WHERE id=?', Date.now(), row.id);
        run('DELETE FROM w_comment_reactions WHERE comment_id=?', row.id);
        run('DELETE FROM w_notifications WHERE comment_id=?', row.id);
    });
    json(c.res, 200, discussion(user.id, row.page_id));
});

ws.on('POST', '/v1/w/comments/:id/react', (c) => {
    const user = member(c), row = commentFor(user.id, c.params.id);
    assertPageWritable(row.owner_id, row.page_id, user.id);
    if (row.deleted_at) throw new HttpError(404, 'Комментарий удалён');
    const emoji = emojiOf(c.body.emoji);
    const had = one('SELECT 1 FROM w_comment_reactions WHERE comment_id=? AND user_id=? AND emoji=?', row.id, user.id, emoji);
    if (had) run('DELETE FROM w_comment_reactions WHERE comment_id=? AND user_id=? AND emoji=?', row.id, user.id, emoji);
    else {
        const kinds = one<{ n: number }>('SELECT COUNT(DISTINCT emoji) AS n FROM w_comment_reactions WHERE comment_id=?', row.id)!.n;
        const exists = one('SELECT 1 FROM w_comment_reactions WHERE comment_id=? AND emoji=?', row.id, emoji);
        if (!exists && kinds >= MAX_EMOJI_PER_COMMENT) throw new HttpError(400, 'Слишком много разных реакций');
        run('INSERT INTO w_comment_reactions (comment_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)', row.id, user.id, emoji, Date.now());
    }
    json(c.res, 200, discussion(user.id, row.page_id));
});

ws.on('GET', '/v1/w/notifications', (c) => {
    const user = member(c);
    json(c.res, 200, notifications(user.id));
});

ws.on('POST', '/v1/w/notifications/read', (c) => {
    const user = member(c);
    const ids = Array.isArray(c.body.ids) ? c.body.ids.slice(0, 200).map((v) => str(v, 100)).filter(Boolean) : null;
    if (ids) for (const id of ids) for (const table of ['w_notifications', 'w_task_notifications']) run(`UPDATE ${table} SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL`, Date.now(), id, user.id);
    else for (const table of ['w_notifications', 'w_task_notifications']) run(`UPDATE ${table} SET read_at=? WHERE user_id=? AND read_at IS NULL`, Date.now(), user.id);
    json(c.res, 200, notifications(user.id));
});
