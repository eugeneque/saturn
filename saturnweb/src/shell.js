// Главное окно: сайдбар слева (прячется ⌘\), сверху — путь до текущего места, ниже — содержимое. Аналог UI/AppShell.swift.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { AppsView } from './apps.js';
import { CalendarView } from './calendar/view.js';
import { calendars } from './calendar/center.js';
import { CollectionView } from './collection.js';
import { mail, MailView } from './mail.js';
import { MeetingsView } from './meetingsview.js';
import { MCPView } from './mcp.js';
import { OverviewView } from './overview.js';
import { PageView } from './page.js';
import { ProView } from './pro.js';
import { SettingsPage } from './settings.js';
import { DesignView } from './design.js';
import { ProjectSettingsPage, SpaceSettingsPage } from './spacesettings.js';
import { newSpaceDialog, Sidebar } from './sidebar.js';
import { TasksView } from './tasks.js';
import { PlanningView } from './planning.js';
import { WikiArticle, WikiHome, WikiHub, wikiPath, wikiPlace, wikiTitle } from './wiki.js';
import { WhatsNewView } from './whatsnew.js';
import * as S from './store.js';
import { EmptyState, html, Icon } from './ui.js';
import * as W from './workspace.js';
import { enter } from './motion.js';

/** Где мы сейчас: цепочка «пространство → проект → раздел → папки → страница», звенья со ссылками. */
function crumbs(r) {
  const out = [];
  const spaceOf = (id) => { const sp = S.space(id); if (sp) out.push({ title: sp.name, emoji: sp.icon }); };
  const path = (folderId) => S.folderPath(folderId).forEach((f) => out.push({ title: f.name, icon: f.type === 'project' ? 'kanban' : 'folder', route: { type: 'folder', id: f.id } }));
  const project = (id) => { const p = S.folder(id); if (!p) return null; spaceOf(p.spaceId); out.push({ title: p.name, icon: 'kanban', route: { type: 'folder', id: p.id } }); return p; };
  switch (r.type) {
    case 'space': spaceOf(r.id); out.push({ title: 'Документация', icon: 'book-open' }); break;
    case 'folder': { const f = S.folder(r.id); if (f) { spaceOf(f.spaceId); path(f.id); if (f.type !== 'project') out[out.length - 1].route = null; else out.push({ title: 'Обзор' }); out[out.length - 1].route = null; } break; }
    case 'tasks': project(r.id) && out.push({ title: 'Задачи', icon: 'list-checks' }); break;
    case 'planning': project(r.id) && out.push({ title: 'Планирование', icon: 'chart-gantt' }); break;
    case 'docs': { const f = S.folder(r.id); if (f) { project(f.id); out.push({ title: 'Документация', icon: 'book-open' }); } break; }
    case 'wikis': case 'wiki': case 'wikiPage': {
      // Wiki — отдельный раздел проекта или пространства: «… → Wiki → вики → разделы → статья».
      const pg = r.type === 'wikiPage' ? S.wikiPage(r.id) : null;
      const w = r.type === 'wiki' ? S.wiki(r.id) : pg ? S.wiki(pg.wikiId) : null;
      const placeId = r.type === 'wikis' ? r.id : w ? w.projectId || w.spaceId : null;
      if (placeId && S.folder(placeId)) project(placeId); else if (placeId) spaceOf(placeId);
      out.push({ title: 'Wiki', icon: 'library', route: placeId ? { type: 'wikis', id: placeId } : null });
      if (w) out.push({ title: w.name, emoji: w.icon, route: { type: 'wiki', id: w.id } });
      if (pg) { wikiPath(pg).forEach((x) => out.push({ title: wikiTitle(x), emoji: x.icon, route: { type: 'wikiPage', id: x.id } })); out.push({ title: wikiTitle(pg), emoji: pg.icon }); }
      if (!placeId) out.push({ title: 'Недоступно' });
      break;
    }
    case 'page': {
      const p = S.page(r.id);
      if (p) { spaceOf(p.spaceId); if (p.folderId) path(p.folderId); out.push({ title: S.title(p), emoji: p.icon, icon: 'file-text' }); }
      else out.push({ title: 'Страница', icon: 'file-text' });
      break;
    }
    case 'mail': out.push({ title: 'Почта', icon: 'mail' }); break;
    case 'calendar': out.push({ title: 'Календарь', icon: 'calendar' }); break;
    case 'meetings': out.push({ title: 'Записи', icon: 'audio-lines' }); break;
    case 'apps': out.push({ title: 'Приложения', icon: 'puzzle' }); break;
    case 'mcp': out.push({ title: 'Artifact MCP', icon: 'waypoints' }); break;
    case 'pro': out.push({ title: 'Artifact Pro', icon: 'sparkles' }); break;
    case 'whatsNew': out.push({ title: 'Что нового?', icon: 'gift' }); break;
    case 'design': out.push({ title: 'Дизайн-система', icon: 'palette' }); break;
    default: { const sp = S.activeSpace(); if (sp) out.push({ title: sp.name, emoji: sp.icon }); out.push({ title: 'Обзор', icon: 'layout-grid' }); }
  }
  return out;
}

/** Верхняя панель: кнопка сайдбара и путь до текущего места. */
function TopBar({ onMenu, sideHidden, onToggleSide }) {
  S.useData();
  W.useWorkspace();
  const route = W.activeRoute();
  const trail = crumbs(route);
  return html`<div class="topbar">
    <button class="icon-btn menu-toggle" onClick=${onMenu} title="Меню"><${Icon} name="menu" /></button>
    ${sideHidden ? html`<button class="icon-btn side-toggle" onClick=${onToggleSide} title="Показать сайдбар (⌘\\)" aria-label="Показать сайдбар"><${Icon} name="panel-left" /></button>` : null}
    <nav class="crumbs" aria-label="Где вы находитесь">
      ${trail.map((c, i) => html`${i ? html`<${Icon} name="chevron-right" class="crumb-sep" />` : null}
        ${c.route && i < trail.length - 1
          ? html`<button class="crumb link" onClick=${() => W.open(c.route)}>${c.emoji ? html`<span>${c.emoji}</span>` : null}<span class="ellipsis">${c.title}</span></button>`
          : html`<span class=${'crumb' + (i === trail.length - 1 ? ' last' : '')}>${c.emoji ? html`<span>${c.emoji}</span>` : null}<span class="ellipsis">${c.title}</span></span>`}`)}
    </nav>
    <span class="grow"></span>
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
    case 'docs': {
      const f = S.folder(r.id);
      return f ? html`<${CollectionView} key=${r.id} space=${f.spaceId} folder=${f.id} docs />` : html`<div class="empty-state">Проект недоступен</div>`;
    }
    case 'page': return html`<${PageView} key=${r.id} id=${r.id} />`;
    case 'wikis': return html`<${WikiHub} key=${r.id} id=${r.id} />`;
    case 'wiki': return html`<${WikiHome} key=${r.id} id=${r.id} />`;
    case 'wikiPage': return html`<${WikiArticle} key=${r.id} id=${r.id} tab=${r.tab} />`;
    case 'mail': return html`<${MailView} />`;
    case 'calendar': return html`<${CalendarView} />`;
    // Старые ссылки «Встречи → запись» (#/meetings/<id>) открывают страницу записи.
    case 'meetings': return r.id && S.page(r.id) ? html`<${PageView} key=${r.id} id=${r.id} />` : html`<${MeetingsView} />`;
    case 'tasks': return html`<${TasksView} />`;
    case 'planning': return html`<${PlanningView} />`;
    case 'projectSettings': return html`<${ProjectSettingsPage} key=${r.id} id=${r.id} tab=${r.tab} />`;
    case 'spaceSettings': return html`<${SpaceSettingsPage} key=${r.id} id=${r.id} tab=${r.tab} />`;
    case 'apps': return html`<${AppsView} />`;
    case 'mcp': return html`<${MCPView} />`;
    case 'pro': return html`<${ProView} />`;
    case 'whatsNew': return html`<${WhatsNewView} focus=${r.id} />`;
    case 'settings': return html`<${SettingsPage} section=${r.id} />`;
    case 'design': return html`<${DesignView} />`;
  }
  return html`<${Overview} />`;
}

/** «Обзор» пространства: живой фон, приветствие с капсулой и виджеты (Widget Polygon). Пространства ещё нет — предложение создать. */
function Overview() {
  S.useData();
  const sp = S.activeSpace();
  if (sp) return html`<${OverviewView} key=${sp.id} sp=${sp} />`;
  return html`<${EmptyState} icon="layers" title="Здесь пока пусто"
    action=${html`<button class="btn primary" onClick=${() => newSpaceDialog((id) => { S.setActiveSpace(id); W.open({ type: 'dashboard' }); })}>Создать пространство</button>`}>
    Пространство объединяет проекты, документацию и wiki.<//>`;
}
/** «Обзор» — свой экран во всю высоту, без верхней панели с путём. */
const isOverview = (r) => !['space', 'folder', 'docs', 'page', 'wikis', 'wiki', 'wikiPage', 'mail', 'calendar', 'meetings', 'tasks', 'planning',
  'projectSettings', 'spaceSettings', 'apps', 'mcp', 'pro', 'whatsNew', 'settings', 'design'].includes(r.type) && !!S.activeSpace();

/** Настройки проекта и пространства занимают весь экран: без сайдбара и панели вкладок. */
const isSettingsRoute = (r) => r.type === 'projectSettings' || r.type === 'spaceSettings' || r.type === 'settings';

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

  useEffect(() => { addEventListener('saturn:theme', onTheme); return () => removeEventListener('saturn:theme', onTheme); }, [onTheme]);
  const active = W.activeRoute();
  // Экран проявляется при переходе на другой экран. Переключение раздела внутри настроек — нет:
  // меню остаётся на месте, а содержимое раздела анимируют сами страницы настроек.
  const lastRoute = useRef(null);
  useEffect(() => {
    const prev = lastRoute.current;
    lastRoute.current = active;
    if (prev && prev.type === active.type && isSettingsRoute(active)) return;
    const frame = requestAnimationFrame(() => enter(document.querySelector('.content > *'), 'fade'));
    return () => cancelAnimationFrame(frame);
  }, [active.type, active.id]);

  // Горячие клавиши: ⌘. — настройки, ⌘\ — показать или скрыть сайдбар.
  useEffect(() => {
    const key = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === '.') { e.preventDefault(); W.activeRoute().type === 'settings' ? W.closeSettings() : W.open({ type: 'settings', id: 'general' }); }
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
      ${isOverview(W.activeRoute()) ? html`<div class="ov-float">
          <button class="icon-btn menu-toggle" onClick=${(e) => { e.stopPropagation(); setSide(!side); }} title="Меню"><${Icon} name="menu" /></button>
          ${hidden ? html`<button class="icon-btn" onClick=${() => hide(false)} title="Показать сайдбар (⌘\\)" aria-label="Показать сайдбар"><${Icon} name="panel-left" /></button>` : null}</div>`
        : html`<${TopBar} onMenu=${(e) => { e.stopPropagation(); setSide(!side); }} sideHidden=${hidden} onToggleSide=${() => hide(!hidden)} />`}
      <div class="content"><${Content} /></div>
    </div>`}
  </div>`;
}
