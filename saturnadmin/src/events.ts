import { AsyncLocalStorage } from 'node:async_hooks';
import type { ServerResponse } from 'node:http';

/**
 * Живые уведомления для веб-версии (Server-Sent Events): вместо опроса базы раз в несколько секунд клиент держит
 * один поток `/v1/w/events` и перечитывает только то, что действительно изменилось. Событие не несёт содержимого —
 * только что изменилось (страница с её метаданными или «что-то в рабочем пространстве»).
 */
interface Stream { res: ServerResponse; user: string; session: string }
const streams = new Set<Stream>();

/** Вкладка, от которой пришёл текущий запрос: свои же правки ей обратно не шлём. */
export const origin = new AsyncLocalStorage<string>();

export function openStream(res: ServerResponse, user: string, session: string) {
    res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store, no-transform',
        'x-accel-buffering': 'no',
        connection: 'keep-alive',
    });
    res.socket?.setNoDelay(true);
    res.socket?.setKeepAlive(true);
    const stream = { res, user, session };
    streams.add(stream);
    // retry — через сколько браузеру переподключаться; первое событие — что поток открыт.
    res.write('retry: 3000\nevent: ready\ndata: {}\n\n');
    const close = () => { streams.delete(stream); clearInterval(ping); };
    // Комментарий раз в 25 с не даёт прокси закрыть тихое соединение.
    const ping = setInterval(() => { if (!res.write(': ping\n\n')) res.destroy(); }, 25_000);
    res.on('close', close);
    res.on('error', close);
}

/** Отправить событие пользователям (всем их вкладкам и устройствам, кроме той, что сделала правку). */
export function emit(users: Iterable<string>, type: string, data: Record<string, unknown> = {}) {
    if (!streams.size) return;
    const to = new Set(users);
    const skip = origin.getStore();
    const line = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const s of streams) {
        if (!to.has(s.user) || (skip && s.session === skip)) continue;
        // Медленный клиент не должен копить память сервера: буфер переполнен — закрываем, он переподключится.
        if (s.res.writableLength > 1_000_000) { s.res.destroy(); continue; }
        s.res.write(line);
    }
}

export const streamCount = () => streams.size;
