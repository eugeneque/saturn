// Настройки пространства. Создатель — его администратор: название и иконка (эмодзи или свой SVG), участники
// и их доступ к проектам, проекты с кодами задач, запреты для Saturn MCP (всё пространство, проекты, страницы),
// удаление проектов и самого пространства. Участник видит то же только для чтения и может выйти.
// Здесь же — диалог нового проекта (с вариантами кода задач) и удаление папки с предупреждением.
import { useEffect, useState } from '../vendor/preact-htm.js';
import * as S from './store.js';
import { confirmBox, html, Icon, modal, pickFile, toast, Toggle } from './ui.js';
import { ProjectTile } from './project-tile.js';
import { open, prune } from './workspace.js';

const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };
const SVG_LIMIT = 64 * 1024;

/** Иконка пространства: свой SVG (как картинка — скрипты внутри не выполняются), эмодзи или значок по типу. */
export function SpaceIcon({ s, size = 22 }) {
  const box = { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.62) + 'px' };
  if (s?.iconImage) return html`<span class="space-ico" style=${box}><img src=${s.iconImage} alt="" /></span>`;
  if (s?.icon) return html`<span class="space-ico" style=${box}>${s.icon}</span>`;
  return html`<span class="space-ico plain" style=${box}><${Icon} name=${S.spaceType(s) === 'team' ? 'users' : 'lock-keyhole'} /></span>`;
}

// MARK: - Удаление папки или проекта

/** Спрашивает, что именно пропадёт вместе с папкой (страницы, вложенные папки, задачи проекта), и удаляет. */
export async function removeFolder(f) {
  const ids = [f.id];
  for (let i = 0; i < ids.length; i++) for (const x of S.db.folders) if (x.parentId === ids[i]) ids.push(x.id);
  const pages = S.db.pages.filter((p) => ids.includes(p.folderId)).length;
  const folders = ids.length - 1;
  const tasks = f.type === 'project' ? S.db.tasks.filter((t) => t.projectId === f.id).length : 0;
  const parts = [
    pages ? `${pages} ${plural(pages, 'страница', 'страницы', 'страниц')}` : '',
    folders ? `${folders} ${plural(folders, 'вложенная папка', 'вложенные папки', 'вложенных папок')}` : '',
    tasks ? `у ${tasks} ${plural(tasks, 'задачи', 'задач', 'задач')} пропадёт проект` : '',
  ].filter(Boolean);
  const what = f.type === 'project' ? 'проект' : 'папку';
  const message = parts.length
    ? `Вместе с ней будут удалены: ${parts.join(', ')}. Восстановить их будет нельзя.`
    : 'Папка пустая.';
  if (!await confirmBox(`Удалить ${what} «${f.name}»?`, message, { ok: pages ? `Удалить вместе со страницами` : 'Удалить' })) return false;
  if (tasks) S.db.tasks.filter((t) => t.projectId === f.id).forEach((t) => S.updateTask(t.id, { projectId: null }));
  S.deleteFolder(f.id);
  prune((r) => r.type === 'folder' ? !!S.folder(r.id) : r.type === 'page' ? !!S.page(r.id) : true);
  return true;
}

// MARK: - Новый проект

/** Поле кода задач: подсказки по названию, проверка формата и занятости. */
function CodeField({ spaceId, name, value, onChange, exceptId }) {
  const options = S.suggestCodes(name, spaceId, exceptId);
  const taken = S.projects(spaceId).some((p) => p.id !== exceptId && String(p.code || '').toUpperCase() === value);
  const bad = value && !/^[A-Z][A-Z0-9]{1,4}$/.test(value);
  return html`<div class="code-field">
    <label class="code-input"><input class="input mono" value=${value} maxLength="5" placeholder="KOD" aria-label="Код задач"
      onInput=${(e) => onChange(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5))} />
      <span class="code-sample">${value || 'KOD'}-1</span></label>
    ${options.length ? html`<div class="code-options"><span class="faint">Варианты:</span>${options.map((c) => html`<button type="button" key=${c} class=${'code-chip' + (c === value ? ' on' : '')} onClick=${() => onChange(c)}>${c}</button>`)}</div>` : null}
    ${bad ? html`<div class="field-error">2–5 латинских букв и цифр, начиная с буквы</div>` : taken ? html`<div class="field-error">Такой код уже есть в этом пространстве</div>` : null}
  </div>`;
}
const codeOk = (spaceId, code, exceptId) => /^[A-Z][A-Z0-9]{1,4}$/.test(code) && !S.projects(spaceId).some((p) => p.id !== exceptId && String(p.code || '').toUpperCase() === code);

function NewProject({ spaceId, close, onCreated }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [touched, setTouched] = useState(false);
  // Пока код не трогали руками — он следует за названием.
  const auto = S.suggestCodes(name, spaceId)[0] || '';
  const value = touched ? code : auto;
  const ok = name.trim() && codeOk(spaceId, value);
  const submit = (e) => { e.preventDefault(); if (!ok) return; const id = S.createProject(spaceId, name.trim(), value); close(); onCreated?.(id); };
  return html`<form onSubmit=${submit}>
    <div class="modal-head"><div style="font-weight:600;font-size:15px">Новый проект</div>
      <div class="muted" style="font-size:12.5px;margin-top:4px">Проект — своя структура папок и страниц, а у его задач — уникальные ключи.</div></div>
    <div class="modal-body col" style="gap:14px">
      <label class="col" style="gap:6px"><span class="drawer-label">Название</span>
        <input class="input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder="Например, «Синетрон»" autofocus /></label>
      <div class="col" style="gap:6px"><span class="drawer-label">Код задач</span>
        <${CodeField} spaceId=${spaceId} name=${name} value=${value} onChange=${(v) => { setTouched(true); setCode(v); }} /></div>
    </div>
    <div class="modal-foot"><button type="button" class="btn" onClick=${close}>Отмена</button><button class="btn primary" disabled=${!ok}>Создать проект</button></div>
  </form>`;
}
export const newProjectDialog = (spaceId, onCreated) => modal((close) => html`<${NewProject} spaceId=${spaceId} close=${close} onCreated=${onCreated} />`);

// MARK: - Настройки пространства

const TABS = [['general', 'Общие', 'settings'], ['members', 'Участники', 'users'], ['projects', 'Проекты', 'kanban'], ['mcp', 'Saturn MCP', 'waypoints']];

function General({ s, owner, close }) {
  const [name, setName] = useState(s.name);
  const commit = () => { const v = name.trim(); if (v && v !== s.name) S.updateSpace(s.id, { name: v }); };
  const uploadSvg = async () => {
    const file = await pickFile('.svg,image/svg+xml');
    if (!file) return;
    if (file.size > SVG_LIMIT) return toast('SVG больше 64 КБ — упростите файл', true);
    const text = await file.text();
    if (!/<svg[\s>]/i.test(text)) return toast('Это не SVG-файл', true);
    // Хранится data-URI и показывается через <img>: скрипты и внешние ссылки внутри SVG браузер так не исполняет.
    S.updateSpace(s.id, { iconImage: 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))) });
  };
  const removeSpace = async () => {
    const pages = S.db.pages.filter((p) => p.spaceId === s.id).length;
    if (!await confirmBox(`Удалить пространство «${s.name}»?`, `Будут удалены все проекты, папки и ${pages} ${plural(pages, 'страница', 'страницы', 'страниц')}. Участники потеряют доступ. Восстановить нельзя.`)) return;
    S.deleteSpace(s.id);
    close();
    open({ type: 'dashboard' });
  };
  const leave = async () => {
    if (!await confirmBox(`Покинуть «${s.name}»?`, 'Вернуться можно будет только по новому приглашению.', { ok: 'Покинуть' })) return;
    try { await S.leaveSpace(s.id); close(); open({ type: 'dashboard' }); } catch (e) { toast(e.message, true); }
  };
  return html`<div class="col" style="gap:18px">
    <div class="row" style="gap:14px;align-items:center">
      <${SpaceIcon} s=${s} size=${56} />
      <div class="col grow" style="gap:6px">
        <input class="input" value=${name} disabled=${!owner} onInput=${(e) => setName(e.target.value)} onBlur=${commit}
          onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} aria-label="Название пространства" />
        <span class="muted small">${S.spaceType(s) === 'team' ? 'Общее пространство: участники видят открытые им проекты' : 'Личное пространство: доступ только у вас'}</span>
      </div>
    </div>
    ${owner ? html`<div class="col" style="gap:8px">
      <span class="drawer-label">Иконка</span>
      <div class="space-icon-pick">${['🪐', '💼', '🏠', '🚀', '📚', '🎯', '🌿', '🧪', '🎨', '🛠️'].map((i) => html`<button type="button" key=${i} class=${'space-icon' + (s.icon === i && !s.iconImage ? ' on' : '')} onClick=${() => S.updateSpace(s.id, { icon: i, iconImage: '' })}>${i}</button>`)}</div>
      <div class="row" style="gap:8px"><button class="btn" onClick=${uploadSvg}><${Icon} name="upload" /> Загрузить SVG</button>
        ${s.iconImage ? html`<button class="btn" onClick=${() => S.updateSpace(s.id, { iconImage: '' })}>Убрать SVG</button>` : null}</div>
    </div>` : null}
    ${owner && S.spaceType(s) !== 'team' ? html`<div class="set-group"><div class="set-row"><div class="grow"><div>Сделать общим</div><div>Появятся участники, приглашения и доступы к проектам</div></div>
      <button class="btn" onClick=${() => S.updateSpace(s.id, { type: 'team' })}>Сделать общим</button></div></div>` : null}
    <div class="set-group danger-zone"><div class="set-row"><div class="grow"><div>${owner ? 'Удалить пространство' : 'Покинуть пространство'}</div>
      <div>${owner ? 'Все проекты, папки и страницы будут удалены' : 'Вы потеряете доступ к его проектам и страницам'}</div></div>
      <button class="btn danger-ghost" onClick=${owner ? removeSpace : leave}>${owner ? 'Удалить' : 'Покинуть'}</button></div></div>
  </div>`;
}

/** Выбор доступа: всё пространство или отмеченные проекты. */
function AccessPicker({ spaceId, value, onChange }) {
  const projects = S.projects(spaceId);
  const all = value == null;
  const toggle = (id) => { const set = new Set(value || []); set.has(id) ? set.delete(id) : set.add(id); onChange([...set]); };
  return html`<div class="access-pick">
    <div class="seg"><button type="button" class=${all ? 'on' : ''} onClick=${() => onChange(null)}>Всё пространство</button>
      <button type="button" class=${!all ? 'on' : ''} disabled=${!projects.length} onClick=${() => onChange(value || [])}>Выбранные проекты</button></div>
    ${!all ? html`<div class="access-list">${projects.map((p) => html`<label key=${p.id} class="access-row">
      <input type="checkbox" checked=${value.includes(p.id)} onChange=${() => toggle(p.id)} />
      <${Icon} name="kanban" /><span class="grow ellipsis">${p.name}</span>${p.code ? html`<span class="proj-code">${p.code}</span>` : null}</label>`)}
      ${!value.length ? html`<div class="field-error">Отметьте хотя бы один проект</div>` : null}</div>` : null}
  </div>`;
}

function Members({ s, owner }) {
  const [data, setData] = useState(null);
  const [email, setEmail] = useState('');
  const [access, setAccess] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => (owner ? S.spaceAccess(s.id).then(setData).catch((e) => toast(e.message, true)) : null);
  useEffect(() => { load(); }, [s.id]);
  const projectNames = (ids) => ids.map((id) => S.folder(id)?.name).filter(Boolean).join(', ') || 'нет проектов';

  if (!owner) {
    const list = S.db.members[s.id] || [];
    return html`<div class="col" style="gap:10px"><div class="muted small">Участников приглашает создатель пространства.</div>
      <div class="set-group">${list.map((m) => html`<div class="set-row"><div class="grow"><div>${m.name || m.email}</div><div>${m.email}</div></div></div>`)}</div>
      ${s.projects ? html`<div class="muted small">Вам открыты проекты: ${projectNames(s.projects)}</div>` : null}</div>`;
  }
  if (S.spaceType(s) !== 'team') return html`<div class="muted">Это личное пространство. Сделайте его общим на вкладке «Общие», чтобы приглашать людей.</div>`;

  const invite = async (e) => {
    e.preventDefault();
    if (!email.trim() || (access && !access.length)) return;
    setBusy(true);
    try { await S.inviteToSpace(s.id, email.trim(), access); setEmail(''); toast('Приглашение отправлено'); await load(); await S.reload(); }
    catch (err) { toast(err.message, true); }
    setBusy(false);
  };
  const change = async (m, projects) => {
    if (projects && !projects.length) { setData({ ...data, members: data.members.map((x) => (x.id === m.id ? { ...x, projects } : x)) }); return; }
    try { await S.setMemberAccess(s.id, m.id, projects); await load(); } catch (e) { toast(e.message, true); }
  };
  const kick = async (m) => {
    if (!await confirmBox(`Исключить ${m.name || m.email}?`, 'Человек потеряет доступ ко всем проектам и страницам пространства.', { ok: 'Исключить' })) return;
    try { await S.removeMember(s.id, m.id); await load(); await S.reload(); } catch (e) { toast(e.message, true); }
  };

  return html`<div class="col" style="gap:16px">
    <form class="invite-box" onSubmit=${invite}>
      <div class="row" style="gap:8px"><input class="input grow" type="email" value=${email} onInput=${(e) => setEmail(e.target.value)} placeholder="Почта коллеги" />
        <button class="btn primary" disabled=${busy || !email.trim() || (access && !access.length)}>Пригласить</button></div>
      <${AccessPicker} spaceId=${s.id} value=${access} onChange=${setAccess} />
    </form>
    ${!data ? html`<div class="muted">Загрузка…</div>` : html`
      <div class="set-group">
        <div class="set-row"><div class="grow"><div>${data.owner.name || data.owner.email} <span class="faint">· вы</span></div><div>Создатель — доступ ко всему</div></div></div>
        ${data.members.map((m) => html`<div key=${m.id} class="set-row member-row"><div class="grow col" style="gap:8px">
            <div class="row"><div class="grow"><div>${m.name || m.email}</div><div>${m.email}</div></div>
              <button class="btn small danger-ghost" onClick=${() => kick(m)}>Исключить</button></div>
            <${AccessPicker} spaceId=${s.id} value=${m.projects} onChange=${(v) => change(m, v)} />
          </div></div>`)}
        ${!data.members.length ? html`<div class="set-row"><div class="muted">Пока никого — пригласите коллег по почте.</div></div>` : null}
      </div>
      ${data.invites.length ? html`<div class="drawer-label">Ждут ответа</div><div class="set-group">${data.invites.map((i) => html`<div key=${i.id} class="set-row">
        <div class="grow"><div>${i.email}</div><div>${i.projects ? `Проекты: ${projectNames(i.projects)}` : 'Всё пространство'}</div></div>
        <button class="btn small" onClick=${async () => { await S.cancelInvite(s.id, i.id).catch((e) => toast(e.message, true)); load(); }}>Отозвать</button></div>`)}</div>` : null}`}
  </div>`;
}

function ProjectFields({ p, owner }) {
  const [code, setCode] = useState(p.code || '');
  const [name, setName] = useState(p.name);
  const pages = S.pagesOfProject(p.id).length;
  const tasks = S.db.tasks.filter((t) => t.projectId === p.id).length;
  const saveCode = async () => {
    if (code === (p.code || '')) return;
    if (!codeOk(p.spaceId, code, p.id)) { toast('Код: 2–5 латинских букв и цифр, не занятый другим проектом', true); setCode(p.code || ''); return; }
    if (tasks && !await confirmBox('Сменить код задач?', `Ключи ${tasks} ${plural(tasks, 'задачи', 'задач', 'задач')} изменятся: ${p.code || '—'}-1 → ${code}-1. Старые упоминания на страницах перестанут находить задачи.`, { ok: 'Сменить', danger: false })) { setCode(p.code || ''); return; }
    S.updateFolder(p.id, { code });
  };
  return html`<div class="set-row project-row">
    <${ProjectTile} p=${p} size=${32} />
    <div class="grow col" style="gap:4px;min-width:0">
      <input class="input" value=${name} disabled=${!owner} onInput=${(e) => setName(e.target.value)} onBlur=${() => { const v = name.trim(); if (v && v !== p.name) S.renameFolder(p.id, v); else if (!v) setName(p.name); }} aria-label="Название проекта" />
      <span class="muted small">${pages} ${plural(pages, 'страница', 'страницы', 'страниц')} · ${tasks} ${plural(tasks, 'задача', 'задачи', 'задач')}</span>
    </div>
    <input class="input mono code-mini" value=${code} maxLength="5" disabled=${!owner} aria-label="Код задач"
      onInput=${(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5))} onBlur=${saveCode} onKeyDown=${(e) => { if (e.key === 'Enter') e.target.blur(); }} />
  </div>`;
}

function ProjectRow({ p, owner }) {
  const pages = S.pagesOfProject(p.id).length;
  const tasks = S.db.tasks.filter((t) => t.projectId === p.id).length;
  return html`<div class="set-row project-list-row">
    <button class="project-settings-link" onClick=${() => projectSettings(p.id)} aria-label=${`Настройки проекта «${p.name}»`}>
      <${ProjectTile} p=${p} size=${32} />
      <span class="grow col" style="gap:4px;min-width:0"><span class="ellipsis">${p.name}</span>
        <span class="muted small">${pages} ${plural(pages, 'страница', 'страницы', 'страниц')} · ${tasks} ${plural(tasks, 'задача', 'задачи', 'задач')}</span></span>
      ${p.code ? html`<span class="proj-code">${p.code}</span>` : null}
    </button>
    ${owner ? html`<button class="icon-btn" title="Удалить проект" onClick=${() => removeFolder(p)}><${Icon} name="trash-2" /></button>` : null}
  </div>`;
}

function ProjectSettings({ id, close }) {
  S.useData();
  const p = S.folder(id);
  if (!p || p.type !== 'project') return html`<div class="modal-body">Проект удалён<button class="btn" onClick=${close}>Закрыть</button></div>`;
  const s = S.space(p.spaceId), owner = S.isSpaceOwner(s);
  const uploadSvg = async () => {
    try {
      const file = await pickFile('.svg,image/svg+xml');
      if (!file) return;
      if (file.size > SVG_LIMIT) return toast('SVG больше 64 КБ — упростите файл', true);
      const text = await file.text();
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') return toast('Это не SVG-файл', true);
      S.updateFolder(id, { icon: '', iconImage: 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))) });
    } catch (e) { toast('Не удалось загрузить SVG: ' + e.message, true); }
  };
  return html`<div class="project-settings">
    <div class="modal-head row" style="gap:10px"><${ProjectTile} p=${p} size=${28} />
      <div class="grow col" style="min-width:0"><strong>Настройки проекта</strong><span class="muted small ellipsis">${p.name} · ${s?.name || ''}</span></div>
      <button class="icon-btn" title="Закрыть" onClick=${close}><${Icon} name="x" /></button></div>
    <div class="modal-body col" style="gap:18px">
      <div class="drawer-label">Название и код задач</div>
      <${ProjectFields} key=${id + (p.code || '')} p=${p} owner=${owner} />
      ${owner ? html`<div class="col" style="gap:8px"><div class="drawer-label">Аватарка проекта</div>
        <div class="space-icon-pick">${['🪐', '💼', '🏠', '🚀', '📚', '🎯', '🌿', '🧪', '🎨', '🛠️'].map(i => html`<button type="button" aria-label=${i} class=${'space-icon' + (p.icon === i && !p.iconImage ? ' on' : '')} onClick=${() => S.updateFolder(id, { icon: i, iconImage: '' })}>${i}</button>`)}</div>
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" onClick=${uploadSvg}>Загрузить SVG</button>
          <button class="btn" onClick=${() => S.updateFolder(id, { icon: '', iconImage: '' })}>Вернуть букву проекта</button></div>
        <span class="muted small">SVG до 64 КБ</span></div>
        <div><button class="btn danger-ghost" onClick=${async () => { if (await removeFolder(p)) close(); }}>Удалить проект</button></div>` : html`<span class="muted small">Только просмотр</span>`}
    </div>
    <div class="modal-foot"><button class="btn" onClick=${close}>Готово</button></div>
  </div>`;
}
export const projectSettings = id => modal(close => html`<${ProjectSettings} id=${id} close=${close} />`);

function Projects({ s, owner }) {
  S.useData();
  const list = S.projects(s.id);
  return html`<div class="col" style="gap:12px">
    <div class="muted small">Проект — отдельная структура папок и страниц со своими задачами. Код задач делает их ключи уникальными: ${list[0]?.code || 'SYNT'}-1, ${list[0]?.code || 'SYNT'}-2…</div>
    <div class="set-group">${list.map((p) => html`<${ProjectRow} key=${p.id + (p.code || '')} p=${p} owner=${owner} />`)}
      ${!list.length ? html`<div class="set-row"><div class="muted">Проектов пока нет.</div></div>` : null}</div>
    ${owner ? html`<div><button class="btn primary" onClick=${() => newProjectDialog(s.id)}><${Icon} name="plus" /> Новый проект</button></div>` : null}
  </div>`;
}

function Mcp({ s, owner }) {
  S.useData();
  const m = s.mcp || {};
  const set = (patch) => S.updateSpace(s.id, { mcp: { ...m, ...patch } });
  const toggleIn = (key, id, blocked) => { const v = new Set(m[key] || []); blocked ? v.add(id) : v.delete(id); set({ [key]: [...v] }); };
  const blockedPages = (m.pages || []).map((id) => S.page(id)).filter(Boolean);
  const candidates = S.db.pages.filter((p) => p.spaceId === s.id && !(m.pages || []).includes(p.id));
  const [pick, setPick] = useState('');
  return html`<div class="col" style="gap:14px">
    <div class="muted small">Запреты действуют на агентов всех участников пространства — Claude Code, Codex, Cursor и других MCP-клиентов.</div>
    <div class="set-group"><div class="set-row"><div class="grow"><div>Доступ агентов к пространству</div><div>Выключите — и агенты не увидят здесь ничего</div></div>
      <${Toggle} on=${!m.off} disabled=${!owner} onChange=${(v) => set({ off: !v })} /></div></div>
    ${!m.off ? html`
      <div class="drawer-label">Проекты</div>
      <div class="set-group">${S.projects(s.id).map((p) => html`<div key=${p.id} class="set-row"><span class="ico"><${Icon} name="kanban" /></span>
        <div class="grow"><div>${p.name}</div><div>${(m.projects || []).includes(p.id) ? 'Закрыт для агентов' : 'Открыт'}</div></div>
        <${Toggle} on=${!(m.projects || []).includes(p.id)} disabled=${!owner} onChange=${(v) => toggleIn('projects', p.id, !v)} /></div>`)}
        ${!S.projects(s.id).length ? html`<div class="set-row"><div class="muted">Проектов нет.</div></div>` : null}</div>
      <div class="drawer-label">Закрытые страницы</div>
      <div class="set-group">${blockedPages.map((p) => html`<div key=${p.id} class="set-row"><span class="ico">${p.icon || html`<${Icon} name="file-text" />`}</span>
          <div class="grow ellipsis">${S.title(p)}</div>${owner ? html`<button class="btn small" onClick=${() => toggleIn('pages', p.id, false)}>Открыть</button>` : null}</div>`)}
        ${owner ? html`<div class="set-row"><select class="select grow" value=${pick} onChange=${(e) => setPick(e.target.value)}>
            <option value="">Выберите страницу…</option>${candidates.map((p) => html`<option value=${p.id}>${S.title(p)}</option>`)}</select>
          <button class="btn" disabled=${!pick} onClick=${() => { toggleIn('pages', pick, true); setPick(''); }}>Закрыть</button></div>` : null}
        ${!owner && !blockedPages.length ? html`<div class="set-row"><div class="muted">Нет.</div></div>` : null}</div>` : null}
  </div>`;
}

function SpaceSettings({ id, tab: initial, close }) {
  S.useData();
  const s = S.space(id);
  const [tab, setTab] = useState(initial || 'general');
  if (!s) return html`<div class="modal-body">Пространство удалено</div>`;
  const owner = S.isSpaceOwner(s);
  const View = { general: General, members: Members, projects: Projects, mcp: Mcp }[tab];
  return html`<div class="space-settings">
    <div class="modal-head row" style="gap:10px"><${SpaceIcon} s=${s} size=${24} /><div class="grow" style="font-weight:600;font-size:15px">${s.name}</div>
      ${!owner ? html`<span class="faint small">Только просмотр</span>` : null}
      <button class="icon-btn" onClick=${close} title="Закрыть"><${Icon} name="x" /></button></div>
    <div class="ss-tabs">${TABS.map(([t, title, icon]) => html`<button key=${t} class=${'ss-tab' + (tab === t ? ' on' : '')} onClick=${() => setTab(t)}><${Icon} name=${icon} />${title}</button>`)}</div>
    <div class="modal-body"><${View} s=${s} owner=${owner} close=${close} /></div>
  </div>`;
}
export const spaceSettings = (id, tab) => modal((close) => html`<${SpaceSettings} id=${id} tab=${tab} close=${close} />`, { size: 'wide' });
