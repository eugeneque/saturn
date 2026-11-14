import { DatabaseSync } from 'node:sqlite';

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
CREATE TEMP VIEW users AS SELECT id, name, nickname, email FROM ${a}.users WHERE id = '${uid}';
`;
const SHADOW = ['audit', 'beta_requests', 'entitlements', 'login_codes', 'login_links', 'sessions',
    'w_comment_reactions', 'w_comments', 'w_deleted', 'w_files', 'w_mail', 'w_mcp_tokens', 'w_notifications',
    'w_page_grants', 'w_page_recovery', 'w_page_saves', 'w_page_shares', 'w_pages', 'w_project_activity',
    'w_public_pages', 'w_records', 'w_secrets', 'w_space_email_invites', 'w_space_invites', 'w_space_members',
    'w_task_notifications'];


process.once('message', ({ file, userId, sql }: { file: string; userId: string; sql: string }) => {
    const uid = String(userId).replace(/'/g, "''");
    const conn = new DatabaseSync(':memory:');
    const started = Date.now();
    try {
        conn.exec(`ATTACH DATABASE '${String(file).replace(/'/g, "''")}' AS source`);
        conn.exec(views('source', uid));
        conn.exec(SHADOW.map(t => `CREATE TEMP VIEW ${t} AS SELECT * FROM source.${t} WHERE 0`).join(';'));
        const names = conn.prepare("SELECT name FROM sqlite_temp_master WHERE type = 'view'").all().map(r => String(r.name));
        // Исходная база отключается до выполнения пользовательского запроса.
        for (const name of names) conn.exec(`CREATE TABLE main."${name}" AS SELECT * FROM temp."${name}"`);
        for (const name of names) conn.exec(`DROP VIEW temp."${name}"`);
        conn.exec('DETACH DATABASE source; PRAGMA query_only = ON');
        const stmt = conn.prepare(`SELECT * FROM (
    ${sql}
    ) LIMIT 201`);
        const rows = stmt.all();
        process.send!({ result: {
            columns: stmt.columns().map(c => c.name),
            rows: JSON.parse(JSON.stringify(rows.slice(0, 200), (_k, v) => typeof v === 'bigint' ? Number(v) : v)),
            truncated: rows.length > 200,
            ms: Date.now() - started,
        } });
    } catch (error) {
        process.send!({ error: 'SQL: ' + String((error as Error).message).slice(0, 400) });
    } finally {
        conn.close();
        process.disconnect();
    }
});
