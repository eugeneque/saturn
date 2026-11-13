// Уведомления об ответах на комментарии (saturnadmin/src/discussion.ts). Показываются во «Входящих»;
// пока вкладка видна, раз в 30 секунд проверяем новые и коротко сообщаем о них.
import { api } from './api.js';
import * as S from './store.js';
import { toast } from './ui.js';

let started = false, timer = 0, known = null;

S.db.notifications = S.db.notifications || [];

async function poll() {
  try {
    const r = await api('/v1/w/notifications');
    const list = r.notifications || [];
    if (known) {
      const fresh = list.filter((n) => !n.read && !known.has(n.id));
      if (fresh.length === 1) toast(`${fresh[0].actor.name} ${verb(fresh[0])}: «${clip(fresh[0].preview, 60)}»`);
      else if (fresh.length > 1) toast(`Новых уведомлений: ${fresh.length}`);
    }
    known = new Set(list.map((n) => n.id));
    if (JSON.stringify(list) !== JSON.stringify(S.db.notifications)) { S.db.notifications = list; S.changed(); }
  } catch { /* нет связи — попробуем позже */ }
}

export function startNotifications() {
  if (started) return;
  started = true;
  poll();
  timer = setInterval(() => { if (document.visibilityState === 'visible') poll(); }, 30_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); });
}

export const verb = (n) => ({ reply: 'ответил(а) на ваш комментарий', 'task.mention': 'упомянул(а) вас в задаче', 'task.assigned': 'назначил(а) вам задачу', 'task.status': 'изменил(а) статус задачи' }[n.kind] || 'написал(а) комментарий');
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Отметить прочитанными: конкретные или все. */
export async function markRead(ids) {
  const unread = S.db.notifications.filter((n) => !n.read && (!ids || ids.includes(n.id)));
  if (!unread.length) return;
  for (const n of unread) n.read = true;
  S.changed();
  try { await api('/v1/w/notifications/read', ids ? { ids } : {}); } catch { /* отметим при следующей проверке */ }
}

/** Открыть страницу и прокрутить к комментарию. */
export function focusComment(n) {
  try { sessionStorage.setItem('saturn.focusComment', JSON.stringify({ page: n.pageId, comment: n.commentId })); } catch { /* хранилище недоступно */ }
  // Страница уже открыта — редактор ловит событие сам (editor/discussion.js).
  window.dispatchEvent(new CustomEvent('saturn-focus-comment', { detail: { page: n.pageId, comment: n.commentId } }));
}

export function stopNotifications() { clearInterval(timer); started = false; known = null; }
