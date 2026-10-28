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

/** Первая синхронизация — последние 50 писем, дальше — всё, что новее последнего UID. */
export async function sync(userId: string, accountId: string) {
    const l = loginOf(userId, accountId);
    const a = l.account;
    let maxUid = Number(a.lastUid) || 0;
    const fresh: { uid: number; fromName: string; fromAddr: string; subject: string; date: number; snippet: string; body: string; seen: boolean }[] = [];
    try {
        const client = await connect(l);
        try {
            const box = await client.mailboxOpen('INBOX', { readOnly: true });
            const count = box.exists;
            if (count > 0) {
                const range = maxUid === 0 ? `${Math.max(1, count - 49)}:${count}` : `${maxUid + 1}:*`;
                for await (const msg of client.fetch(range, { uid: true, flags: true, source: { maxLength: 256 * 1024 } }, { uid: maxUid > 0 })) {
                    if (msg.uid <= maxUid) continue;
                    const parsed = await simpleParser(msg.source ?? Buffer.alloc(0)).catch(() => null);
                    const from = parsed?.from?.value?.[0];
                    const body = parsed ? bodyText(parsed) : '';
                    fresh.push({
                        uid: msg.uid, fromName: text(from?.name), fromAddr: text(from?.address), subject: parsed?.subject || '(без темы)',
                        date: parsed?.date?.getTime() ?? Date.now(), snippet: body.replace(/\s+/g, ' ').slice(0, 180), body,
                        seen: msg.flags?.has('\\Seen') ?? false,
                    });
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
            run(`INSERT OR IGNORE INTO w_mail (user_id, account_id, uid, from_name, from_addr, subject, date, snippet, body, seen)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                userId, accountId, m.uid, m.fromName, m.fromAddr, m.subject, m.date, m.snippet, m.body, m.seen ? 1 : 0);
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
