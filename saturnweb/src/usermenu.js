// Пользователь в правом верхнем углу: аватар с именем, по клику — карточка-меню (профиль, входящие,
// приглашения, подписка, настройки, выход). «Входящие» собирают события Saturn — новую версию и готовые записи
// встреч; «Приглашения» — задел под совместные пространства, как в Notion и Figma.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { isPro, signOut, useAccount } from './account.js';
import { dateTitle, latest, SEEN_KEY } from './changelog.js';
import * as S from './store.js';
import { Avatar, html, Icon, modal, popover, relative } from './ui.js';
import { open } from './workspace.js';

const INBOX_SEEN = 'inbox.seen';

/** События для «Входящих», свежие сверху. */
function inboxItems() {
  const items = [];
  const shown = S.setting(SEEN_KEY) === latest.version;
  items.push({ id: 'release-' + latest.version, icon: 'gift', time: +new Date(latest.date + 'T09:00:00'),
    title: `Saturn ${latest.version}: ${latest.title}`, detail: dateTitle(latest), fresh: !shown, route: { type: 'whatsNew' } });
  const weekAgo = Date.now() - 14 * 86400_000;
  for (const m of S.db.meetings) {
    if (!m.ended || m.ended < weekAgo) continue;
    const p = S.page(m.pageId);
    if (!p) continue;
    items.push({ id: m.id, icon: 'audio-lines', time: m.ended, title: `Запись встречи готова: ${S.title(p)}`,
      detail: m.summary ? 'Саммари, решения и задачи — внутри' : 'Расшифровка сохранена', route: { type: 'meetings', id: m.pageId } });
  }
  const seen = +(S.setting(INBOX_SEEN) || 0);
  return items.map((i) => ({ ...i, fresh: i.fresh ?? i.time > seen })).sort((a, b) => b.time - a.time);
}
export const unreadInbox = () => inboxItems().filter((i) => i.fresh).length;

function Inbox({ close }) {
  S.useData();
  const items = inboxItems();
  // Открыли «Входящие» — всё, что видели, прочитано (новая версия гаснет, когда откроют «Что нового?»).
  useEffect(() => () => S.setSetting(INBOX_SEEN, String(Date.now())), []);
  const go = (i) => { close(); open(i.route); };
  return html`<div class="inbox">
    <div class="row inbox-head"><b class="grow">Входящие</b>
      ${items.some((i) => i.fresh) ? html`<button class="link-btn" onClick=${() => S.setSetting(INBOX_SEEN, String(Date.now()))}>Прочитать всё</button>` : null}</div>
    ${items.length ? items.map((i, n) => html`<button key=${i.id} class=${'inbox-item' + (i.fresh ? ' fresh' : '')} style=${{ animationDelay: n * 30 + 'ms' }} onClick=${() => go(i)}>
      <span class="inbox-ico"><${Icon} name=${i.icon} /></span>
      <span class="grow"><span class="inbox-title">${i.title}</span><span class="inbox-detail">${i.detail} · ${relative(i.time)}</span></span>
    </button>`) : html`<div class="empty-state" style="padding:36px 10px"><div class="muted">Пока тихо</div></div>`}
  </div>`;
}

function Invitations({ close }) {
  const [email, setEmail] = useState('');
  return html`
    <div class="modal-head"><div class="row"><span class="um-ico-lg"><${Icon} name="user-plus" /></span>
      <div class="grow"><div style="font-weight:600;font-size:15px">Приглашения</div>
        <div class="muted" style="font-size:12.5px">Совместная работа над пространствами</div></div></div></div>
    <div class="modal-body">
      <div class="side-custom-h" style="margin-top:0">Вас пригласили</div>
      <div class="invite-empty">Приглашений пока нет. Когда коллега позовёт вас в своё пространство, оно появится здесь.</div>
      <div class="side-custom-h">Пригласить в Saturn</div>
      <div class="row">
        <label class="field grow"><${Icon} name="mail" style=${{ color: 'var(--muted)' }} />
          <input type="email" placeholder="почта коллеги" value=${email} onInput=${(e) => setEmail(e.target.value)} autofocus /></label>
        <button class="btn primary" disabled>Пригласить</button>
      </div>
      <div class="faint" style="font-size:11.5px;margin-top:8px">Скоро: общие пространства, права доступа и совместное редактирование страниц.</div>
    </div>
    <div class="modal-foot"><button class="btn" onClick=${close}>Закрыть</button></div>`;
}
export const openInvitations = () => modal((c) => html`<${Invitations} close=${c} />`);

function UserMenu({ close, anchor }) {
  const db = S.useData();
  const user = useAccount().me?.user || {};
  const pro = isPro();
  const unread = unreadInbox();
  const go = (route) => { close(); open(route); };
  const Item = ({ icon, label, onClick, children, danger }) => html`<button class=${'um-item' + (danger ? ' danger' : '')} onClick=${onClick}>
    <span class="um-ico"><${Icon} name=${icon} /></span><span class="grow ellipsis">${label}</span>${children}</button>`;
  return html`<div class="um">
    <button class="um-card" onClick=${() => go({ type: 'settings', id: 'profile' })}>
      <span class="grow"><span class="um-name ellipsis">${user.name || 'Без имени'}</span><span class="um-mail ellipsis">${user.email}</span></span>
      <span class="um-avatar"><${Avatar} name=${user.name} color=${db.settings['profile.color']} photo=${db.settings['profile.avatar']} size=${40} /></span>
    </button>
    <div class="um-list">
      <${Item} icon="badge-check" label="Профиль" onClick=${() => go({ type: 'settings', id: 'profile' })} />
      <${Item} icon="inbox" label="Входящие" onClick=${() => { close(); popover(anchor, (c) => html`<${Inbox} close=${c} />`, { align: 'end', width: 360, padding: 6 }); }}>
        ${unread ? html`<span class="um-count">${unread}</span>` : null}<//>
      <${Item} icon="user-plus" label="Приглашения" onClick=${() => { close(); openInvitations(); }}>
        <span class="um-plus"><${Icon} name="plus" /></span><//>
      <${Item} icon="credit-card" label="Подписка" onClick=${() => go({ type: 'pro' })}>
        <span class=${'um-plan' + (pro ? ' pro' : '')}><${Icon} name="zap" />${pro ? 'PRO' : 'FREE'}</span><//>
      <${Item} icon="toggle-left" label="Настройки" onClick=${() => go({ type: 'settings', id: 'general' })} />
    </div>
    <div class="um-sep"></div>
    <div class="um-list">
      <${Item} icon="log-out" label="Выйти" onClick=${() => { close(); signOut(); }} />
    </div>
  </div>`;
}

/** Кнопка в правом верхнем углу окна. */
export function UserButton() {
  const db = S.useData();
  const user = useAccount().me?.user || {};
  const [openNow, setOpen] = useState(false);
  const closedAt = useRef(0);
  const unread = unreadInbox();
  const show = (e) => {
    // Клик по кнопке при открытом меню сначала закрывает его (mousedown снаружи) — не открываем заново.
    if (Date.now() - closedAt.current < 250) return;
    const anchor = e.currentTarget;
    setOpen(true);
    popover(anchor, (c) => html`<${UserMenu} close=${c} anchor=${anchor} />`,
      { align: 'end', width: 300, padding: 6, onClose: () => { closedAt.current = Date.now(); setOpen(false); } });
  };
  return html`<button class=${'user-btn' + (openNow ? ' on' : '')} onClick=${show} title=${user.email}>
    <span class="user-av"><${Avatar} name=${user.name} color=${db.settings['profile.color']} photo=${db.settings['profile.avatar']} size=${24} pro=${isPro()} />
      ${unread ? html`<span class="user-dot"></span>` : null}</span>
    <span class="user-name ellipsis">${(user.name || user.email || '').split(' ')[0]}</span>
    <${Icon} name="chevron-down" class="user-chev" />
  </button>`;
}
