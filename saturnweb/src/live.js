// Живые уведомления сервера (saturnadmin/src/events.ts): один поток на вкладку вместо опроса базы каждые 5 секунд.
// EventSource не умеет заголовок Authorization, поэтому поток читается через fetch.
import { api } from './api.js';

/**
 * Подключиться и переподключаться при обрывах. handlers: page(e) — изменилась страница, workspace() — что-то ещё
 * в рабочем пространстве, state(on) — поток открыт/закрыт. Возвращает функцию отключения.
 */
export function connectLive(handlers) {
  let stopped = false, controller = null, timer = null, delay = 1000, open = false;
  const setOpen = (on) => { if (open !== on) { open = on; handlers.state?.(on); } };

  function dispatch(chunk) {
    let type = 'message', data = '';
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event:')) type = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (type === 'ready') { delay = 1000; setOpen(true); return; }
    let payload = {};
    try { payload = data ? JSON.parse(data) : {}; } catch { return; }
    if (type === 'page') handlers.page?.(payload);
    else if (type === 'workspace') handlers.workspace?.(payload);
  }

  async function run() {
    controller = new AbortController();
    try {
      const response = await api('/v1/w/events', undefined, { raw: true, signal: controller.signal });
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value.replace(/\r\n/g, '\n');
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) { dispatch(buffer.slice(0, end)); buffer = buffer.slice(end + 2); }
      }
    } catch { /* обрыв сети, сервер перезапущен или вкладка уходит */ }
    setOpen(false);
    if (stopped) return;
    timer = setTimeout(run, delay);
    delay = Math.min(delay * 2, 30_000);
  }

  // Сеть вернулась — не ждём очередной попытки.
  const online = () => { if (!open && !stopped) { clearTimeout(timer); delay = 1000; controller?.abort(); timer = setTimeout(run, 100); } };
  addEventListener('online', online);
  run();
  return () => { stopped = true; clearTimeout(timer); controller?.abort(); removeEventListener('online', online); };
}
