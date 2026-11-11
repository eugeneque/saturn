// Раздел «Встречи»: слева — лента записей по дням, справа — запись целиком (саммари, расшифровка, «Спросить о встрече»).
// Записи хранятся страницами в служебном пространстве «Встречи», но в дереве сайдбара их нет — только здесь.
import { useState } from '../vendor/preact-htm.js';
import { MeetingVoicesBar, meetingOf, startRecording, stopRecording, useRecorder } from './meetings.js';
import { PageView } from './page.js';
import * as S from './store.js';
import { api } from './api.js';
import { confirmBox, html, Icon, menu, Spinner, toast } from './ui.js';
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

/**
 * Встречи — личное хранилище. Поделиться записью можно ссылкой (прочитает любой, у кого она есть)
 * или открыть её участникам общего пространства — так же, как при упоминании записи на странице.
 */
async function copyLink(m) {
  try {
    const { token } = await api(`/v1/w/pages/${encodeURIComponent(m.pageId)}/public`, {});
    await navigator.clipboard.writeText(new URL(`public.html#${token}`, document.baseURI).href);
    toast('Ссылка на запись скопирована: по ней запись можно прочитать без входа');
  } catch (e) { toast(e.message, true); }
}
const shareTargets = () => S.workSpaces().filter((sp) => S.spaceType(sp) === 'team');
async function shareWith(m, sp) {
  try { await S.grantMeeting(m.pageId, sp.id); toast(`Запись открыта участникам «${sp.name}»: чтение и комментарии`); }
  catch (e) { toast(e.message, true); }
}

async function removeMeeting(m) {
  if (!await confirmBox(`Удалить запись «${S.title(S.page(m.pageId))}»?`, 'Расшифровка, саммари и аудио будут удалены без возможности восстановления.')) return;
  S.deletePage(m.pageId);
  S.remove('meeting', m.id);
  open({ type: 'meetings' });
}

export function MeetingsView({ id }) {
  S.useData();
  const r = useRecorder();
  const [q, setQ] = useState('');
  const [rev, setRev] = useState(0);
  const all = meetingList();
  const needle = q.trim().toLowerCase();
  const list = needle ? all.filter((m) => (S.title(S.page(m.pageId)) + ' ' + (m.summary?.summary || '') + ' ' + (m.attendees || []).join(' ')).toLowerCase().includes(needle)) : all;
  const selected = id && meetingOf(id) ? id : null;

  const groups = [];
  for (const m of list) {
    const t = dayTitle(m.started);
    if (groups.at(-1)?.title !== t) groups.push({ title: t, items: [] });
    groups.at(-1).items.push(m);
  }

  const recordBtn = r.phase === 'recording'
    ? html`<button class="btn small rec-on" onClick=${stopRecording}><span class="rec-dot pulse"></span>Остановить</button>`
    : r.phase === 'processing' ? html`<span class="row muted small"><${Spinner} />${r.note}</span>`
    : html`<button class="btn small" onClick=${() => startRecording()}><${Icon} name="mic" />Записать</button>`;

  return html`<div class=${'meet' + (selected ? ' reading' : '')}>
    <div class="meet-list">
      <div class="meet-head">
        <div class="row"><div class="serif grow" style="font-size:26px">Встречи</div>${recordBtn}</div>
        <div class="muted" style="font-size:12.5px;margin:4px 0 12px">${all.length ? `${all.length} ${plural(all.length)} · расшифровка и саммари` : 'Микрофон и звук вкладки со звонком'}</div>
        <label class="field"><${Icon} name="search" style=${{ color: 'var(--muted)', fontSize: '13px' }} />
          <input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Поиск по встречам" /></label>
      </div>
      <div class="meet-items">
        ${groups.map((g) => html`<div key=${g.title}><div class="meet-day">${g.title}</div>
          ${g.items.map((m, n) => { const p = S.page(m.pageId); return html`<button key=${m.id} style=${{ animationDelay: Math.min(n, 8) * 25 + 'ms' }}
            class=${'meet-item' + (selected === m.pageId ? ' on' : '')} onClick=${() => open({ type: 'meetings', id: m.pageId })}
            onContextMenu=${(e) => { e.preventDefault(); menu(e, [{ label: 'Открыть во вкладке', action: () => open({ type: 'page', id: m.pageId }) },
              { label: 'Скопировать ссылку на запись', action: () => copyLink(m) },
              ...shareTargets(m).map((sp) => ({ label: `Открыть участникам «${sp.name}»`, action: () => shareWith(m, sp) })),
              '-', { label: 'Удалить', danger: true, action: () => removeMeeting(m) }]); }}>
            <span class="meet-ico"><${Icon} name="audio-lines" /></span>
            <span class="grow" style="min-width:0">
              <span class="meet-title ellipsis">${S.title(p)}</span>
              <span class="meet-meta">${clock(m.started)} · ${minutes(m)} мин${m.service && m.service !== 'Встреча' ? ' · ' + m.service : ''}</span>
              ${m.summary?.summary ? html`<span class="meet-snip">${m.summary.summary}</span>` : null}
            </span>
          </button>`; })}</div>`)}
        ${!list.length ? html`<div class="empty-state" style="padding:48px 20px">
          ${needle ? html`<div class="muted">Ничего не нашлось</div>` : html`<div class="meet-empty-ico"><${Icon} name="audio-lines" /></div>
            <div style="font-weight:600;margin-bottom:4px">Записей пока нет</div>
            <div class="muted" style="font-size:12.5px">Нажмите «Записать», когда начнётся звонок — запись появится здесь.</div>`}
        </div>` : null}
      </div>
    </div>
    <div class="meet-read">
      ${selected ? html`<button class="btn small meet-back" onClick=${() => open({ type: 'meetings' })}><${Icon} name="chevron-left" />Все встречи</button>
        <${MeetingVoicesBar} pageId=${selected} onChanged=${() => setRev((r) => r + 1)} />
        <${PageView} key=${selected + ':' + rev} id=${selected} />`
        : html`<div class="empty-state meet-placeholder"><div class="meet-empty-ico"><${Icon} name="audio-lines" /></div>
          <div class="muted">${all.length ? 'Выберите запись слева' : 'Здесь появятся записи встреч'}</div></div>`}
    </div>
  </div>`;
}

function plural(n) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return 'запись';
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return 'записи';
  return 'записей';
}
