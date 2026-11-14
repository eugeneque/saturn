import { join } from 'node:path';
import { fork } from 'node:child_process';
import { member } from './api.ts';
import { config } from './config.ts';
import { HttpError, json, limit, str } from './http.ts';
import { ws } from './workspace.ts';

export function runQuery(userId: string, raw: string): Promise<unknown> {
    const sql = raw.trim().replace(/;+\s*$/, '');
    if (!sql) throw new HttpError(400, 'Пустой запрос');
    if (!/^(select|with)\b/i.test(sql)) throw new HttpError(400, 'Доступны только запросы SELECT');
    const tokens = sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
    if (tokens.includes(';')) throw new HttpError(400, 'Один запрос за раз');
    return new Promise((resolve, reject) => {
        const worker = fork(new URL('./query-worker.ts', import.meta.url), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
        worker.send({ file: join(config.dataDir, 'saturn.sqlite'), userId, sql });
        const timer = setTimeout(() => {
            worker.kill('SIGKILL');
            reject(new HttpError(400, 'SQL: превышено время выполнения (5 секунд)'));
        }, 5_000);
        worker.once('message', (message: { result?: unknown; error?: string }) => {
            const { result, error } = message;
            clearTimeout(timer);
            if (error) reject(new HttpError(400, error));
            else resolve(result);
        });
        worker.once('error', () => {
            clearTimeout(timer);
            reject(new HttpError(400, 'SQL: не удалось выполнить запрос'));
        });
        worker.once('exit', code => {
            clearTimeout(timer);
            if (code !== 0) reject(new HttpError(400, 'SQL: выполнение прервано'));
        });
    });
}

ws.on('POST', '/v1/w/query', async (c) => {
    const user = member(c);
    limit('query:' + user.id, 120, 60_000);
    return json(c.res, 200, await runQuery(user.id, str(c.body.sql, 20_000)));
});
