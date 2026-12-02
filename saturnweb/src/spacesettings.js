// Настройки пространства. Создатель — его администратор: название и иконка (эмодзи или свой SVG), участники
// и их доступ к проектам, проекты с кодами задач, запреты для Artifact MCP (всё пространство, проекты, страницы),
// удаление проектов и самого пространства. Участник видит то же только для чтения и может выйти.
// Здесь же — диалог нового проекта (с вариантами кода задач) и удаление папки с предупреждением.
import { useEffect, useState, useRef } from '../vendor/preact-htm.js';
import { MOTION, motion } from './motion.js';
import * as D from './settingsdraft.js';
import * as S from './store.js';
import { confirmBox, html, Icon, modal, pickFile, toast, Toggle } from './ui.js';
import { ProjectTile } from './project-tile.js';
import { open, prune } from './workspace.js';
import * as W from './workitems.js';
import * as WF from './workflows.js';
import { canInvite, InviteLinks, openInviteDialog } from './invite.js';
const { configFrom } = W;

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
  const templates = S.projects(spaceId).filter((p) => p.template);
  const [from, setFrom] = useState('');
  const submit = (e) => {
    e.preventDefault(); if (!ok) return;
    const id = S.createProject(spaceId, name.trim(), value, configFrom(S.folder(from)));
    close(); onCreated?.(id);
    if (from) toast('Проект создан из шаблона: типы, поля, правила и версии скопированы');
  };
  return html`<form onSubmit=${submit}>
    <div class="modal-head"><div class="modal-title">Новый проект</div>
      <div class="muted" style="font-size:12.5px;margin-top:4px">Проект — своя структура папок и страниц, а у его задач — уникальные ключи.</div></div>
    <div class="modal-body col" style="gap:14px">
      <label class="col" style="gap:6px"><span class="drawer-label">Название</span>
        <input class="input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder="Например, «Синетрон»" autofocus /></label>
      <div class="col" style="gap:6px"><span class="drawer-label">Код задач</span>
        <${CodeField} spaceId=${spaceId} name=${name} value=${value} onChange=${(v) => { setTouched(true); setCode(v); }} /></div>
      ${templates.length ? html`<label class="col" style="gap:6px"><span class="drawer-label">Шаблон</span>
        <select class="input" value=${from} aria-label="Шаблон проекта" onChange=${(e) => setFrom(e.target.value)}>
          <option value="">Пустой проект</option>${templates.map((p) => html`<option value=${p.id}>${p.name}</option>`)}</select>
        <span class="muted small">Из шаблона копируются типы элементов, поля, правила переходов, категории, атрибуты и версии.</span></label>` : null}
    </div>
    <div class="modal-foot"><button type="button" class="btn" onClick=${close}>Отмена</button><button class="btn primary" disabled=${!ok}>Создать проект</button></div>
  </form>`;
}
export const newProjectDialog = (spaceId, onCreated) => modal((close) => html`<${NewProject} spaceId=${spaceId} close=${close} onCreated=${onCreated} />`);

// MARK: - Настройки пространства


function General({ s, owner, close }) {
  const uploadSvg = async () => {
    const file = await pickFile('.svg,image/svg+xml');
    if (!file) return;
    if (file.size > SVG_LIMIT) return toast('SVG больше 64 КБ — упростите файл', true);
    const text = await file.text();
    if (!/<svg[\s>]/i.test(text)) return toast('Это не SVG-файл', true);
    // Хранится data-URI и показывается через <img>: скрипты и внешние ссылки внутри SVG браузер так не исполняет.
    D.updateSpace(s.id, { iconImage: 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))) });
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
        <input class="input" value=${s.name} disabled=${!owner} maxlength="120" onInput=${(e) => D.updateSpace(s.id, { name: e.target.value })} aria-label="Название пространства" />
        <span class="muted small">${S.spaceType(s) === 'team' ? 'Общее пространство: участники видят открытые им проекты' : 'Личное пространство: доступ только у вас'}</span>
      </div>
    </div>
    ${owner ? html`<div class="col" style="gap:8px">
      <span class="drawer-label">Иконка</span>
      <div class="space-icon-pick">${['🪐', '💼', '🏠', '🚀', '📚', '🎯', '🌿', '🧪', '🎨', '🛠️'].map((i) => html`<button type="button" key=${i} class=${'space-icon' + (s.icon === i && !s.iconImage ? ' on' : '')} onClick=${() => D.updateSpace(s.id, { icon: i, iconImage: '' })}>${i}</button>`)}</div>
      <div class="row" style="gap:8px"><button class="btn" onClick=${uploadSvg}><${Icon} name="upload" /> Загрузить SVG</button>
        ${s.iconImage ? html`<button class="btn" onClick=${() => D.updateSpace(s.id, { iconImage: '' })}>Убрать SVG</button>` : null}</div>
    </div>` : null}
    ${owner && S.spaceType(s) !== 'team' ? html`<div class="set-group"><div class="set-row"><div class="grow"><div>Сделать общим</div><div>Появятся участники, приглашения и доступы к проектам</div></div>
      <button class="btn" onClick=${() => D.updateSpace(s.id, { type: 'team' })}>Сделать общим</button></div></div>` : null}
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

function Members({ s, owner, close }) {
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
  const roleChange = async m => {
    try { await S.setSpaceRole(s.id, m.id, m.role === 'moderator' ? 'member' : 'moderator'); await load(); }
    catch (e) { toast(e.message, true); }
  };
  const transfer = async m => {
    if (!await confirmBox('Передать пространство?', `${m.name || m.email} станет Архитектором пространства «${s.name}». Вы станете обычным участником.`, { ok: 'Передать пространство', danger: false })) return;
    try { await S.transferSpace(s.id, m.id); await S.reload(); close(); toast('Пространство передано'); }
    catch (e) { toast(e.message, true); }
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
      <div class="row" style="gap:8px;margin-top:10px"><span class="grow muted small">Или отправьте ссылку-приглашение — её можно передать в любом мессенджере.</span>
        <button type="button" class="btn" onClick=${() => openInviteDialog({ spaceId: s.id })}><${Icon} name="link" /> Пригласить по ссылке</button></div>
    </form>
    ${!data ? html`<div class="muted">Загрузка…</div>` : html`
      <div class="set-group">
        <div class="set-row"><div class="grow"><div>${data.owner.name || data.owner.email} <span class="faint">· вы</span></div><div>Архитектор — доступ ко всему</div></div></div>
        ${data.members.map((m) => html`<div key=${m.id} class="set-row member-row"><div class="grow col" style="gap:8px">
            <div class="row"><div class="grow"><div>${m.name || m.email}</div><div>${m.email} · ${m.role === 'moderator' ? 'Модератор' : 'Участник'}</div></div>
              <button class="btn small danger-ghost" onClick=${() => kick(m)}>Исключить</button></div>
            <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn small" onClick=${() => roleChange(m)}>${m.role === 'moderator' ? 'Снять модератора' : 'Назначить модератором'}</button><button class="btn small" onClick=${() => transfer(m)}>Передать пространство</button></div>
            <${AccessPicker} spaceId=${s.id} value=${m.projects} onChange=${(v) => change(m, v)} />
          </div></div>`)}
        ${!data.members.length ? html`<div class="set-row"><div class="muted">Пока никого — пригласите коллег по почте.</div></div>` : null}
      </div>
      ${data.invites.length ? html`<div class="drawer-label">Ждут ответа</div><div class="set-group">${data.invites.map((i) => html`<div key=${i.id} class="set-row">
        <div class="grow"><div>${i.email}</div><div>${i.projects ? `Проекты: ${projectNames(i.projects)}` : 'Всё пространство'}</div></div>
        <button class="btn small" onClick=${async () => { await S.cancelInvite(s.id, i.id).catch((e) => toast(e.message, true)); load(); }}>Отозвать</button></div>`)}</div>` : null}`}
  </div>`;
}

/** Название и код задач — в черновик; смену кода с задачами подтверждают при сохранении. */
function ProjectFields({ p, owner }) {
  const pages = S.pagesOfProject(p.id).length;
  const tasks = S.db.tasks.filter((t) => t.projectId === p.id).length;
  const code = p.code || '';
  const bad = code && !codeOk(p.spaceId, code, p.id);
  return html`<div class="project-fields">
    <label class="col"><span class="drawer-label">Название проекта</span>
      <input class="input" value=${p.name} disabled=${!owner} maxlength="200" onInput=${(e) => D.updateFolder(p.id, { name: e.target.value })} aria-label="Название проекта" /></label>
    <label class="col"><span class="drawer-label">Код задач</span>
      <input class="input mono" value=${code} maxLength="5" disabled=${!owner} aria-label="Код задач" onInput=${(e) => D.updateFolder(p.id, { code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) })} />
      ${bad ? html`<span class="field-error">2–5 латинских букв и цифр, не занятые другим проектом</span>`
        : html`<span class="muted small">Ключи элементов: ${code || 'KOD'}-1, ${code || 'KOD'}-2…</span>`}</label>
    <span class="muted small project-stats">В проекте: ${pages} ${plural(pages, 'страница', 'страницы', 'страниц')} · ${tasks} ${plural(tasks, 'задача', 'задачи', 'задач')}</span>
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

function ProjectMembers({ p }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => S.projectAccess(p.id).then(setData).catch(e => setError(e.message));
  useEffect(() => { load(); }, [p.id]);
  const change = async action => {
    setBusy(true); setError('');
    try { await action(); await load(); await S.reload(); } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const transfer = async m => {
    if (!await confirmBox('Передать пространство?', `${m.name || m.email} станет Архитектором всего пространства «${S.space(p.spaceId)?.name}». Вы станете участником и потеряете управление доступом и ролями.`, { ok: 'Передать пространство', danger: false })) return;
    await change(() => S.transferSpace(p.spaceId, m.id));
  };
  const revoke = async m => {
    if (!await confirmBox('Отозвать доступ к проекту?', `${m.name || m.email} больше не сможет открывать этот проект. Доступ к другим проектам сохранится.`, { ok: 'Отозвать доступ' })) return;
    await change(() => S.setProjectAccess(p.id, m.id, 'none'));
  };
  const roles = { architect: 'Архитектор', moderator: 'Модератор', member: 'Участник' };
  const permissions = { read: 'Только чтение', write: 'Чтение и редактирование', none: 'Нет доступа' };
  return html`<section class="project-members">
    ${error ? html`<div class="field-error" role="alert">${error}</div>` : null}
    ${!data ? html`<p class="muted">Загрузка участников…</p>` : html`<div class="project-member-list">${data.members.map(m => {
      const architect = data.role === 'architect', manage = ['architect', 'moderator'].includes(data.role) && m.role !== 'architect';
      return html`<div class="project-member" key=${m.id}>
        <div class="project-member-info"><strong>${m.name || m.email}${m.id === S.me()?.id ? ' · вы' : ''}</strong><span class="muted small">${m.email}</span>
          <span class="small">${roles[m.role]}</span></div>
        <div class="project-member-actions">
          ${manage && m.permission !== 'none' ? html`<select class="select" aria-label=${`Права: ${m.name || m.email}`} disabled=${busy} value=${m.permission} onChange=${e => change(() => S.setProjectAccess(p.id, m.id, e.target.value))}>
            <option value="read">Только чтение</option><option value="write">Чтение и редактирование</option></select>` : html`<span class="muted small">${permissions[m.permission]}</span>`}
          ${architect && m.role !== 'architect' ? html`<div class="project-member-buttons">
            <button class="btn small" disabled=${busy} onClick=${() => change(() => S.setSpaceRole(p.spaceId, m.id, m.role === 'moderator' ? 'member' : 'moderator'))}>${m.role === 'moderator' ? 'Снять модератора' : 'Назначить модератором'}</button>
            ${m.permission === 'none' ? html`<button class="btn small" disabled=${busy} onClick=${() => change(() => S.setProjectAccess(p.id, m.id, 'read'))}>Предоставить доступ</button>` : html`<button class="btn small danger-ghost" disabled=${busy} onClick=${() => revoke(m)}>Отозвать доступ</button>`}
            <button class="btn small" disabled=${busy} onClick=${() => transfer(m)}>Передать пространство</button>
          </div>` : null}
        </div>
      </div>`;
    })}</div>`}
  </section>`;
}

// MARK: - Страницы настроек

/**
 * Каркас страницы настроек: шапка, меню разделов слева, содержимое и панель сохранения. Правки копятся в черновике
 * (settingsdraft.js) и уходят на сервер кнопкой «Сохранить» или ⌘S; уход со страницы с правками спрашивает, сохранить ли.
 */
function SettingsLayout({ kind, id, icon, title, subtitle, sections, tab, go, onBack, beforeSave, readOnly, children }) {
  const draft = D.useDraft();
  const [busy, setBusy] = useState(false);
  const dirty = D.dirty();
  const save = async () => {
    if (!D.dirty() || busy) return;
    if (beforeSave && !(await beforeSave())) return;
    setBusy(true);
    try { await D.commit(); toast('Настройки сохранены'); } catch (e) { toast(e.message || 'Не удалось сохранить', true); }
    setBusy(false);
  };
  useEffect(() => {
    D.begin(kind, id);
    const unload = (e) => { if (D.dirty()) { e.preventDefault(); e.returnValue = ''; } };
    addEventListener('beforeunload', unload);
    return () => {
      removeEventListener('beforeunload', unload);
      if (!D.dirty()) return D.end();
      confirmBox('Сохранить изменения настроек?', 'Вы ушли со страницы настроек, не сохранив изменения. «Отмена» — изменения будут потеряны.', { ok: 'Сохранить', danger: false })
        .then(async (ok) => { if (ok) { try { if (!beforeSave || (await beforeSave())) await D.commit(); } catch (e) { toast(e.message, true); } } D.end(); });
    };
  }, [kind, id]);
  useEffect(() => {
    const key = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });
  const current = sections.find((x) => x.id === tab) || sections[0];
  // Смена раздела: меню стоит на месте, прокрутка — к началу, содержимое проявляется пружиной Motion.
  const mainRef = useRef(null);
  const shownSection = useRef(current.id);
  useEffect(() => {
    const main = mainRef.current;
    if (!main || shownSection.current === current.id) return;
    shownSection.current = current.id;
    main.scrollTop = 0;
    motion([...main.children], { opacity: [0, 1], transform: ['translateY(6px)', 'translateY(0px)'] },
      { opacity: { duration: MOTION.base, ease: MOTION.ease }, transform: { type: 'spring', stiffness: 380, damping: 34, mass: 0.8 } });
  }, [current.id]);
  return html`<div class=${'cfg-page ' + kind + '-settings-page'}>
    <header class="cfg-head">
      <button class="icon-btn" title="Назад" aria-label="Назад" onClick=${onBack}><${Icon} name="arrow-left" size=${18} /></button>
      ${icon}
      <div class="col grow" style="min-width:0"><h1 class="ellipsis">${title}</h1><span class="muted small ellipsis">${subtitle}</span></div>
      ${readOnly ? html`<span class="faint small">Только просмотр</span>` : null}
    </header>
    <div class="cfg-body">
      <nav class="cfg-nav" aria-label="Разделы настроек">${sections.map((x) => html`<button key=${x.id} class=${'cfg-nav-item' + (x.id === current.id ? ' on' : '')}
        aria-current=${x.id === current.id ? 'page' : null} onClick=${() => go(x.id)}><${Icon} name=${x.icon} size=${15} /><span class="grow ellipsis">${x.title}</span>
        ${x.keys?.some((k) => draft?.patch && k in draft.patch) ? html`<span class="cfg-dot" title="Есть несохранённые изменения"></span>` : null}</button>`)}</nav>
      <main class="cfg-main" ref=${mainRef}>
        <div class="cfg-section-head"><h2>${current.title}</h2>${current.hint ? html`<p class="muted small">${current.hint}</p>` : null}</div>
        <div class="cfg-content">${children(current.id)}</div>
      </main>
    </div>
    ${readOnly ? null : html`<footer class=${'cfg-savebar' + (dirty ? ' dirty' : '')} role="region" aria-label="Сохранение настроек">
      <span class="grow small">${dirty ? html`<b>Есть несохранённые изменения</b>` : html`<span class="muted">Все изменения сохранены</span>`}</span>
      <button class="btn" disabled=${!dirty || busy} onClick=${() => D.discard()}>Отменить</button>
      <button class="btn primary" disabled=${!dirty || busy} onClick=${save}>${busy ? 'Сохранение…' : 'Сохранить'}</button>
    </footer>`}
  </div>`;
}

const AVATARS = ['🪐', '💼', '🏠', '🚀', '📚', '🎯', '🌿', '🧪', '🎨', '🛠️'];

function ProjectGeneral({ p, owner, can }) {
  const uploadSvg = async () => {
    try {
      const file = await pickFile('.svg,image/svg+xml');
      if (!file) return;
      if (file.size > SVG_LIMIT) return toast('SVG больше 64 КБ — упростите файл', true);
      const text = await file.text();
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') return toast('Это не SVG-файл', true);
      D.updateFolder(p.id, { icon: '', iconImage: 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))) });
    } catch (e) { toast('Не удалось загрузить SVG: ' + e.message, true); }
  };
  return html`<div class="col" style="gap:16px">
    <div class="set-group"><div class="set-row" style="align-items:flex-start;gap:16px">
      <${ProjectTile} p=${p} size=${56} />
      <div class="grow col" style="gap:12px;min-width:0"><${ProjectFields} p=${p} owner=${owner} /></div>
    </div></div>
    ${owner ? html`<div class="set-group"><div class="set-row" style="flex-wrap:wrap;gap:14px">
      <div class="grow col" style="gap:6px;min-width:240px"><span class="drawer-label">Аватарка проекта</span>
        <div class="space-icon-pick">${AVATARS.map((i) => html`<button type="button" aria-label=${i} class=${'space-icon' + (p.icon === i && !p.iconImage ? ' on' : '')} onClick=${() => D.updateFolder(p.id, { icon: i, iconImage: '' })}>${i}</button>`)}</div></div>
      <div class="col" style="gap:8px;align-items:flex-start;flex:1 1 260px">
        <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" onClick=${uploadSvg}><${Icon} name="upload" /> Загрузить SVG</button>
          <button class="btn" onClick=${() => D.updateFolder(p.id, { icon: '', iconImage: '' })}>Вернуть букву проекта</button></div>
        <span class="muted small">Эмодзи или свой SVG (до 64 КБ). Без аватарки — первая буква названия.</span></div>
    </div></div>` : html`<span class="muted small">Основные настройки меняет Архитектор пространства</span>`}
    ${can ? html`<div class="set-group"><div class="set-row">
      <div class="grow"><div>Шаблон проекта</div><div>Новое изделие можно будет создать с его типами, таскфлоу, шаблонами задач, полями и правилами</div></div>
      <${Toggle} on=${!!p.template} label="Шаблон проекта" onChange=${(v) => D.updateFolder(p.id, { template: v })} /></div></div>` : null}
    ${owner ? html`<section class="project-danger"><div><strong>Удалить проект</strong><p class="muted small">Страницы и папки проекта будут удалены без возможности восстановления.</p></div>
      <button class="btn danger-ghost" onClick=${async () => { D.discard(); if (await removeFolder(p)) open({ type: 'dashboard' }); }}>Удалить проект</button></section>` : null}
  </div>`;
}

const PROJECT_SECTIONS = [
  { id: 'general', title: 'Основное', icon: 'settings', keys: ['name', 'code', 'icon', 'iconImage', 'template'], hint: 'Название, код задач и аватарка проекта.' },
  { id: 'members', title: 'Участники и доступ', icon: 'users', hint: 'Роль действует во всём пространстве, права чтения и редактирования — только в этом проекте. Изменения доступа применяются сразу.' },
  { id: 'types', title: 'Типы и правила', icon: 'layers', keys: ['types', 'customTypes', 'typeConfig', 'rules'] },
  { id: 'roles', title: 'Роли', icon: 'user-round-check', keys: ['roles'], hint: 'Свои роли проекта и их участники. Роли включаются в таскфлоу: кто работает на этапе и кто выполняет переход.' },
  { id: 'workflows', title: 'Таскфлоу', icon: 'waypoints', keys: ['workflows', 'statuses'] },
  { id: 'templates', title: 'Шаблоны задач', icon: 'file-plus', keys: ['templates'] },
  { id: 'fields', title: 'Поля', icon: 'sliders-horizontal', keys: ['fields'] },
  { id: 'versions', title: 'Версии и категории', icon: 'bookmark', keys: ['versions', 'categories'] },
  { id: 'attributes', title: 'Атрибуты', icon: 'scroll', keys: ['attributes'] },
  { id: 'webhooks', title: 'Вебхуки', icon: 'send', keys: ['webhooks'], manager: true },
  { id: 'invites', title: 'Приглашения по ссылке', icon: 'link', inviter: true, hint: 'Ссылки-приглашения в этот проект: кто открыл и что ответил.' },
];

export function ProjectSettingsPage({ id, tab }) {
  S.useData(); D.useDraft();
  const p = D.folder(id);
  if (!p || p.type !== 'project') return html`<div class="empty-state">Проект удалён</div>`;
  const s = S.space(p.spaceId), owner = S.isSpaceOwner(s), can = W.isManager(s);
  const sections = PROJECT_SECTIONS.filter((x) => (!x.manager || can) && (!x.inviter || canInvite(s)));
  const beforeSave = async () => {
    const saved = S.folder(id), next = D.folder(id);
    if (!String(next.name || '').trim()) { toast('Укажите название проекта', true); return false; }
    if ((next.code || '') !== (saved.code || '')) {
      if (!codeOk(p.spaceId, next.code || '', id)) { toast('Код: 2–5 латинских букв и цифр, не занятый другим проектом', true); return false; }
      const tasks = S.db.tasks.filter((t) => t.projectId === id).length;
      if (tasks && !(await confirmBox('Сменить код задач?', `Ключи ${tasks} ${plural(tasks, 'задачи', 'задач', 'задач')} изменятся: ${saved.code || '—'}-1 → ${next.code}-1. Старые упоминания на страницах перестанут находить задачи.`, { ok: 'Сменить и сохранить', danger: false }))) return false;
    }
    D.updateFolder(id, { name: next.name.trim() });
    return true;
  };
  return html`<${SettingsLayout} kind="folder" id=${id} tab=${tab} sections=${sections} readOnly=${!owner && !can} beforeSave=${beforeSave}
    icon=${html`<${ProjectTile} p=${p} size=${32} />`} title=${'Настройки проекта'} subtitle=${`${p.name} · ${s?.name || ''}`}
    go=${(t) => open({ type: 'projectSettings', id, tab: t })} onBack=${() => open({ type: 'tasks', id })}>
    ${(t) => ({
      general: () => html`<${ProjectGeneral} p=${p} owner=${owner} can=${can} />`,
      members: () => html`<${ProjectMembers} p=${p} />`,
      types: () => html`<${W.TypesAndRules} p=${p} can=${can} />`,
      roles: () => html`<${WF.RolesSection} p=${p} can=${can} />`,
      workflows: () => html`<${WF.WorkflowsSection} p=${p} can=${can} />`,
      templates: () => html`<${WF.TemplatesSection} p=${p} can=${can} />`,
      fields: () => html`<${W.Fields} p=${p} can=${can} />`,
      versions: () => html`<${W.Versions} p=${p} can=${can} /><${W.Categories} p=${p} can=${can} />`,
      attributes: () => html`<${W.Attributes} p=${p} can=${can} />`,
      webhooks: () => html`<${W.Webhooks} p=${p} can=${can} />`,
      invites: () => html`<${InviteLinks} spaceId=${p.spaceId} projectId=${p.id} />`,
    })[t]()}
  <//>`;
}
export const projectSettings = (id, tab) => open({ type: 'projectSettings', id, ...(tab ? { tab } : {}) });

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
  const set = (patch) => D.updateSpace(s.id, { mcp: { ...m, ...patch } });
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

const SPACE_SECTIONS = [
  { id: 'general', title: 'Общие', icon: 'settings', keys: ['name', 'icon', 'iconImage', 'type'], hint: 'Название, иконка и тип пространства.' },
  { id: 'members', title: 'Участники', icon: 'users', hint: 'Приглашения, роли и доступ к проектам применяются сразу.' },
  { id: 'invites', title: 'Приглашения по ссылке', icon: 'link', inviter: true, hint: 'Ссылки-приглашения в пространство и его проекты: кто открыл и что ответил.' },
  { id: 'projects', title: 'Проекты', icon: 'kanban', hint: 'Откройте проект, чтобы настроить его типы, таскфлоу и шаблоны.' },
  { id: 'mcp', title: 'Artifact MCP', icon: 'waypoints', keys: ['mcp'], hint: 'Что видят ИИ-агенты участников.' },
];

export function SpaceSettingsPage({ id, tab }) {
  S.useData(); D.useDraft();
  const s = D.space(id);
  if (!s) return html`<div class="empty-state">Пространство удалено</div>`;
  const owner = S.isSpaceOwner(s);
  const back = () => open({ type: 'dashboard' });
  const beforeSave = async () => { if (!String(D.space(id).name || '').trim()) { toast('Укажите название пространства', true); return false; } D.updateSpace(id, { name: D.space(id).name.trim() }); return true; };
  const sections = SPACE_SECTIONS.filter((x) => !x.inviter || canInvite(s));
  return html`<${SettingsLayout} kind="space" id=${id} tab=${tab} sections=${sections} readOnly=${!owner} beforeSave=${beforeSave}
    icon=${html`<${SpaceIcon} s=${s} size=${32} />`} title=${owner ? 'Настройки пространства' : 'О пространстве'} subtitle=${s.name}
    go=${(t) => open({ type: 'spaceSettings', id, tab: t })} onBack=${back}>
    ${(t) => { if (t === 'invites') return html`<${InviteLinks} spaceId=${s.id} />`; const View = { general: General, members: Members, projects: Projects, mcp: Mcp }[t]; return html`<${View} s=${s} owner=${owner} close=${back} />`; }}
  <//>`;
}
export const spaceSettings = (id, tab) => open({ type: 'spaceSettings', id, ...(tab ? { tab } : {}) });
