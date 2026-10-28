// Сайдбар: профиль, поиск, разделы и дерево пространств — как UI/Sidebar.swift.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { isPro, signOut, useAccount } from './account.js';
import { mail, useMail } from './mail.js';
import { MeetingControl } from './meetings.js';
import { DATABASE } from './seed.js';
import * as S from './store.js';
import { Avatar, confirmBox, highlighted, html, Icon, menu, Mono, Moment, SearchField } from './ui.js';
import { activeRoute, open, prune, useWorkspace } from './workspace.js';

const isOn = (r, type, id) => r.type === type && (id == null || r.id === id);

export function Sidebar({ open: mobileOpen, onNavigate }) {
  const db = S.useData();
  const a = useAccount();
  useWorkspace();
  const route = activeRoute();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState(null);
  const [collapsed, setCollapsed] = useState(() => new Set(JSON.parse(localStorage.getItem('saturn.collapsed') || '[]')));
  const [renaming, setRenaming] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  useMail();

  useEffect(() => {
    const q = query.trim();
    if (!q) { setHits(null); return; }
    const t = setTimeout(() => S.search(q).then(setHits).catch(() => setHits([])), 150);
    return () => clearTimeout(t);
  }, [query]);

  const go = (r) => { open(r); onNavigate?.(); };
  const toggle = (id) => {
    const next = new Set(collapsed);
    next.has(id) ? next.delete(id) : next.add(id);
    setCollapsed(next);
    localStorage.setItem('saturn.collapsed', JSON.stringify([...next]));
  };
  const expand = (...ids) => { const next = new Set(collapsed); ids.forEach((i) => i && next.delete(i)); setCollapsed(next); };

  const newPage = (space, folder) => { expand(space, folder); go({ type: 'page', id: S.createPage(space, folder) }); };
  const newDatabase = (space, folder) => { expand(space, folder); go({ type: 'page', id: S.createPage(space, folder, 'Новая база', DATABASE) }); };
  const newFolder = (space, parent) => { expand(space, parent); const id = S.createFolder(space, parent); setRenaming(id); };

  const cleanup = () => prune((r) => r.type === 'space' ? !!S.space(r.id) : r.type === 'folder' ? !!S.folder(r.id) : r.type === 'page' ? !!S.page(r.id) : true);
  async function remove(kind, item) {
    const name = kind === 'page' ? S.title(item) : item.name;
    const what = { space: 'пространство', folder: 'папку', page: 'страницу' }[kind];
    if (!await confirmBox(`Удалить ${what} «${name}»?`, 'Всё содержимое будет удалено без возможности восстановления.')) return;
    if (kind === 'space') S.deleteSpace(item.id); else if (kind === 'folder') S.deleteFolder(item.id); else S.deletePage(item.id);
    cleanup();
  }

  const addMenu = (e, space, folder) => {
    e.stopPropagation();
    menu(e.currentTarget, [
      { label: 'Страница', icon: 'file-text', action: () => newPage(space, folder) },
      { label: 'База данных', icon: 'table', action: () => newDatabase(space, folder) },
      { label: 'Папка', icon: 'folder', action: () => newFolder(space, folder) },
    ]);
  };

  // Перетаскивание страниц между папками и пространствами.
  const dragProps = (p) => ({ draggable: true, onDragStart: (e) => { e.dataTransfer.setData('text/saturn-page', p.id); e.dataTransfer.effectAllowed = 'move'; } });
  const dropProps = (key, space, folder) => ({
    onDragOver: (e) => { if (e.dataTransfer.types.includes('text/saturn-page')) { e.preventDefault(); setDropTarget(key); } },
    onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
    onDrop: (e) => {
      const id = e.dataTransfer.getData('text/saturn-page');
      setDropTarget(null);
      if (id) { e.preventDefault(); S.movePage(id, space, folder); expand(space, folder); }
    },
  });

  const Rename = ({ value, commit }) => {
    const ref = useRef();
    useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
    const done = (save) => { const v = ref.current.value.trim(); if (save && v) commit(v); setRenaming(null); };
    return html`<input ref=${ref} value=${value} onKeyDown=${(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }} onBlur=${() => done(true)} onClick=${(e) => e.stopPropagation()} />`;
  };

  const Row = ({ depth, expandable, expanded, selected, onToggle, onOpen, icon, name, empty, trailing, onContext, extra = {}, dropKey }) => html`
    <div class=${'tree-row' + (selected ? ' on' : '') + (dropKey && dropTarget === dropKey ? ' drop' : '')} onClick=${onOpen} onContextMenu=${(e) => { e.preventDefault(); onContext?.(e); }} ...${extra}>
      ${Array.from({ length: depth }, () => html`<span class="guide"></span>`)}
      <button class=${'chev' + (expanded ? ' open' : '')} style=${{ visibility: expandable ? 'visible' : 'hidden' }} onClick=${(e) => { e.stopPropagation(); onToggle?.(); }}><${Icon} name="chevron-right" /></button>
      <span class="ico">${icon}</span>
      ${name}
      ${!empty && trailing ? html`<span class="trail">${trailing}</span>` : null}
    </div>`;

  const emoji = (e, fallback) => (e ? html`<span style="font-size:13px">${e}</span>` : html`<${Icon} name=${fallback} />`);

  function children(space, parent, depth) {
    const folders = S.foldersIn(space, parent), pages = S.pagesIn(space, parent);
    return html`
      ${folders.map((f) => { const exp = !collapsed.has(f.id); return html`
        <${Row} key=${f.id} depth=${depth} expandable expanded=${exp} selected=${isOn(route, 'folder', f.id)} dropKey=${f.id}
          onToggle=${() => toggle(f.id)} onOpen=${() => go({ type: 'folder', id: f.id })}
          icon=${html`<${Icon} name=${exp ? 'folder-open' : 'folder'} />`}
          name=${renaming === f.id ? html`<${Rename} value=${f.name} commit=${(v) => S.renameFolder(f.id, v)} />` : html`<span class="name">${f.name}</span>`}
          trailing=${html`<button class="icon-btn" style="width:20px;height:20px;font-size:11px" onClick=${(e) => addMenu(e, space, f.id)} title="Добавить"><${Icon} name="plus" /></button>`}
          onContext=${(e) => menu(e, [
            { label: 'Новая страница', action: () => newPage(space, f.id) },
            { label: 'Новая база данных', action: () => newDatabase(space, f.id) },
            { label: 'Новая вложенная папка', action: () => newFolder(space, f.id) }, '-',
            { label: 'Переименовать', action: () => setRenaming(f.id) },
            { label: 'Удалить', danger: true, action: () => remove('folder', f) }])}
          extra=${dropProps(f.id, space, f.id)} />
        ${exp ? children(space, f.id, depth + 1) : null}`; })}
      ${pages.map((p) => html`
        <${Row} key=${p.id} depth=${depth} selected=${isOn(route, 'page', p.id)} onOpen=${(e) => go({ type: 'page', id: p.id })}
          icon=${emoji(p.icon, 'file-text')} name=${html`<span class=${'name' + (p.title ? '' : ' empty')}>${S.title(p)}</span>`}
          onContext=${(e) => menu(e, [{ label: 'Открыть', action: () => go({ type: 'page', id: p.id }) }, { label: 'Удалить', danger: true, action: () => remove('page', p) }])}
          extra=${dragProps(p)} />`)}
      ${!folders.length && !pages.length ? html`<div class="tree-empty" style=${{ paddingLeft: depth * 14 + 36 + 'px' }}>Пусто</div>` : null}`;
  }

  const sectionRow = (type, icon, label, count) => html`
    <button class=${'side-row' + (isOn(route, type) ? ' on' : '')} onClick=${() => go({ type })}>
      <span class="ico"><${Icon} name=${icon} /></span><span class="grow ellipsis">${label}</span>
      ${count ? html`<span class="count">${count}</span>` : null}
    </button>`;

  const user = a.me?.user || {};
  const pro = isPro();
  const profileMenu = (e) => menu(e.currentTarget, [
    { header: user.email },
    { label: 'Профиль и аккаунт', icon: 'circle-user', action: () => go({ type: 'settings', id: 'profile' }) },
    { label: `Подписка · ${pro ? 'PRO' : 'FREE'}`, icon: 'zap', action: () => go({ type: 'pro' }) },
    { label: 'Настройки', icon: 'settings', action: () => go({ type: 'settings', id: 'general' }) },
    '-',
    { label: 'Выйти', icon: 'log-out', action: () => signOut() },
  ], { width: 260 });

  return html`<aside class=${'sidebar' + (mobileOpen ? ' open' : '')}>
    <div class="side-top">
      <button class="profile-btn" onClick=${profileMenu}>
        <${Avatar} name=${user.name} color=${db.settings['profile.color']} photo=${db.settings['profile.avatar']} size=${26} pro=${pro} />
        <div class="grow"><div class="ellipsis" style="font-weight:600">${user.name || user.email}</div>
          <div class="muted" style="font-size:11px">${pro ? 'Saturn Pro' : 'Бесплатный план'}</div></div>
        <${Icon} name="chevrons-up-down" style=${{ color: 'var(--faint)', fontSize: '11px' }} />
      </button>
      <div style="padding:10px 2px 0"><${SearchField} value=${query} onInput=${setQuery} placeholder="Поиск по страницам" /></div>
    </div>
    <div class="side-scroll">
      ${hits ? html`<div>
        <${Mono} style=${{ padding: '0 9px 6px' }}>${hits.length ? `Найдено: ${hits.length}` : 'Ничего не нашлось'}<//>
        ${hits.map((h) => html`<button class=${'hit' + (isOn(route, 'page', h.page.id) ? ' on' : '')} onClick=${() => go({ type: 'page', id: h.page.id })}>
          <div class="row" style="gap:6px">${h.page.icon ? html`<span>${h.page.icon}</span>` : null}<span class="ellipsis" style="font-weight:500;font-size:13px">${S.title(h.page)}</span></div>
          ${h.snippet ? html`<div class="muted" style="font-size:11.5px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${highlighted(h.snippet)}</div>` : null}
        </button>`)}
      </div>` : html`
        ${sectionRow('dashboard', 'layout-grid', 'Дашборд')}
        ${sectionRow('mail', 'mail', 'Почта', mail.unread())}
        ${sectionRow('calendar', 'calendar', 'Календарь')}
        ${sectionRow('news', 'newspaper', 'Новости')}
        ${sectionRow('apps', 'puzzle', 'Приложения')}
        ${sectionRow('mcp', 'waypoints', 'Saturn MCP')}
        <div class="side-head"><${Mono}>Пространства<//>
          <button class="icon-btn" title="Новое пространство" onClick=${() => setRenaming(S.createSpace('Новое пространство'))}><${Icon} name="plus" /></button></div>
        ${db.spaces.map((s) => { const exp = !collapsed.has(s.id); return html`
          <${Row} key=${s.id} depth=${0} expandable expanded=${exp} selected=${isOn(route, 'space', s.id)} dropKey=${s.id}
            onToggle=${() => toggle(s.id)} onOpen=${() => go({ type: 'space', id: s.id })} icon=${emoji(s.icon, 'layers')}
            name=${renaming === s.id ? html`<${Rename} value=${s.name} commit=${(v) => S.updateSpace(s.id, { name: v })} />` : html`<span class="name">${s.name}</span>`}
            trailing=${html`<button class="icon-btn" style="width:20px;height:20px;font-size:11px" onClick=${(e) => addMenu(e, s.id, null)} title="Добавить"><${Icon} name="plus" /></button>`}
            onContext=${(e) => menu(e, [
              { label: 'Новая страница', action: () => newPage(s.id, null) },
              { label: 'Новая база данных', action: () => newDatabase(s.id, null) },
              { label: 'Новая папка', action: () => newFolder(s.id, null) }, '-',
              { label: 'Переименовать', action: () => setRenaming(s.id) },
              { label: 'Удалить', danger: true, action: () => remove('space', s) }])}
            extra=${dropProps(s.id, s.id, null)} />
          ${exp ? children(s.id, null, 1) : null}`; })}
      `}
    </div>
    ${!pro ? html`<button class="pro-card" onClick=${() => go({ type: 'pro' })}>
      <${Moment}><div style="height:52px;display:flex;align-items:center;justify-content:center;font-family:var(--serif);font-size:17px">Saturn <em> Pro</em></div><//>
      <div class="row"><span class="grow">Синхронизация, ИИ и больше почты</span><${Icon} name="arrow-up-right" /></div>
    </button>` : null}
    <div class="side-bottom">
      <${MeetingControl} />
      <button class="side-row" onClick=${() => go({ type: 'settings', id: 'general' })}><span class="ico"><${Icon} name="settings" /></span>Настройки</button>
    </div>
  </aside>`;
}
