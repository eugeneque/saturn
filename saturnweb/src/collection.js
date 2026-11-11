// Пространство или папка: карточки вложенных папок и таблица страниц — как UI/CollectionView.swift.
import { DATABASE } from './seed.js';
import { newProjectDialog, removeFolder, spaceSettings } from './spacesettings.js';
import * as S from './store.js';
import { html, Icon, Mono, promptBox, relative, SectionHead } from './ui.js';
import { open } from './workspace.js';

const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };

/** Папка — силуэт с язычком и листами внутри, на корешке — значки страниц. */
function FolderCard({ f }) {
  const count = S.pageCount(f.id);
  const icons = S.pagesIn(f.spaceId, f.id).map((p) => p.icon).filter(Boolean).slice(0, 4);
  return html`<button class="page-card folder-card" style="padding:0;overflow:hidden;min-height:150px" onClick=${() => open({ type: 'folder', id: f.id })}>
    <svg viewBox="0 0 200 92" style="width:100%;display:block" preserveAspectRatio="xMidYMid meet">
      <defs><linearGradient id=${`folder-front-${f.id}`} x2="0" y2="1">
        <stop stop-color="var(--muted)" stop-opacity=".85"/>
        <stop offset="1" stop-color="var(--muted)" stop-opacity=".7"/>
      </linearGradient></defs>
      <path d="M10 8 h50 l10 10 h120 a6 6 0 0 1 6 6 v68 h-192 v-78 a6 6 0 0 1 6-6z" fill="color-mix(in srgb, var(--muted) 25%, var(--bg))"/>
      ${Array.from({ length: Math.min(count, 3) }, (_, i) => html`<g class="folder-sheet" style=${`--sheet-angle:${(i - 1) * 5}deg;transform-origin:${50 + i * 22}px 58px`}>
        <rect x=${24 + i * 22} y="22" width="53" height="60" rx="4" fill="var(--surface)" stroke="var(--line)"/>
      </g>`)}
      <rect x="4" y="38" width="192" height="54" rx="7" fill=${`url(#folder-front-${f.id})`}/>
    </svg>
    <div style="padding:10px 14px 12px">
      <div class="row"><span class="ti grow ellipsis">${f.name}</span>${f.type === 'project' && f.code ? html`<span class="proj-code">${f.code}</span>` : html`<span>${icons.join('')}</span>`}</div>
      <div class="muted small">${count} ${plural(count, 'страница', 'страницы', 'страниц')}${f.type === 'project' ? ` · ${openTasks(f.id)} ${plural(openTasks(f.id), 'задача', 'задачи', 'задач')} в работе` : ''}</div>
    </div>
  </button>`;
}

const openTasks = (projectId) => S.db.tasks.filter((t) => t.projectId === projectId && !t.done).length;

export function CollectionView({ space, folder }) {
  S.useData();
  const s = S.space(space);
  const f = folder && S.folder(folder);
  if (!s) return html`<div class="empty-state">Пространство удалено</div>`;
  const title = f ? f.name : s.name;
  const crumbs = [s.name, ...S.folderPath(folder).slice(0, -1).map((x) => x.name)].join(' / ');
  const isProject = f?.type === 'project';
  const owner = S.isSpaceOwner(s);
  const projects = f ? [] : S.projects(space);
  const folders = S.foldersIn(space, folder ?? null).filter((x) => f || x.type !== 'project');
  const pages = S.pagesIn(space, folder ?? null).sort((a, b) => b.updated - a.updated);

  const rename = async () => {
    const v = await promptBox('Переименовать', title);
    if (!v) return;
    if (f) S.renameFolder(f.id, v); else S.updateSpace(s.id, { name: v });
  };

  return html`<div class="scroll"><div class="section">
    <${SectionHead} label=${isProject ? `Проект${f.code ? ' · ' + f.code : ''}` : f ? crumbs : S.spaceType(s) === 'team' ? 'Общее пространство' : 'Личное пространство'} title=${(f || s.iconImage ? '' : s.icon ? s.icon + ' ' : '') + title}>
      ${!f ? html`<button class="btn" onClick=${() => spaceSettings(s.id)}><${Icon} name="settings" /> ${owner ? 'Настройки' : 'О пространстве'}</button>` : null}
      ${isProject ? html`<button class="btn" onClick=${() => { S.setSetting('tasks.project', f.id); open({ type: 'tasks' }); }}><${Icon} name="list-checks" /> Задачи · ${openTasks(f.id)}</button>` : null}
      ${f && (!isProject || owner) ? html`<button class="btn" onClick=${rename}><${Icon} name="pencil" /> Переименовать</button>` : null}
      ${f && (!isProject || owner) ? html`<button class="btn" title="Удалить" onClick=${async () => { if (await removeFolder(f)) open({ type: f.parentId ? 'folder' : 'space', id: f.parentId || s.id }); }}><${Icon} name="trash-2" /></button>` : null}
      ${!f && owner ? html`<button class="btn" onClick=${() => newProjectDialog(s.id, (id) => open({ type: 'folder', id }))}><${Icon} name="kanban" /> Проект</button>` : null}
      <button class="btn" onClick=${() => S.createFolder(space, folder ?? null)}><${Icon} name="folder-plus" /> Папка</button>
      <button class="btn" onClick=${() => open({ type: 'page', id: S.createPage(space, folder ?? null, 'Новая база', DATABASE) })}><${Icon} name="table" /> База</button>
      <button class="btn primary" onClick=${() => open({ type: 'page', id: S.createPage(space, folder ?? null) })}><${Icon} name="plus" /> Новая страница</button>
    <//>
    ${projects.length ? html`<div class="serif" style="font-size:22px;margin-bottom:12px">Проекты</div>
      <div class="grid-cards folder-grid" style="margin-bottom:30px">${projects.map((x) => html`<${FolderCard} key=${x.id} f=${x} />`)}</div>` : null}
    ${folders.length ? html`<div class="serif" style="font-size:22px;margin-bottom:12px">Папки</div>
      <div class="grid-cards folder-grid" style="margin-bottom:30px">${folders.map((x) => html`<${FolderCard} key=${x.id} f=${x} />`)}</div>` : null}
    <div class="serif" style="font-size:22px;margin-bottom:12px">Страницы</div>
    ${pages.length ? html`<div class="set-group">
      <div class="set-row" style="padding:8px 14px"><${Mono} style=${{ flex: 1 }}>Название<//><${Mono} style=${{ width: '200px' }}>Где<//><${Mono} style=${{ width: '150px' }}>Изменена<//></div>
      ${pages.map((p) => html`<div class="set-row" style="cursor:pointer" onClick=${() => open({ type: 'page', id: p.id })}
        draggable="true" onDragStart=${(e) => e.dataTransfer.setData('text/saturn-page', p.id)}>
        <span class="grow row">${p.icon ? html`<span>${p.icon}</span>` : html`<${Icon} name="file-text" style=${{ color: 'var(--muted)' }} />`}<span class="ellipsis" style="font-weight:500">${S.title(p)}</span></span>
        <span class="muted ellipsis" style="width:200px">${[s.name, ...S.folderPath(p.folderId).map((x) => x.name)].join(' / ')}</span>
        <span class="muted" style="width:150px">${relative(p.updated)}</span>
      </div>`)}
    </div>` : html`<div class="card" style="text-align:center;padding:40px">
      <div class="serif" style="font-size:22px">Здесь пока <em>тихо</em></div>
      <div class="muted" style="margin-top:6px">Создайте первую страницу — она откроется во вкладке.</div></div>`}
  </div></div>`;
}
