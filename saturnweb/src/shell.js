// Главное окно: сайдбар слева (прячется ⌘\), сверху — вкладки и пользователь, ниже — содержимое. Аналог UI/AppShell.swift.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { AppsView } from './apps.js';
import { CalendarView } from './calendar/view.js';
import { calendars } from './calendar/center.js';
import { CollectionView } from './collection.js';
import { DashboardView } from './dashboard.js';
import { mail, MailView } from './mail.js';
import { MeetingsView } from './meetingsview.js';
import { MCPView } from './mcp.js';
import { PageView } from './page.js';
import { ProView } from './pro.js';
import { openSettings } from './settings.js';
import { ProjectSettingsPage, SpaceSettingsPage } from './spacesettings.js';
import { Sidebar } from './sidebar.js';
import { TasksView } from './tasks.js';
import { PlanningView } from './planning.js';
import { UserButton } from './usermenu.js';
import { WhatsNewView } from './whatsnew.js';
import * as S from './store.js';
import { html, Icon, menu } from './ui.js';
import * as W from './workspace.js';

function label(route) {
  switch (route.type) {
    case 'space': { const s = S.space(route.id); return { icon: 'layers', emoji: s?.icon, title: s?.name || 'Пространство' }; }
    case 'folder': return { icon: 'folder', title: S.folder(route.id)?.name || 'Папка' };
    case 'page': { const p = S.page(route.id); return { icon: 'file-text', emoji: p?.icon, title: p ? S.title(p) : 'Страница' }; }
  }
  return { icon: 'house', title: 'Главная' };
}

function TabBar({ onMenu, sideHidden, onShowSide }) {
  S.useData();
  const w = W.useWorkspace();
  const [drop, setDrop] = useState(null);
  const sel = W.selectedTab();
  return html`<div class="tabbar">
    <button class="icon-btn menu-toggle" onClick=${onMenu} title="Меню"><${Icon} name="menu" /></button>
    <button class=${'icon-btn side-show' + (sideHidden ? ' on' : '')} onClick=${onShowSide} title="Показать сайдбар (⌘\\)" tabIndex=${sideHidden ? 0 : -1}><${Icon} name="panel-left" /></button>
    <div class="tabs">
    ${w.tabs.map((t) => { const l = label(t.route); return html`
      <div key=${t.id} class=${'tab' + (t.id === sel ? ' on' : '') + (drop === t.id ? ' drop' : '')} onClick=${() => W.select(t.id)}
        onAuxClick=${(e) => e.button === 1 && W.close(t.id)}
        draggable="true" onDragStart=${(e) => e.dataTransfer.setData('text/saturn-tab', t.id)}
        onDragOver=${(e) => { if (e.dataTransfer.types.includes('text/saturn-tab')) { e.preventDefault(); setDrop(t.id); } }}
        onDragLeave=${() => setDrop(null)} onDrop=${(e) => { setDrop(null); W.move(e.dataTransfer.getData('text/saturn-tab'), t.id); }}
        onContextMenu=${(e) => { e.preventDefault(); menu(e, [{ label: 'Закрыть', action: () => W.close(t.id) }, { label: 'Закрыть другие', action: () => W.closeOthers(t.id) }]); }}>
        ${l.emoji ? html`<span style="font-size:12px">${l.emoji}</span>` : html`<${Icon} name=${l.icon} style=${{ color: 'var(--muted)', fontSize: '12px' }} />`}
        <span class="t">${l.title}</span>
        <button class="x" onClick=${(e) => { e.stopPropagation(); W.close(t.id); }} title="Закрыть"><${Icon} name="x" /></button>
      </div>`; })}
    <button class="icon-btn" title="Новая вкладка" onClick=${() => W.open({ type: 'dashboard' })}><${Icon} name="plus" /></button>
    </div>
    <${UserButton} />
  </div>`;
}

function Content() {
  W.useWorkspace();
  const r = W.activeRoute();
  switch (r.type) {
    case 'space': return html`<${CollectionView} key=${r.id} space=${r.id} />`;
    case 'folder': {
      const f = S.folder(r.id);
      // Главная проекта — текстовая страница с сеткой виджетов, а не плитки папок.
      if (f?.type === 'project') {
        const home = S.homePageId(f.id);
        if (S.page(home)) return html`<${PageView} key=${home} id=${home} />`;
        queueMicrotask(() => S.homePage(f));
        return null;
      }
      return f ? html`<${CollectionView} key=${r.id} space=${f.spaceId} folder=${f.id} />` : html`<div class="empty-state">Папка удалена</div>`;
    }
    case 'page': return html`<${PageView} key=${r.id} id=${r.id} />`;
    case 'mail': return html`<${MailView} />`;
    case 'calendar': return html`<${CalendarView} />`;
    case 'meetings': return html`<${MeetingsView} id=${r.id} />`;
    case 'tasks': return html`<${TasksView} />`;
    case 'planning': return html`<${PlanningView} />`;
    case 'projectSettings': return html`<${ProjectSettingsPage} key=${r.id} id=${r.id} tab=${r.tab} />`;
    case 'spaceSettings': return html`<${SpaceSettingsPage} key=${r.id} id=${r.id} tab=${r.tab} />`;
    case 'apps': return html`<${AppsView} />`;
    case 'mcp': return html`<${MCPView} />`;
    case 'pro': return html`<${ProView} />`;
    case 'whatsNew': return html`<${WhatsNewView} focus=${r.id} />`;
  }
  return html`<${DashboardView} />`;
}

/** Настройки проекта и пространства занимают весь экран: без сайдбара и панели вкладок. */
const isSettingsRoute = (r) => r.type === 'projectSettings' || r.type === 'spaceSettings';

export function Shell({ onTheme }) {
  const w = W.useWorkspace();
  const [side, setSide] = useState(false);
  const [hidden, setHidden] = useState(() => localStorage.getItem('saturn.sidebar') === 'hidden');
  const hide = (v) => { setHidden(v); localStorage.setItem('saturn.sidebar', v ? 'hidden' : ''); };
  const fullscreen = isSettingsRoute(W.activeRoute());

  useEffect(() => {
    mail.start();
    calendars.start();
    return () => { mail.stop(); calendars.stop(); };
  }, []);

  useEffect(() => { if (w.settings) openSettings(w.settings, onTheme); }, [w.settings]);

  // Горячие клавиши вкладок: ⌘T, ⌘W (в браузере перехватить нельзя — ⌥W), ⌃Tab, ⌘K — поиск.
  useEffect(() => {
    const key = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.ctrlKey && e.key === 'Tab') { e.preventDefault(); W.selectNext(e.shiftKey ? -1 : 1); }
      else if (e.altKey && e.code === 'KeyW') { e.preventDefault(); W.closeActive(); }
      else if (e.altKey && e.code === 'KeyT') { e.preventDefault(); W.open({ type: 'dashboard' }); }
      else if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setSide(true); hide(false); setTimeout(() => document.querySelector('.sidebar .field input')?.focus(), 50); }
      else if (mod && e.key === '\\') { e.preventDefault(); setHidden((v) => { localStorage.setItem('saturn.sidebar', v ? '' : 'hidden'); return !v; }); }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  return html`<div class="shell">
    ${fullscreen ? html`<div class="content content-full"><${Content} /></div>` : html`
    <div class=${'nav' + (side ? ' open' : '')}>
      <${Sidebar} open=${side} collapsed=${hidden} onCollapse=${() => hide(true)} onNavigate=${() => setSide(false)} />
    </div>
    <div class="main" onClick=${() => side && setSide(false)}>
      <${TabBar} onMenu=${(e) => { e.stopPropagation(); setSide(!side); }} sideHidden=${hidden} onShowSide=${() => hide(false)} />
      <div class="content"><${Content} /></div>
    </div>`}
  </div>`;
}
