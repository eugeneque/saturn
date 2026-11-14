import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { member } from './api.ts';
import { config } from './config.ts';
import { HttpError, json, limit, str } from './http.ts';
import { ws } from './workspace.ts';

/**
 * SQL-запросы к данным своего рабочего пространства (виджет «Своя метрика», продвинутый режим).
 * Запрос выполняется на отдельном соединении в памяти: реальная база подключается под случайным
 * псевдонимом, в temp-схеме создаются представления с фильтром по пользователю. Доступны только
 * они — имён настоящих таблиц и чужих данных у запроса нет. Соединение неизменяемое, один запрос,
 * лимит строк и прерывание по таймауту.
 */

const FILE = join(config.dataDir, 'saturn.sqlite').replace(/'/g, "''");
const MAX_ROWS = 200;

const views = (a: string, uid: string) => `
CREATE TEMP VIEW tasks AS
  SELECT id,
    json_extract(data,'$.number')  AS number,
    json_extract(data,'$.type')    AS type,
    json_extract(data,'$.title')   AS title,
    json_extract(data,'$.status')  AS status,
    COALESCE(json_extract(data,'$.done'), 0) AS done,
    json_extract(data,'$.priority') AS priority,
    json_extract(data,'$.due')      AS due,
    json_extract(data,'$.start')    AS start,
    json_extract(data,'$.assignee') AS assignee,
    json_extract(data,'$.creator')  AS creator,
    json_extract(data,'$.projectId') AS project_id,
    json_extract(data,'$.parentId')  AS parent_id,
    json_extract(data,'$.spaceId')   AS space_id,
    json_extract(data,'$.pageId')    AS page_id,
    json_extract(data,'$.tags')      AS tags,
    json_extract(data,'$.created')   AS created,
    sort, updated_at AS updated, data
  FROM ${a}.w_records WHERE user_id = '${uid}' AND kind = 'task';
CREATE TEMP VIEW pages AS
  SELECT id, space_id, folder_id, title, icon, length(plain) AS chars, sort,
    created_at AS created, updated_at AS updated, changed_at AS changed
  FROM ${a}.w_pages WHERE user_id = '${uid}';
CREATE TEMP VIEW spaces AS
  SELECT id, json_extract(data,'$.name') AS name, json_extract(data,'$.icon') AS icon,
    json_extract(data,'$.type') AS type, sort, updated_at AS updated, data
  FROM ${a}.w_records WHERE user_id = '${uid}' AND kind = 'space';
CREATE TEMP VIEW folders AS
  SELECT id, json_extract(data,'$.spaceId') AS space_id, json_extract(data,'$.parentId') AS parent_id,
    json_extract(data,'$.name') AS name, json_extract(data,'$.type') AS type,
    json_extract(data,'$.code') AS code, sort, updated_at AS updated, data
  FROM ${a}.w_records WHERE user_id = '${uid}' AND kind = 'folder';
CREATE TEMP VIEW projects AS SELECT * FROM folders WHERE type = 'project';
CREATE TEMP VIEW members AS
  SELECT id, name, nickname, email, last_seen_at AS last_seen, created_at AS joined FROM ${a}.users WHERE id = '${uid}'
  UNION
  SELECT u.id, u.name, u.nickname, u.email, u.last_seen_at, u.created_at
    FROM ${a}.w_space_members sm JOIN ${a}.users u ON u.id = sm.user_id WHERE sm.owner_id = '${uid}'
  UNION
  SELECT u.id, u.name, u.nickname, u.email, u.last_seen_at, u.created_at
    FROM ${a}.w_space_members sm JOIN ${a}.users u ON u.id = sm.owner_id WHERE sm.user_id = '${uid}';
CREATE TEMP VIEW events AS
  SELECT id, json_extract(data,'$.title') AS title, json_extract(data,'$.start') AS start,
    json_extract(data,'$.end') AS end, COALESCE(json_extract(data,'$.allDay'), 0) AS all_day,
    json_extract(data,'$.notes') AS notes, json_extract(data,'$.pageId') AS page_id,
    json_extract(data,'$.created') AS created, sort, updated_at AS updated, data
  FROM ${a}.w_records WHERE user_id = '${uid}' AND kind = 'event';
CREATE TEMP VIEW meetings AS
  SELECT id, json_extract(data,'$.pageId') AS page_id, json_extract(data,'$.spaceId') AS space_id,
    sort, updated_at AS updated, data
  FROM ${a}.w_records WHERE user_id = '${uid}' AND kind = 'meeting';
CREATE TEMP VIEW widgets AS
  SELECT id, json_extract(data,'$.kind') AS kind, json_extract(data,'$.span') AS span,
    sort, updated_at AS updated, data
  FROM ${a}.w_records WHERE user_id = '${uid}' AND kind = 'widget';
CREATE TEMP VIEW settings AS
  SELECT id, json_extract(data,'$.value') AS value, updated_at AS updated
  FROM ${a}.w_records WHERE user_id = '${uid}' AND kind = 'setting';
CREATE TEMP VIEW page_edits AS
  SELECT page_id, user_id, at FROM ${a}.w_page_edits WHERE owner_id = '${uid}';
-- Теневые представления: SQLite разрешает неуточнённые имена и по приаттаченным базам, поэтому каждую
-- настоящую таблицу перекрываем temp-представлением с тем же именем (temp-схема приоритетнее) — пустым
-- или со своей строкой. До реальных данных такой запрос не доберётся никак.
CREATE TEMP VIEW users AS SELECT * FROM ${a}.users WHERE id = '${uid}';
`;
const SHADOW = ['audit', 'beta_requests', 'entitlements', 'login_codes', 'login_links', 'sessions',
    'w_comment_reactions', 'w_comments', 'w_deleted', 'w_files', 'w_mail', 'w_mcp_tokens', 'w_notifications',
    'w_page_grants', 'w_page_recovery', 'w_page_saves', 'w_page_shares', 'w_pages', 'w_project_activity',
    'w_public_pages', 'w_records', 'w_secrets', 'w_space_email_invites', 'w_space_invites', 'w_space_members',
    'w_task_notifications'];

export function runQuery(userId: string, raw: string) {
    const uid = String(userId).replace(/[^A-Za-z0-9_-]/g, '');
    if (!uid) throw new HttpError(400, 'Неизвестный пользователь');
    let sql = raw.trim().replace(/;+\s*$/, '');
    if (!sql) throw new HttpError(400, 'Пустой запрос');
    if (!/^(select|with)\b/i.test(sql)) throw new HttpError(400, 'Доступны только запросы SELECT');
    if (/;/.test(sql)) throw new HttpError(400, 'Один запрос за раз');
    if (/\b(attach|detach|pragma|vacuum)\b/i.test(sql)) throw new HttpError(400, 'Эта команда здесь недоступна');
    sql = /\blimit\s+\d+/i.test(sql)
        ? sql.replace(/\blimit\s+(\d+)/i, (_m, n) => `LIMIT ${Math.min(Number(n) || MAX_ROWS, MAX_ROWS)}`)
        : `${sql}\nLIMIT ${MAX_ROWS}`;

    const a = 'm' + randomBytes(8).toString('hex');
    const conn = new DatabaseSync(':memory:');
    const t0 = Date.now();
    try {
        conn.exec(`ATTACH DATABASE '${FILE}' AS ${a}`);
        conn.exec(views(a, uid));
        conn.exec(SHADOW.map((t) => `CREATE TEMP VIEW ${t} AS SELECT * FROM ${a}.${t} WHERE 0`).join(';\n') + ';');
        const kill = setTimeout(() => { try { (conn as unknown as { interrupt?: () => void }).interrupt?.(); } catch { /* соединение уже закрыто */ } }, 5_000);
        try {
            const stmt = conn.prepare(sql);
            const cols = typeof (stmt as unknown as { columns?: () => { name: string }[] }).columns === 'function'
                ? (stmt as unknown as { columns: () => { name: string }[] }).columns().map((c) => c.name) : [];
            const rows = stmt.all() as Record<string, unknown>[];
            clearTimeout(kill);
            return {
                columns: rows.length ? Object.keys(rows[0]) : cols,
                rows: JSON.parse(JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? Number(v) : v))),
                truncated: rows.length >= MAX_ROWS,
                ms: Date.now() - t0,
            };
        } catch (e) {
            clearTimeout(kill);
            throw new HttpError(400, 'SQL: ' + String((e as Error).message || e).slice(0, 400));
        }
    } finally {
        try { conn.close(); } catch { /* уже закрыто */ }
    }
}

ws.on('POST', '/v1/w/query', (c) => {
    const user = member(c);
    limit('query:' + user.id, 120, 60_000);
    return json(c.res, 200, runQuery(user.id, str(c.body.sql, 20_000)));
});
