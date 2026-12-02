// Раздел «Записи» личного пространства: записи встреч по дням. Вид — как у страницы (значок, заголовок, колонка текста),
// но вместо блоков — лента записей. Сама запись — обычная страница личного пространства: её можно переименовать,
// упомянуть, перенести и открыть по ссылке; в дереве сайдбара она живёт в разделе «Записи».
import { useState } from '../vendor/preact-htm.js';
import { commentsLocked, startRecording, stopRecording, useRecorder } from './meetings.js';
import * as S from './store.js';
import { api } from './api.js';
import { confirmBox, html, Icon, menu, promptBox, Spinner, toast } from './ui.js';
import { open } from './workspace.js';

const dayTitle = (t) => {
  const d = new Date(t), today = new Date();
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400_000);
  if (days === 0) return 'Сегодня';
  if (days === 1) return 'Вчера';
  return d.toLocaleDateString('ru', { day: 'numeric', month: 'long', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
};
const clock = (t) => new Date(t).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
const minutes = (m) => Math.max(1, Math.round(((m.ended || m.started) - m.started) / 60000));

/** Записи встреч, свежие сверху; у каждой есть страница. */
export const meetingList = () => S.db.meetings.filter((m) => S.page(m.pageId)).sort((a, b) => b.started - a.started);

async function copyLink(m) {
  try {
    const { token } = await api(`/v1/w/pages/${encodeURIComponent(m.pageId)}/public`, {});
    await navigator.clipboard.writeText(new URL(`public.html#${token}`, document.baseURI).href);
    toast('Ссылка на запись скопирована: по ней запись можно прочитать без входа');
  } catch (e) { toast(e.message, true); }
}
const shareTargets = () => S.workSpaces().filter((sp) => S.spaceType(sp) === 'team');
/** Открыть запись участникам общего пространства — с тем же предупреждением, что и при упоминании. */
async function shareWith(m, sp) {
  if (!await confirmBox(`Открыть запись участникам «${sp.name}»?`,
    'Запись станет общедоступной: у всех участников пространства появится доступ к ней — к саммари, расшифровке и аудио, — и они смогут её комментировать.',
    { ok: 'Открыть доступ', danger: false })) return;
  try {
    await S.grantMeeting(m.pageId, sp.id);
    await S.put('meeting', { ...m, commentable: true });
    toast(`Запись открыта участникам «${sp.name}»`);
  } catch (e) { toast(e.message, true); }
}
async function rename(m) {
  const title = await promptBox('Название записи', S.title(S.page(m.pageId)));
  if (title?.trim()) { S.savePage(m.pageId, { title: title.trim() }); await S.flushPages(); }
}
async function removeMeeting(m) {
  if (!await confirmBox(`Удалить запись «${S.title(S.page(m.pageId))}»?`, 'Страница, расшифровка, саммари и аудио будут удалены без возможности восстановления.')) return;
  S.deletePage(m.pageId);
  S.remove('meeting', m.id);
}
const actions = (m) => [
  { label: 'Открыть', icon: 'file-text', action: () => open({ type: 'page', id: m.pageId }) },
  { label: 'Переименовать', icon: 'pencil', action: () => rename(m) },
  { label: 'Скопировать ссылку', icon: 'link', action: () => copyLink(m) },
  ...shareTargets().map((sp) => ({ label: `Открыть участникам «${sp.name}»`, icon: 'users', action: () => shareWith(m, sp) })),
  '-', { label: 'Удалить', icon: 'trash-2', danger: true, action: () => removeMeeting(m) },
];

/** Где запись: в «Записях» личного пространства или перенесена (тогда видно куда). */
function place(m) {
  const sp = S.space(S.page(m.pageId)?.spaceId);
  if (sp && sp.id !== S.setting('meetings.space') && !S.isMeetingsSpace(sp)) return `${sp.icon || ''} ${sp.name}`.trim();
  return '';
}

export function MeetingsView() {
  S.useData();
  const r = useRecorder();
  const [q, setQ] = useState('');
  const all = meetingList();
  const needle = q.trim().toLowerCase();
  const list = needle ? all.filter((m) => (S.title(S.page(m.pageId)) + ' ' + (m.summary?.summary || '') + ' ' + (m.attendees || []).join(' ')).toLowerCase().includes(needle)) : all;

  const groups = [];
  for (const m of list) {
    const t = dayTitle(m.started);
    if (groups.at(-1)?.title !== t) groups.push({ title: t, items: [] });
    groups.at(-1).items.push(m);
  }
  const total = all.reduce((s, m) => s + minutes(m), 0);

  const recordBtn = r.phase === 'recording'
    ? html`<button class="btn rec-on" onClick=${stopRecording}><span class="rec-dot pulse"></span>Остановить</button>`
    : r.phase === 'processing' ? html`<span class="row muted small"><${Spinner} />${r.note}</span>`
    : html`<button class="btn primary" onClick=${() => startRecording()}><${Icon} name="mic" />Записать встречу</button>`;

  return html`<div class="recs">
    <div class="recs-col">
      <div class="recs-icon">🎙️</div>
      <div class="row recs-top"><h1 class="recs-title grow">Записи</h1>${recordBtn}</div>
      <div class="recs-sub">${all.length ? `${all.length} ${plural(all.length)} · ${total} мин · кратко, подробно и расшифровка .txt` : 'Микрофон и звук вкладки со звонком. Запись видите только вы, пока не упомянете её или не перенесёте.'}</div>
      ${all.length ? html`<label class="field recs-search"><${Icon} name="search" style=${{ color: 'var(--muted)', fontSize: '13px' }} />
        <input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Поиск по записям" /></label>` : null}
      ${groups.map((g) => html`<section key=${g.title} class="recs-day">
        <div class="recs-day-title">${g.title}</div>
        ${g.items.map((m) => { const p = S.page(m.pageId), where = place(m), locked = commentsLocked(m.pageId); return html`<div key=${m.id} class="recs-row" role="button" tabIndex="0"
          onClick=${() => open({ type: 'page', id: m.pageId })} onKeyDown=${(e) => { if (e.key === 'Enter') open({ type: 'page', id: m.pageId }); }}
          onContextMenu=${(e) => { e.preventDefault(); menu(e, actions(m)); }}>
          <span class="recs-ico"><${Icon} name="audio-lines" /></span>
          <span class="recs-main">
            <span class="recs-name ellipsis">${S.title(p)}</span>
            <span class="recs-meta">${clock(m.started)} · ${minutes(m)} мин${m.service && m.service !== 'Встреча' ? ' · ' + m.service : ''}${where ? html` · <${Icon} name="folder-input" /> ${where}` : ''}${locked ? html` · <span title="Только вы; комментарии включатся, когда запись упомянут или перенесут"><${Icon} name="lock-keyhole" /></span>` : ''}</span>
            ${m.summary?.summary ? html`<span class="recs-snip">${m.summary.summary}</span>` : null}
          </span>
          <button class="icon-btn recs-more" aria-label="Действия" onClick=${(e) => { e.stopPropagation(); menu(e.currentTarget, actions(m)); }}><${Icon} name="ellipsis" /></button>
        </div>`; })}
      </section>`)}
      ${!list.length ? html`<div class="recs-empty">${needle ? 'Ничего не нашлось' : 'Записей пока нет. Нажмите «Записать встречу», когда начнётся звонок: после него здесь появится страница с кратким пересказом, подробностями и расшифровкой.'}</div>` : null}
    </div>
  </div>`;
}

function plural(n) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return 'запись';
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return 'записи';
  return 'записей';
}
