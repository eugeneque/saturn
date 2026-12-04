// Пользователь внизу сайдбара: аватар, имя и текущее пространство, по клику — меню (пространства, входящие,
// приглашения, настройки, выход). «Входящие» собирают события Artifact — новую версию и готовые записи
// встреч и приглашения в общие пространства.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { api } from './api.js';
import { signOut, useAccount } from './account.js';
import { SpaceIcon } from './spacesettings.js';
import { BgPicker } from './overview-bg.js';
import { setTheme, THEMES } from './settings.js';
import { dateTitle, latest, SEEN_KEY } from './changelog.js';
import * as S from './store.js';
import { Avatar, html, Icon, modal, popover, relative, toast, viewScale } from './ui.js';
import { open } from './workspace.js';
import { focusComment, markRead, startNotifications, verb } from './notifications.js';
import { openTask } from './tasks.js';
import { statusMeta } from './workitems.js';

const INBOX_SEEN = 'inbox.seen';

/** События для «Входящих», свежие сверху. */
function inboxItems() {
  const items = S.db.invitations.map(i => ({ id: 'invite-' + i.id, invitation: i, icon: 'user-plus', time: i.created,
    title: `Приглашение в «${i.spaceName}»`, detail: i.senderName || i.senderEmail, fresh: true }));
  const shown = S.setting(SEEN_KEY) === latest.version;
  items.push({ id: 'release-' + latest.version, icon: 'gift', time: +new Date(latest.date + 'T09:00:00'),
    title: `Artifact ${latest.version}: ${latest.title}`, detail: dateTitle(latest), fresh: !shown, route: { type: 'whatsNew' } });
  const weekAgo = Date.now() - 14 * 86400_000;
  for (const m of S.db.meetings) {
    if (!m.ended || m.ended < weekAgo) continue;
    const p = S.page(m.pageId);
    if (!p) continue;
    items.push({ id: m.id, icon: 'audio-lines', time: m.ended, title: `Запись встречи готова: ${S.title(p)}`,
      detail: m.summary ? 'Саммари, решения и задачи — внутри' : 'Расшифровка сохранена', route: { type: 'meetings', id: m.pageId } });
  }
  // Ответы на ваши комментарии: непрочитанные — пока их не открыли или не отметили прочитанными.
  for (const n of S.db.notifications || []) {
    if (n.taskId) {
      // Задачи: упоминание в комментарии, назначение исполнителем, смена статуса.
      const what = { 'task.mention': 'упомянул(а) вас в задаче', 'task.assigned': 'назначил(а) вам', 'task.status': 'изменил(а) статус' }[n.kind] || 'обновил(а) задачу';
      const detail = n.kind === 'task.status' ? `${n.taskKey} ${n.taskTitle} · ${statusMeta(n.preview).title}` : n.kind === 'task.mention' ? `«${n.preview.slice(0, 90)}» · ${n.taskKey} ${n.taskTitle}` : `${n.taskKey} ${n.taskTitle}`;
      items.push({ id: 'note-' + n.id, note: n, icon: n.kind === 'task.mention' ? 'message-square' : 'list-checks', time: n.created, title: `${n.actor.name} ${what}`, detail, fresh: !n.read, task: n.taskId });
      continue;
    }
    items.push({ id: 'note-' + n.id, note: n, icon: 'reply', time: n.created, title: `${n.actor.name} ${verb(n)}`,
      detail: `«${n.preview.length > 90 ? n.preview.slice(0, 89) + '…' : n.preview}» · ${n.pageTitle}`, fresh: !n.read, route: { type: 'page', id: n.pageId } });
  }
  const seen = +(S.setting(INBOX_SEEN) || 0);
  return items.map((i) => ({ ...i, fresh: i.fresh ?? i.time > seen })).sort((a, b) => b.time - a.time);
}
export const unreadInbox = () => inboxItems().filter((i) => i.fresh).length;

function Inbox({ close }) {
  S.useData();
  const items = inboxItems();
  // Открыли «Входящие» — всё, что видели, прочитано (новая версия гаснет, когда откроют «Что нового?»).
  useEffect(() => () => { S.setSetting(INBOX_SEEN, String(Date.now())); markRead(); }, []);
  const go = (i) => {
    close();
    if (i.task) { markRead([i.note.id]); const t = S.taskById(i.task); if (t) openTask(t); else toast('Задача недоступна или удалена'); return; }
    if (i.note) { markRead([i.note.id]); focusComment(i.note); }
    open(i.route);
  };
  const respond = async (i, action) => {
    try { await api(`/v1/w/invites/${encodeURIComponent(i.id)}/respond`, { action }); await S.reload(); toast(action === 'accept' ? 'Вы присоединились к пространству' : 'Приглашение отклонено'); }
    catch (e) { toast(e.message, true); }
  };
  return html`<div class="inbox">
    <div class="row inbox-head"><b class="grow">Входящие</b>
      ${items.some((i) => i.fresh) ? html`<button class="link-btn" onClick=${() => { S.setSetting(INBOX_SEEN, String(Date.now())); markRead(); }}>Прочитать всё</button>` : null}</div>
    ${items.length ? items.map((i, n) => i.invitation ? html`<div key=${i.id} class="inbox-item fresh" style=${{ animationDelay: n * 30 + 'ms' }}>
      <span class="inbox-ico"><${Icon} name=${i.icon} /></span><span class="grow"><span class="inbox-title">${i.title}</span><span class="inbox-detail">${i.detail} · ${relative(i.time)}</span>
      <span class="row" style="margin-top:8px"><button class="btn small primary" onClick=${() => respond(i.invitation, 'accept')}>Принять</button><button class="btn small" onClick=${() => respond(i.invitation, 'decline')}>Отклонить</button></span></span></div>` : html`<button key=${i.id} class=${'inbox-item' + (i.fresh ? ' fresh' : '')} style=${{ animationDelay: n * 30 + 'ms' }} onClick=${() => go(i)}>
      <span class="inbox-ico"><${Icon} name=${i.icon} /></span><span class="grow"><span class="inbox-title">${i.title}</span><span class="inbox-detail">${i.detail} · ${relative(i.time)}</span></span></button>`) : html`<div class="empty-state" style="padding:36px 10px"><div class="muted">Пока тихо</div></div>`}
  </div>`;
}

function Invitations({ close }) {
  const db = S.useData();
  const [spaceId, setSpaceId] = useState(db.spaces[0]?.id || '');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const invite = async () => {
    setBusy(true);
    try { await api('/v1/w/invites', { spaceId, email }); setEmail(''); toast('Приглашение отправлено'); S.reload().catch(() => {}); }
    catch (e) { toast(e.message, true); } finally { setBusy(false); }
  };
  return html`<div class="modal-head"><div class="row"><span class="um-ico-lg"><${Icon} name="user-plus" /></span><div class="grow"><div class="modal-title">Приглашения</div><div class="muted" style="font-size:12.5px">Совместная работа над пространствами</div></div></div></div>
    <div class="modal-body"><div class="side-custom-h" style="margin-top:0">Пригласить в пространство</div>
      <label class="label" for="invite-space">Пространство</label><select id="invite-space" class="winput" value=${spaceId} onChange=${e => setSpaceId(e.target.value)}>${db.spaces.map(s => html`<option value=${s.id}>${s.icon} ${s.name}</option>`)}</select>
      <div class="row" style="margin-top:12px"><input aria-label="Почта пользователя" class="winput grow" type="email" placeholder="Почта пользователя" value=${email} onInput=${e => setEmail(e.target.value)} /><button class="btn primary" disabled=${!spaceId || !email.trim() || busy} onClick=${invite}>Пригласить</button></div>
      <div class="muted" style="margin-top:8px">Приглашение появится во входящих пользователя Artifact.</div>
    </div><div class="modal-foot"><button class="btn" onClick=${close}>Закрыть</button></div>`;
}
export const openInvitations = () => modal((c) => html`<${Invitations} close=${c} />`);

/** Подменю «Оформление»: тема и фон «Обзора» — как Appearance в меню Lovable. */
function Appearance() {
  S.useData();
  const theme = S.setting('appearance.theme') || '';
  return html`<div class="um-fly-in">
    <div class="um-h">Тема</div>
    ${THEMES.map(([k, t, i]) => html`<button key=${k} class="um-item" onClick=${() => setTheme(k)}>
      <span class="um-ico"><${Icon} name=${i} /></span><span class="grow">${t}</span>${theme === k ? html`<${Icon} name="check" class="um-check" />` : null}</button>`)}
    <div class="um-sep"></div>
    <div class="um-h">Фон «Обзора»</div>
    <${BgPicker} compact />
  </div>`;
}

/**
 * Меню пользователя внизу сайдбара: кто вы, пространства (переключение, ⌃1…⌃9, «+» у заголовка — новое), входящие, настройки,
 * оформление (подменю: тема и фон «Обзора»), приглашения и выход.
 */
function UserMenu({ close, anchor, spaces, activeId, subtitle, pickSpace, newSpace }) {
  const db = S.useData();
  const user = useAccount().me?.user || {};
  const unread = unreadInbox();
  const [fly, setFly] = useState(null); // верх подменю, px
  const root = useRef(), timer = useRef(), flyRef = useRef();
  // Подменю у нижнего края окна поднимаем, чтобы оно целиком помещалось на экране.
  useEffect(() => {
    const el = flyRef.current;
    if (!el || fly == null) return;
    const over = el.getBoundingClientRect().bottom - (innerHeight - 8);
    if (over > 0) el.style.top = fly - over / viewScale() + 'px'; // экранные пиксели → пиксели масштабированного интерфейса
  }, [fly]);
  // Подменю выезжает за край карточки — у этого всплывающего окна обрезку отключаем.
  useEffect(() => { const pop = root.current?.closest('.pop'); if (pop) pop.style.overflow = 'visible'; }, []);
  const go = (route) => { close(); open(route); };
  const showFly = (e) => { clearTimeout(timer.current); setFly(e.currentTarget.offsetTop - 6); };
  const hideFly = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setFly(null), 160); };
  const Item = ({ icon, label, onClick, children, danger, ...rest }) => html`<button class=${'um-item' + (danger ? ' danger' : '')} onClick=${onClick} ...${rest}>
    <span class="um-ico"><${Icon} name=${icon} /></span><span class="grow ellipsis">${label}</span>${children}</button>`;
  return html`<div class="um" ref=${root}>
    <div class="um-card">
      <${Avatar} name=${user.name} color=${db.settings['profile.color']} photo=${db.settings['profile.avatar']} size=${38} />
      <span class="grow"><span class="um-name ellipsis">${user.name || 'Без имени'}</span><span class="um-mail ellipsis">${user.email}</span></span>
    </div>
    <div class="um-sep"></div>
    <div class="um-h"><span>Пространства</span>
      <button class="icon-btn" title="Новое пространство" aria-label="Новое пространство" onClick=${() => { close(); newSpace(); }}><${Icon} name="plus" /></button></div>
    <div class="um-list um-spaces">
      ${spaces.map((sp, i) => html`<button key=${sp.id} class=${'um-space' + (sp.id === activeId ? ' on' : '')} onClick=${() => { close(); pickSpace(sp.id); }}>
        <${SpaceIcon} s=${sp} size=${26} />
        <span class="grow um-space-text"><span class="ellipsis um-space-name">${sp.name}</span><span class="ellipsis um-space-sub">${subtitle(sp)}</span></span>
        ${sp.id === activeId ? html`<${Icon} name="check" class="um-check" />` : i < 9 ? html`<kbd class="sw-key">⌃${i + 1}</kbd>` : null}</button>`)}
    </div>
    <div class="um-sep"></div>
    <div class="um-list">
      <${Item} icon="inbox" label="Входящие" onClick=${() => { close(); popover(anchor, (c) => html`<${Inbox} close=${c} />`, { width: 360, padding: 6 }); }}>
        ${unread ? html`<span class="um-count">${unread}</span>` : null}<//>
      <${Item} icon="settings" label="Настройки" onClick=${() => go({ type: 'settings', id: 'profile' })}><kbd class="um-kbd">⌘.</kbd><//>
      <${Item} icon="palette" label="Оформление" class=${'um-item' + (fly != null ? ' hot' : '')} aria-haspopup="menu" aria-expanded=${fly != null}
        onMouseEnter=${showFly} onMouseLeave=${hideFly} onClick=${(e) => (fly != null ? setFly(null) : showFly(e))}><${Icon} name="chevron-right" class="um-chev" /><//>
    </div>
    <div class="um-sep"></div>
    <div class="um-list">
      <${Item} icon="user-plus" label="Пригласить в пространство" onClick=${() => { close(); openInvitations(); }} />
      <${Item} icon="gift" label="Что нового" onClick=${() => go({ type: 'whatsNew' })} />
    </div>
    <div class="um-sep"></div>
    <div class="um-list">
      <${Item} icon="log-out" label="Выйти" onClick=${() => { close(); signOut(); }} />
    </div>
    ${fly != null ? html`<div class="um-fly" ref=${flyRef} style=${{ top: fly + 'px' }} onMouseEnter=${() => clearTimeout(timer.current)} onMouseLeave=${hideFly}><${Appearance} /></div>` : null}
  </div>`;
}

/** Пользователь внизу сайдбара: аватар, имя и текущее пространство; по клику — меню с пространствами. */
export function SidebarUser(props) {
  const db = S.useData();
  const user = useAccount().me?.user || {};
  const [openNow, setOpen] = useState(false);
  const closedAt = useRef(0);
  useEffect(startNotifications, []);
  const unread = unreadInbox();
  const act = props.spaces.find((s) => s.id === props.activeId);
  const show = (e) => {
    // Клик по кнопке при открытом меню сначала закрывает его (mousedown снаружи) — не открываем заново.
    if (Date.now() - closedAt.current < 250) return;
    const anchor = e.currentTarget;
    setOpen(true);
    popover(anchor, (c) => html`<${UserMenu} close=${c} anchor=${anchor} ...${props} />`,
      { width: Math.max(260, anchor.offsetWidth), padding: 6, onClose: () => { closedAt.current = Date.now(); setOpen(false); } });
  };
  return html`<button ref=${props.buttonRef} class=${'side-user' + (openNow ? ' on' : '')} onClick=${show} title=${user.email} aria-haspopup="menu">
    <span class="user-av"><${Avatar} name=${user.name} color=${db.settings['profile.color']} photo=${db.settings['profile.avatar']} size=${30} />
      ${unread ? html`<span class="user-dot"></span>` : null}</span>
    <span class="grow side-user-text"><span class="ellipsis side-user-name">${user.name || user.email || 'Аккаунт'}</span>
      <span class="ellipsis side-user-sub">${act ? act.name : 'Выберите пространство'}</span></span>
    <${Icon} name="chevrons-up-down" class="side-user-chev" />
  </button>`;
}
