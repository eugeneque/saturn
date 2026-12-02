import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ImapFlow } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import { member } from './api.ts';
import { config } from './config.ts';
import { all, db, one, run, tx } from './db.ts';
import { HttpError, json, str } from './http.ts';
import { assertPublic } from './net.ts';
import { putRecord, record, records, secret, ws } from './workspace.ts';

/**
 * Почта веб-версии: ящики по IMAP, только чтение — как Mail/MailCenter.swift в macOS.
 * Список писем живёт в базе, письмо целиком (.eml) — в DATA_DIR/mail/<пользователь>/ после первого открытия.
 * Папки — локальные, на сервере почты всё остаётся во «Входящих».
 */
db.exec(`
CREATE TABLE IF NOT EXISTS w_mail (
    id         INTEGER PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL,
    uid        INTEGER NOT NULL,
    from_name  TEXT NOT NULL DEFAULT '',
    from_addr  TEXT NOT NULL DEFAULT '',
    subject    TEXT NOT NULL DEFAULT '',
    date       INTEGER NOT NULL DEFAULT 0,
    snippet    TEXT NOT NULL DEFAULT '',
    body       TEXT NOT NULL DEFAULT '',
    seen       INTEGER NOT NULL DEFAULT 0,
    folder_id  TEXT,
    UNIQUE (user_id, account_id, uid)
);
CREATE INDEX IF NOT EXISTS w_mail_date ON w_mail(user_id, date DESC);
`);

const rawDir = (userId: string) => join(config.dataDir, 'mail', userId);

interface Login { host: string; port: number; username: string; password: string }

async function connect(l: Login) {
    if (!l.host) throw new HttpError(400, 'Укажите сервер IMAP');
    await assertPublic(new URL(`https://${l.host}`));
    const client = new ImapFlow({
        host: l.host, port: l.port || 993, secure: true, auth: { user: l.username, pass: l.password },
        logger: false, connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 60_000,
    });
    client.on('error', () => {});
    try {
        await client.connect();
    } catch (e: any) {
        const text = e?.authenticationFailed || e?.responseText?.match?.(/auth|login|password/i)
            ? 'Сервер не принял логин или пароль' : `Не удалось подключиться: ${e?.responseText ?? e?.code ?? e?.message ?? e}`;
        throw new HttpError(400, text);
    }
    return client;
}

function loginOf(userId: string, accountId: string): Login & { account: any } {
    const account = record(userId, 'mailAccount', accountId);
    if (!account) throw new HttpError(404, 'Ящик не найден');
    return { account, host: account.imapHost, port: account.imapPort, username: account.username, password: secret(userId, `mailAccount/${accountId}`) };
}

const text = (s: unknown) => (typeof s === 'string' ? s : '');

/** Текст письма без HTML: для превью в списке и поиска. */
function bodyText(m: ParsedMail) {
    const t = m.text || (typeof m.html === 'string' ? m.html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ') : '');
    return t.replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 20_000);
}

interface Fetched { uid: number; fromName: string; fromAddr: string; subject: string; date: number; snippet: string; body: string; seen: boolean }

async function parseFetched(msg: { uid: number; flags?: Set<string>; source?: Buffer }): Promise<Fetched> {
    const parsed = await simpleParser(msg.source ?? Buffer.alloc(0)).catch(() => null);
    const from = parsed?.from?.value?.[0];
    const body = parsed ? bodyText(parsed) : '';
    return {
        uid: msg.uid, fromName: text(from?.name), fromAddr: text(from?.address), subject: parsed?.subject || '(без темы)',
        date: parsed?.date?.getTime() ?? Date.now(), snippet: body.replace(/\s+/g, ' ').slice(0, 180), body,
        seen: msg.flags?.has('\\Seen') ?? false,
    };
}

function insertFetched(userId: string, accountId: string, m: Fetched) {
    run(`INSERT OR IGNORE INTO w_mail (user_id, account_id, uid, from_name, from_addr, subject, date, snippet, body, seen)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        userId, accountId, m.uid, m.fromName, m.fromAddr, m.subject, m.date, m.snippet, m.body, m.seen ? 1 : 0);
}

/** Первая синхронизация — последние 50 писем, дальше — всё, что новее последнего UID. */
export async function sync(userId: string, accountId: string) {
    const l = loginOf(userId, accountId);
    const a = l.account;
    let maxUid = Number(a.lastUid) || 0;
    const fresh: Fetched[] = [];
    try {
        const client = await connect(l);
        try {
            const box = await client.mailboxOpen('INBOX', { readOnly: true });
            const count = box.exists;
            if (count > 0) {
                const range = maxUid === 0 ? `${Math.max(1, count - 49)}:${count}` : `${maxUid + 1}:*`;
                for await (const msg of client.fetch(range, { uid: true, flags: true, source: { maxLength: 256 * 1024 } }, { uid: maxUid > 0 })) {
                    if (msg.uid <= maxUid) continue;
                    fresh.push(await parseFetched(msg));
                }
            }
        } finally {
            await client.logout().catch(() => {});
        }
    } catch (e: any) {
        putRecord(userId, 'mailAccount', accountId, { ...a, error: e?.message ?? String(e) });
        throw e;
    }
    tx(() => {
        for (const m of fresh) {
            maxUid = Math.max(maxUid, m.uid);
            insertFetched(userId, accountId, m);
        }
        putRecord(userId, 'mailAccount', accountId, { ...a, lastSync: Date.now(), lastUid: maxUid, error: '' });
    });
    return fresh.length;
}

interface MailRow { id: number; account_id: string; uid: number; from_name: string; from_addr: string; subject: string; date: number; snippet: string; seen: number; folder_id: string | null }
const message = (r: MailRow) => ({
    id: r.id, accountId: r.account_id, uid: r.uid, fromName: r.from_name, fromAddr: r.from_addr, subject: r.subject,
    date: r.date, snippet: r.snippet, seen: !!r.seen, folderId: r.folder_id,
});

ws.on('POST', '/v1/w/mail/test', async (c) => {
    const user = member(c);
    const accountId = str(c.body.account, 100);
    const password = typeof c.body.password === 'string' && c.body.password ? c.body.password : accountId ? secret(user.id, `mailAccount/${accountId}`) : '';
    const client = await connect({ host: str(c.body.host, 200), port: Number(c.body.port) || 993, username: str(c.body.username, 200), password });
    try {
        const box = await client.mailboxOpen('INBOX', { readOnly: true });
        json(c.res, 200, { ok: true, count: box.exists });
    } finally {
        await client.logout().catch(() => {});
    }
});

ws.on('POST', '/v1/w/mail/sync', async (c) => {
    const user = member(c);
    const one = str(c.body.account, 100);
    const ids = one ? [one] : records(user.id, 'mailAccount').map((a) => a.id);
    const results = await Promise.allSettled(ids.map((id) => sync(user.id, id)));
    json(c.res, 200, { fetched: results.reduce((n, r) => n + (r.status === 'fulfilled' ? r.value : 0), 0), errors: results.filter((r) => r.status === 'rejected').length });
});

/** Во «Входящих» — последние 500, а разложенное по папкам — всё. */
ws.on('GET', '/v1/w/mail/messages', (c) => {
    const user = member(c);
    const cols = 'id, account_id, uid, from_name, from_addr, subject, date, snippet, seen, folder_id';
    const rows = all<MailRow>(`SELECT ${cols} FROM w_mail WHERE user_id = ? AND folder_id IS NOT NULL
        UNION ALL SELECT * FROM (SELECT ${cols} FROM w_mail WHERE user_id = ? AND folder_id IS NULL ORDER BY date DESC LIMIT 500)
        ORDER BY date DESC`, user.id, user.id);
    json(c.res, 200, { messages: rows.map(message) });
});

async function rawMessage(userId: string, id: number) {
    const row = one<MailRow & { body: string }>('SELECT * FROM w_mail WHERE user_id = ? AND id = ?', userId, id);
    if (!row) throw new HttpError(404, 'Письмо не найдено');
    const file = join(rawDir(userId), `${id}.eml`);
    if (existsSync(file)) return { row, raw: readFileSync(file) };
    const l = loginOf(userId, row.account_id);
    const client = await connect(l);
    try {
        await client.mailboxOpen('INBOX', { readOnly: true });
        const msg = await client.fetchOne(String(row.uid), { source: true }, { uid: true });
        if (!msg || !msg.source) return { row, raw: null };
        mkdirSync(rawDir(userId), { recursive: true });
        writeFileSync(file, msg.source);
        return { row, raw: msg.source };
    } finally {
        await client.logout().catch(() => {});
    }
}

/** Письмо целиком: HTML (браузер покажет его в песочнице без скриптов), текст и список вложений. */
ws.on('GET', '/v1/w/mail/messages/:id', async (c) => {
    const user = member(c);
    const { row, raw } = await rawMessage(user.id, Number(c.params.id));
    run('UPDATE w_mail SET seen = 1 WHERE user_id = ? AND id = ?', user.id, row.id);
    if (!raw) return json(c.res, 200, { gone: true, text: row.body, attachments: [] });
    const m = await simpleParser(raw);
    const to = (v: any) => (Array.isArray(v) ? v : v ? [v] : []).flatMap((a: any) => a.value ?? []).map((x: any) => ({ name: x.name ?? '', email: x.address ?? '' }));
    json(c.res, 200, {
        html: typeof m.html === 'string' ? m.html : '',
        text: m.text ?? row.body,
        to: to(m.to), cc: to(m.cc),
        attachments: m.attachments.filter((a) => a.contentDisposition !== 'inline' || !a.contentId)
            .map((a, i) => ({ index: i, name: a.filename ?? `вложение-${i + 1}`, type: a.contentType, size: a.size })),
        inline: Object.fromEntries(m.attachments.filter((a) => a.contentId).map((a) => [a.contentId!.replace(/[<>]/g, ''), `data:${a.contentType};base64,${a.content.toString('base64')}`])),
    });
});

ws.on('GET', '/v1/w/mail/messages/:id/attachments/:n', async (c) => {
    const user = member(c);
    const { raw } = await rawMessage(user.id, Number(c.params.id));
    if (!raw) throw new HttpError(404, 'Письма больше нет на сервере');
    const m = await simpleParser(raw);
    const list = m.attachments.filter((a) => a.contentDisposition !== 'inline' || !a.contentId);
    const a = list[Number(c.params.n)];
    if (!a) throw new HttpError(404, 'Вложение не найдено');
    c.res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.filename ?? 'file')}`,
        'content-length': a.content.length,
        'x-content-type-options': 'nosniff',
    });
    c.res.end(a.content);
});

ws.on('POST', '/v1/w/mail/seen', (c) => {
    const user = member(c);
    run('UPDATE w_mail SET seen = ? WHERE user_id = ? AND id = ?', c.body.seen === false ? 0 : 1, user.id, Number(c.body.id));
    json(c.res, 200, { ok: true });
});

/** Перекладывает письма в локальную папку (null — обратно во «Входящие»). */
ws.on('POST', '/v1/w/mail/move', (c) => {
    const user = member(c);
    const folder = str(c.body.folder, 100) || null;
    const ids = Array.isArray(c.body.ids) ? (c.body.ids as unknown[]).map(Number).filter(Number.isInteger) : [];
    tx(() => { for (const id of ids) run('UPDATE w_mail SET folder_id = ? WHERE user_id = ? AND id = ?', folder, user.id, id); });
    json(c.res, 200, { ok: true });
});

/** Другой сервер или логин — другой ящик: письма прежнего забываем и забираем последние заново. */
ws.on('POST', '/v1/w/mail/reset', (c) => {
    const user = member(c);
    const id = str(c.body.account, 100);
    for (const r of all<{ id: number }>('SELECT id FROM w_mail WHERE user_id = ? AND account_id = ?', user.id, id)) {
        try { unlinkSync(join(rawDir(user.id), `${r.id}.eml`)); } catch { /* не было */ }
    }
    run('DELETE FROM w_mail WHERE user_id = ? AND account_id = ?', user.id, id);
    const a = record(user.id, 'mailAccount', id);
    if (a) putRecord(user.id, 'mailAccount', id, { ...a, lastUid: 0, error: '' });
    json(c.res, 200, { ok: true });
});

// MARK: - Поиск для агента Миры

/**
 * Поиск по всей почте: локальная база (последние письма с полным текстом) и поиск на почтовом сервере (IMAP SEARCH) —
 * так находятся и старые письма, которых ещё нет в Artifact. Найденные на сервере письма сохраняются в базу,
 * чтобы их можно было открыть. Если по всем условиям ничего нет, условия по очереди ослабляются.
 */
interface Criteria { from: string; text: string; since: number; before: number }
type MailHit = MailRow & { body: string };

const words = (s: string) => s.toLowerCase().split(/[\s,;]+/).map((w) => w.replace(/^[«"'(]+|[»"').!?]+$/g, '')).filter((w) => w.length >= 2);
/** Основа слова для поиска без морфологии: «театра», «театре» → «театр». */
const stem = (w: string) => (w.length > 5 ? w.slice(0, -2) : w.length > 4 ? w.slice(0, -1) : w);

function localMatches(userId: string, c: Criteria, account: string): MailHit[] {
    const from = words(c.from).map(stem), text = words(c.text).map(stem);
    const rows = all<MailHit>(`SELECT * FROM w_mail WHERE user_id = ? ${account ? 'AND account_id = ?' : ''} ${c.since ? 'AND date >= ?' : ''} ${c.before ? 'AND date < ?' : ''}
        ORDER BY date DESC LIMIT 20000`, ...[userId, account, c.since, c.before].filter((x) => x !== '' && x !== 0) as (string | number)[]);
    return rows.filter((r) => {
        const who = `${r.from_name} ${r.from_addr}`.toLowerCase();
        if (from.length && !from.every((w) => who.includes(w))) return false;
        if (!text.length) return true;
        const all = `${r.subject} ${r.body}`.toLowerCase();
        return text.every((w) => all.includes(w));
    });
}

async function serverMatches(userId: string, accountId: string, c: Criteria, limit: number): Promise<number> {
    const l = loginOf(userId, accountId);
    const client = await connect(l);
    try {
        await client.mailboxOpen('INBOX', { readOnly: true });
        const q: Record<string, unknown> = {};
        // На сервере ищем по самому длинному слову: поиск IMAP — подстрока без морфологии.
        const from = words(c.from).sort((a, b) => b.length - a.length)[0];
        const text = words(c.text).sort((a, b) => b.length - a.length)[0];
        if (from) q.from = stem(from);
        if (text) q.text = stem(text);
        if (c.since) q.since = new Date(c.since);
        if (c.before) q.before = new Date(c.before);
        if (!Object.keys(q).length) return 0;
        const uids = ((await client.search(q, { uid: true })) || []).sort((a, b) => b - a).slice(0, limit);
        const known = new Set(all<{ uid: number }>('SELECT uid FROM w_mail WHERE user_id = ? AND account_id = ?', userId, accountId).map((r) => r.uid));
        const missing = uids.filter((u) => !known.has(u));
        if (missing.length) {
            const fetched: Fetched[] = [];
            for await (const msg of client.fetch(missing.join(','), { uid: true, flags: true, source: { maxLength: 256 * 1024 } }, { uid: true })) fetched.push(await parseFetched(msg));
            tx(() => { for (const m of fetched) insertFetched(userId, accountId, m); });
        }
        return uids.length;
    } finally {
        await client.logout().catch(() => {});
    }
}

export async function searchMail(userId: string, input: Partial<Criteria> & { account?: string; limit?: number }) {
    const c: Criteria = { from: input.from ?? '', text: input.text ?? '', since: input.since ?? 0, before: input.before ?? 0 };
    const limit = Math.max(1, Math.min(input.limit ?? 8, 20));
    const accounts = (input.account ? [input.account] : records(userId, 'mailAccount').map((a) => a.id)).filter(Boolean);
    const date = c.since || c.before;
    // Сначала все условия, потом без текста, без отправителя, без даты — что-то из сказанного пользователем могло быть неточным.
    const variants: [Criteria, string][] = [
        [c, ''],
        [{ ...c, text: '' }, 'без слов из текста'],
        [{ ...c, from: '' }, 'без отправителя'],
        [{ ...c, since: 0, before: 0 }, 'без даты'],
    ];
    const key = (x: Criteria) => JSON.stringify(x);
    const attempts = variants.filter(([x], i) => i === 0 || (key(x) !== key(c) && !!(x.from || x.text || x.since || x.before)
        && variants.findIndex(([y]) => key(y) === key(x)) === i));
    if (!date && !c.from && !c.text) return { messages: [], relaxed: '', errors: [] as string[] };
    const errors: string[] = [];
    for (const [criteria, relaxed] of attempts) {
        await Promise.all(accounts.map((id) => serverMatches(userId, id, criteria, limit).catch((e) => {
            const email = record(userId, 'mailAccount', id)?.email ?? id;
            if (!errors.some((x) => x.startsWith(email))) errors.push(`${email}: ${e?.message ?? e}`);
            return 0;
        })));
        const found = accounts.flatMap((id) => localMatches(userId, criteria, id)).sort((a, b) => b.date - a.date).slice(0, limit);
        if (found.length) return { messages: found.map((r) => ({ ...message(r), excerpt: r.body.slice(0, 1500) })), relaxed, errors };
    }
    return { messages: [], relaxed: '', errors };
}

const day = (v: unknown, end = false) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(v, 10));
    if (!m) return 0;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]) - 3 * 3600_000; // сутки по Москве: так их понимает пользователь
    return end ? t + 86_400_000 : t;
};

ws.on('POST', '/v1/w/mail/search', async (c) => {
    const user = member(c);
    json(c.res, 200, await searchMail(user.id, {
        from: str(c.body.from, 200), text: str(c.body.text, 200), since: day(c.body.dateFrom), before: day(c.body.dateTo, true),
        account: str(c.body.account, 100), limit: Number(c.body.limit) || 8,
    }));
});
