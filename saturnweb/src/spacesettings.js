// Настройки пространства. Создатель — его администратор: название и иконка (эмодзи или свой SVG), участники
// и их доступ к проектам, проекты с кодами задач, запреты для Artifact MCP (всё пространство, проекты, страницы),
// удаление проектов и самого пространства. Участник видит то же только для чтения и может выйти.
// Здесь же — диалог нового проекта (с вариантами кода задач) и удаление папки с предупреждением.
import { useEffect, useState, useRef } from '../vendor/preact-htm.js';
import { reveal } from './motion.js';
import * as D from './settingsdraft.js';
import * as S from './store.js';
import { confirmBox, html, Icon, menu, modal, pickFile, toast, Toggle } from './ui.js';
import * as U from './settingsui.js';
import * as DS from './ds.js';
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

/** Удалить пространство (владелец) с подтверждением; true — удалено. */
export async function deleteSpaceAsk(s) {
  const pages = S.db.pages.filter((p) => p.spaceId === s.id).length;
  if (!await confirmBox(`Удалить пространство «${s.name}»?`, `Будут удалены все проекты, папки и ${pages} ${plural(pages, 'страница', 'страницы', 'страниц')}. Участники потеряют доступ. Восстановить нельзя.`)) return false;
  S.deleteSpace(s.id);
  return true;
}

/** Покинуть общее пространство (участник) с подтверждением; true — вышли. */
export async function leaveSpaceAsk(s) {
  if (!await confirmBox(`Покинуть «${s.name}»?`, 'Вернуться можно будет только по новому приглашению.', { ok: 'Покинуть' })) return false;
  try { await S.leaveSpace(s.id); return true; } catch (e) { toast(e.message, true); return false; }
}

// MARK: - Настройки пространства


function General({ s, owner, close }) {
  const uploadSvg = async (picked) => {
    const file = picked || await pickFile('.svg,image/svg+xml');
    if (!file) return;
    if (file.size > SVG_LIMIT) return toast('SVG больше 64 КБ — упростите файл', true);
    const text = await file.text();
    if (!/<svg[\s>]/i.test(text)) return toast('Это не SVG-файл', true);
    // Хранится data-URI и показывается через <img>: скрипты и внешние ссылки внутри SVG браузер так не исполняет.
    D.updateSpace(s.id, { iconImage: 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))) });
  };
  const removeSpace = async () => { if (await deleteSpaceAsk(s)) { close(); open({ type: 'dashboard' }); } };
  const leave = async () => { if (await leaveSpaceAsk(s)) { close(); open({ type: 'dashboard' }); } };
  const team = S.spaceType(s) === 'team';
  return html`<${U.Group} label="Пространство" flush>
      <div class="cfg-identity"><${SpaceIcon} s=${s} size=${44} />
        <div class="grow col" style="gap:6px;min-width:0">
          <input class="input" value=${s.name} disabled=${!owner} maxlength="120" onInput=${(e) => D.updateSpace(s.id, { name: e.target.value })} aria-label="Название пространства" />
          <span class="muted small">${team ? 'Общее: участники видят открытые им проекты' : 'Личное: доступ только у вас'}</span></div></div>
    <//>
    ${owner ? html`<${U.Group} label="Иконка" hint="Эмодзи или свой SVG до 64 КБ" flush action=${s.iconImage ? html`<button class="btn small" onClick=${() => D.updateSpace(s.id, { iconImage: '' })}>Убрать SVG</button>` : null}>
      <div class="space-icon-pick">${['🪐', '💼', '🏠', '🚀', '📚', '🎯', '🌿', '🧪', '🎨', '🛠️'].map((i) => html`<button type="button" key=${i} aria-label=${i} class=${'space-icon' + (s.icon === i && !s.iconImage ? ' on' : '')} onClick=${() => D.updateSpace(s.id, { icon: i, iconImage: '' })}>${i}</button>`)}</div>
      <div class="cfg-upload"><${DS.FileUpload} compact accept=".svg,image/svg+xml" title="Перетащите SVG или нажмите, чтобы выбрать" hint="До 64 КБ" onFiles=${(f) => uploadSvg(f[0])} /></div><//>` : null}
    ${owner && !team ? html`<${U.Group} label="Тип"><${U.Row} icon="users" title="Сделать общим" detail="Появятся участники, приглашения и доступы к проектам">
      <button class="btn small" onClick=${() => D.updateSpace(s.id, { type: 'team' })}>Сделать общим</button><//><//>` : null}
    <${U.Group} label="Опасная зона" class="danger-zone"><${U.Row} icon=${owner ? 'trash-2' : 'log-out'} tone="var(--red)" title=${owner ? 'Удалить пространство' : 'Покинуть пространство'}
      detail=${owner ? 'Все проекты, папки и страницы будут удалены' : 'Вы потеряете доступ к его проектам и страницам'}>
      <button class="btn danger-ghost" onClick=${owner ? removeSpace : leave}>${owner ? 'Удалить' : 'Покинуть'}</button><//><//>`;
}

/** Выбор доступа: всё пространство или отмеченные проекты. */
function AccessPicker({ spaceId, value, onChange }) {
  const projects = S.projects(spaceId);
  const all = value == null;
  const toggle = (id) => { const set = new Set(value || []); set.has(id) ? set.delete(id) : set.add(id); onChange([...set]); };
  return html`<div class="access-pick">
    <div class="seg"><button type="button" class=${all ? 'on' : ''} onClick=${() => onChange(null)}>Всё пространство</button>
      <button type="button" class=${!all ? 'on' : ''} disabled=${!projects.length} onClick=${() => onChange(value || [])}>Выбранные проекты</button></div>
    ${!all ? html`<div class="access-list ds-choices">${projects.map((p) => html`<${DS.CheckboxCard} key=${p.id} icon=${html`<${ProjectTile} p=${p} size=${22} />`}
      title=${p.name} detail=${p.code ? 'Задачи ' + p.code + '-…' : null} checked=${value.includes(p.id)} onChange=${() => toggle(p.id)} />`)}
      ${!value.length ? html`<div class="field-error">Отметьте хотя бы один проект</div>` : null}</div>` : null}
  </div>`;
}

function Members({ s, owner, close }) {
  const [data, setData] = useState(null);
  const [email, setEmail] = useState('');
  const [access, setAccess] = useState(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(null);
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

  const actions = (m) => [
    { label: 'Доступ к проектам…', icon: 'kanban', action: () => setEditing(editing === m.id ? null : m.id) },
    { label: m.role === 'moderator' ? 'Снять модератора' : 'Назначить модератором', icon: 'shield', action: () => roleChange(m) },
    { label: 'Передать пространство…', icon: 'crown', action: () => transfer(m) }, '-',
    { label: 'Исключить', icon: 'user-minus', danger: true, action: () => kick(m) },
  ];
  return html`<${U.Group} label="Пригласить" flush>
      <form class="invite-box" onSubmit=${invite}>
        <div class="row" style="gap:8px"><input class="input grow" type="email" value=${email} onInput=${(e) => setEmail(e.target.value)} placeholder="Почта коллеги" aria-label="Почта коллеги" />
          <button class="btn primary" disabled=${busy || !email.trim() || (access && !access.length)}>Пригласить</button>
          <button type="button" class="btn" title="Ссылку можно отправить в любом мессенджере" onClick=${() => openInviteDialog({ spaceId: s.id })}><${Icon} name="link" />По ссылке</button></div>
        <${AccessPicker} spaceId=${s.id} value=${access} onChange=${setAccess} />
      </form>
    <//>
    ${!data ? html`<div class="muted">Загрузка…</div>` : html`
      <${U.Group} label=${'Участники · ' + (data.members.length + 1)}>
        <${U.Row} lead=${html`<span class="sr-initial">${(data.owner.name || data.owner.email || '?').charAt(0).toUpperCase()}</span>`} title=${(data.owner.name || data.owner.email) + ' · вы'} detail="Архитектор — доступ ко всему" />
        ${data.members.map((m) => html`<${U.Row} key=${m.id} class="member-row" lead=${html`<span class="sr-initial">${(m.name || m.email || '?').charAt(0).toUpperCase()}</span>`}
            title=${m.name || m.email} detail=${`${m.email} · ${m.role === 'moderator' ? 'Модератор' : 'Участник'} · ${m.projects ? 'проекты: ' + projectNames(m.projects) : 'все проекты'}`}>
            <button class="icon-btn" title="Действия" aria-label=${`Действия: ${m.name || m.email}`} onClick=${(e) => menu(e.currentTarget, actions(m), { align: 'end' })}><${Icon} name="ellipsis" size=${15} /></button><//>
          ${editing === m.id ? html`<div class="sr sr-sub"><${AccessPicker} spaceId=${s.id} value=${m.projects} onChange=${(v) => change(m, v)} /></div>` : null}`)}
        ${!data.members.length ? html`<${U.Empty} icon="users" title="Пока никого" text="Пригласите коллег по почте или ссылкой." />` : null}
      <//>
      ${data.invites.length ? html`<${U.Group} label="Ждут ответа">${data.invites.map((i) => html`<${U.Row} key=${i.id} icon="mail" title=${i.email} detail=${i.projects ? `Проекты: ${projectNames(i.projects)}` : 'Всё пространство'}>
        <button class="btn small" onClick=${async () => { await S.cancelInvite(s.id, i.id).catch((e) => toast(e.message, true)); load(); }}>Отозвать</button><//>`)}<//>` : null}`}`;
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
        : html`<span class="muted small">Ключи: ${code || 'KOD'}-1, ${code || 'KOD'}-2… · ${pages} ${plural(pages, 'страница', 'страницы', 'страниц')}, ${tasks} ${plural(tasks, 'задача', 'задачи', 'задач')}</span>`}</label>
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
  const actions = (m) => [
    { label: m.role === 'moderator' ? 'Снять модератора' : 'Назначить модератором', icon: 'shield', action: () => change(() => S.setSpaceRole(p.spaceId, m.id, m.role === 'moderator' ? 'member' : 'moderator')) },
    m.permission === 'none' ? { label: 'Предоставить доступ', icon: 'eye', action: () => change(() => S.setProjectAccess(p.id, m.id, 'read')) } : null,
    { label: 'Передать пространство…', icon: 'crown', action: () => transfer(m) },
    m.permission !== 'none' ? '-' : null,
    m.permission !== 'none' ? { label: 'Отозвать доступ', icon: 'user-minus', danger: true, action: () => revoke(m) } : null,
  ].filter(Boolean);
  return html`${error ? html`<div class="field-error" role="alert">${error}</div>` : null}
    <${U.Group} label="Участники пространства" hint="Роль — во всём пространстве, права — только в этом проекте">
      ${!data ? html`<div class="sr"><span class="sr-detail">Загрузка участников…</span></div>` : data.members.map(m => {
        const architect = data.role === 'architect', manage = ['architect', 'moderator'].includes(data.role) && m.role !== 'architect';
        return html`<${U.Row} key=${m.id} class="project-member" lead=${html`<span class="sr-initial">${(m.name || m.email || '?').trim().charAt(0).toUpperCase()}</span>`}
          title=${(m.name || m.email) + (m.id === S.me()?.id ? ' · вы' : '')} detail=${html`${m.email} · <span class="sr-role">${roles[m.role]}</span>`}>
          ${manage && m.permission !== 'none' ? html`<select class="select" aria-label=${`Права: ${m.name || m.email}`} disabled=${busy} value=${m.permission} onChange=${e => change(() => S.setProjectAccess(p.id, m.id, e.target.value))}>
            <option value="read">Только чтение</option><option value="write">Чтение и редактирование</option></select>` : html`<span class="sr-meta">${permissions[m.permission]}</span>`}
          ${architect && m.role !== 'architect' ? html`<button class="icon-btn" disabled=${busy} title="Действия" aria-label=${`Действия: ${m.name || m.email}`} onClick=${(e) => menu(e.currentTarget, actions(m), { align: 'end' })}><${Icon} name="ellipsis" size=${15} /></button>` : null}
        <//>`;
      })}
    <//>`;
}

// MARK: - Страницы настроек

/**
 * Каркас настроек проекта и пространства — тот же, что у настроек приложения (settings.js, классы setp-*):
 * слева «Назад», карточка объекта, поиск и разделы по группам; справа — приподнятая панель с крупным заголовком.
 * Правки копятся в черновике (settingsdraft.js) и уходят кнопкой «Сохранить» или ⌘S; панель сохранения всплывает
 * только когда есть что сохранять. Уход со страницы с правками спрашивает, сохранить ли.
 */
function SettingsLayout({ kind, id, icon, title, subtitle, sections, tab, go, onBack, beforeSave, readOnly, children }) {
  const draft = D.useDraft();
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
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
  // Смена раздела: меню стоит на месте, прокрутка — к началу, блоки раздела проявляются каскадом.
  const mainRef = useRef(null);
  const innerRef = useRef(null);
  const shownSection = useRef(null);
  useEffect(() => {
    const main = mainRef.current, inner = innerRef.current;
    if (!main || !inner || shownSection.current === current.id) return;
    const first = shownSection.current === null;
    shownSection.current = current.id;
    if (!first) main.scrollTop = 0;
    const content = inner.querySelector('.cfg-content');
    reveal([inner.querySelector('.setp-title'), ...(content ? content.children : [])].slice(0, 12), { step: 0.03 });
  }, [current.id]);
  const needle = q.trim().toLowerCase();
  const fits = (x) => !needle || (x.title + ' ' + (x.hint || '') + ' ' + (x.kw || '')).toLowerCase().includes(needle);
  const groups = [];
  for (const x of sections.filter(fits)) {
    const g = groups.find((y) => y.title === (x.group || ''));
    if (g) g.items.push(x); else groups.push({ title: x.group || '', items: [x] });
  }
  return html`<div class=${'setp cfg-page ' + kind + '-settings-page'}>
    <aside class="setp-nav cfg-aside">
      <button class="setp-back" onClick=${onBack}><${Icon} name="chevron-left" />Назад</button>
      <div class="cfg-ident">${icon}<div class="cfg-ident-text"><b class="ellipsis">${subtitle.split(' · ')[0]}</b>
        <span class="ellipsis">${title}${readOnly ? ' · только просмотр' : ''}</span></div></div>
      <label class="setp-search"><${Icon} name="search" /><input value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Поиск по настройкам" aria-label="Поиск по настройкам" /></label>
      <nav class="cfg-nav" aria-label="Разделы настроек">${groups.map((g) => html`<div key=${g.title} class="setp-group">
        ${g.title ? html`<div class="setp-h">${g.title}</div>` : null}
        ${g.items.map((x) => html`<button key=${x.id} class=${'setp-item cfg-nav-item' + (x.id === current.id ? ' on' : '')}
          aria-current=${x.id === current.id ? 'page' : null} onClick=${() => go(x.id)}><${Icon} name=${x.icon} /><span class="grow ellipsis">${x.title}</span>
          ${x.keys?.some((k) => draft?.patch && k in draft.patch) ? html`<span class="cfg-dot" title="Есть несохранённые изменения"></span>` : null}</button>`)}
      </div>`)}</nav>
      ${needle && !groups.length ? html`<div class="setp-empty">Ничего не нашлось</div>` : null}
    </aside>
    <main class="setp-main cfg-main" ref=${mainRef}>
      <div class=${'setp-inner cfg-inner' + (current.wide ? ' wide' : '')} ref=${innerRef} key=${current.id}>
        <header class="setp-title"><h1>${current.title}</h1>${current.hint ? html`<p>${current.hint}</p>` : null}</header>
        <div class="cfg-content">${children(current.id)}</div>
      </div>
      ${readOnly ? null : html`<footer class=${'cfg-savebar' + (dirty ? ' dirty' : '')} role="region" aria-label="Сохранение настроек">
        ${dirty ? html`<span class="cfg-save-state"><i class="cfg-dot"></i>Есть несохранённые изменения</span>
          <button class="btn" disabled=${busy} onClick=${() => D.discard()}>Отменить</button>
          <button class="btn primary" disabled=${busy} onClick=${save}>${busy ? 'Сохранение…' : 'Сохранить'}</button>`
        : html`<span class="cfg-save-state"><${Icon} name="check" size=${14} />Все изменения сохранены</span>`}
      </footer>`}
    </main>
  </div>`;
}

const AVATARS = ['🪐', '💼', '🏠', '🚀', '📚', '🎯', '🌿', '🧪', '🎨', '🛠️'];

function ProjectGeneral({ p, owner, can }) {
  const uploadSvg = async (picked) => {
    try {
      const file = picked || await pickFile('.svg,image/svg+xml');
      if (!file) return;
      if (file.size > SVG_LIMIT) return toast('SVG больше 64 КБ — упростите файл', true);
      const text = await file.text();
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') return toast('Это не SVG-файл', true);
      D.updateFolder(p.id, { icon: '', iconImage: 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))) });
    } catch (e) { toast('Не удалось загрузить SVG: ' + e.message, true); }
  };
  const letter = !p.icon && !p.iconImage;
  return html`<${U.Group} label="Проект" flush>
      <div class="cfg-identity"><${ProjectTile} p=${p} size=${48} /><div class="grow col" style="gap:12px;min-width:0"><${ProjectFields} p=${p} owner=${owner} /></div></div>
    <//>
    ${owner ? html`<${U.Group} label="Аватарка" hint="Эмодзи, свой SVG до 64 КБ или первая буква названия" flush>
      <div class="space-icon-pick">
        <button type="button" aria-label="Буква названия" title="Буква названия" class=${'space-icon cfg-letter' + (letter ? ' on' : '')} onClick=${() => D.updateFolder(p.id, { icon: '', iconImage: '' })}>${(p.name || '?').trim().charAt(0).toUpperCase()}</button>
        ${AVATARS.map((i) => html`<button type="button" aria-label=${i} class=${'space-icon' + (p.icon === i && !p.iconImage ? ' on' : '')} onClick=${() => D.updateFolder(p.id, { icon: i, iconImage: '' })}>${i}</button>`)}
      </div>
      <div class="cfg-upload"><${DS.FileUpload} compact accept=".svg,image/svg+xml" title="Перетащите SVG или нажмите, чтобы выбрать" hint="До 64 КБ" onFiles=${(f) => uploadSvg(f[0])} /></div><//>` : html`<span class="muted small">Основные настройки меняет Архитектор пространства</span>`}
    ${can ? html`<${U.Group} label="Шаблон"><${U.Row} icon="copy" title="Шаблон проекта" detail="Новые проекты можно будет создать с его типами, таскфлоу, полями и правилами">
      <${Toggle} on=${!!p.template} label="Шаблон проекта" onChange=${(v) => D.updateFolder(p.id, { template: v })} /><//><//>` : null}
    ${owner ? html`<${U.Group} label="Опасная зона" class="danger-zone"><${U.Row} icon="trash-2" tone="var(--red)" title="Удалить проект" detail="Страницы и папки проекта удалятся без возможности восстановления">
      <button class="btn danger-ghost" onClick=${async () => { D.discard(); if (await removeFolder(p)) open({ type: 'dashboard' }); }}>Удалить проект</button><//><//>` : null}`;
}

const PROJECT_SECTIONS = [
  { id: 'general', group: 'Проект', title: 'Основное', icon: 'settings', keys: ['name', 'code', 'icon', 'iconImage', 'template'], hint: 'Название, код задач и аватарка.' },
  { id: 'members', group: 'Проект', title: 'Участники и доступ', icon: 'users', kw: 'роли права доступ', hint: 'Доступ к этому проекту. Изменения применяются сразу.' },
  { id: 'invites', group: 'Проект', title: 'Приглашения по ссылке', icon: 'link', inviter: true, hint: 'Кто открыл ссылку и что ответил.' },
  { id: 'types', group: 'Работа', title: 'Типы и правила', icon: 'layers', keys: ['types', 'customTypes', 'typeConfig', 'rules'], kw: 'сборник история задача ошибка подзадача обязательные поля', hint: 'Какие элементы ведутся в проекте и кто может их менять.' },
  { id: 'workflows', group: 'Работа', title: 'Таскфлоу', icon: 'waypoints', keys: ['workflows', 'statuses'], kw: 'статусы этапы переходы жизненный цикл', hint: 'Этапы и переходы для каждого типа элементов.' },
  { id: 'roles', group: 'Работа', title: 'Роли', icon: 'user-round-check', keys: ['roles'], hint: 'Кто работает на этапах таскфлоу и выполняет переходы.' },
  { id: 'templates', group: 'Работа', title: 'Шаблоны задач', icon: 'file-plus', keys: ['templates'], hint: 'Заготовки, из которых создаются задачи.' },
  { id: 'fields', group: 'Данные', title: 'Поля', icon: 'sliders-horizontal', keys: ['fields'], hint: 'Свои поля элементов проекта.' },
  { id: 'versions', group: 'Данные', title: 'Версии и категории', icon: 'bookmark', keys: ['versions', 'categories'], kw: 'вехи гант', hint: 'Версии ПО, вехи и функциональные области.' },
  { id: 'attributes', group: 'Данные', title: 'Атрибуты', icon: 'scroll', keys: ['attributes'], kw: 'заказчик стандарты паспорт', hint: 'Паспорт изделия: заказчик, исполнение, стандарты.' },
  { id: 'webhooks', group: 'Интеграции', title: 'Вебхуки', icon: 'send', keys: ['webhooks'], manager: true, hint: 'Сообщения внешним системам о событиях задач.' },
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
  return html`<${U.Group} label=${'Проекты · ' + list.length} hint=${`Код задач делает ключи уникальными: ${list[0]?.code || 'SYNT'}-1, ${list[0]?.code || 'SYNT'}-2…`}
      action=${owner && list.length ? html`<button class="btn small" onClick=${() => newProjectDialog(s.id)}><${Icon} name="plus" size=${13} />Проект</button>` : null}>
    ${list.map((p) => {
      const pages = S.pagesOfProject(p.id).length, tasks = S.db.tasks.filter((t) => t.projectId === p.id).length;
      return html`<${U.Row} key=${p.id + (p.code || '')} class="project-list-row" lead=${html`<${ProjectTile} p=${p} size=${28} />`} title=${p.name} label=${`Настройки проекта «${p.name}»`}
        detail=${`${pages} ${plural(pages, 'страница', 'страницы', 'страниц')} · ${tasks} ${plural(tasks, 'задача', 'задачи', 'задач')}`} onClick=${() => projectSettings(p.id)}>
        ${p.code ? html`<span class="proj-code">${p.code}</span>` : null}<//>`;
    })}
    ${!list.length ? html`<${U.Empty} icon="kanban" title="Проектов пока нет" text="Проект — отдельная структура папок и страниц со своими задачами."
      action=${owner ? html`<button class="btn primary" onClick=${() => newProjectDialog(s.id)}><${Icon} name="plus" size=${14} />Новый проект</button>` : null} />` : null}
  <//>`;
}

function Mcp({ s, owner }) {
  S.useData();
  const m = s.mcp || {};
  const set = (patch) => D.updateSpace(s.id, { mcp: { ...m, ...patch } });
  const toggleIn = (key, id, blocked) => { const v = new Set(m[key] || []); blocked ? v.add(id) : v.delete(id); set({ [key]: [...v] }); };
  const blockedPages = (m.pages || []).map((id) => S.page(id)).filter(Boolean);
  const candidates = S.db.pages.filter((p) => p.spaceId === s.id && !(m.pages || []).includes(p.id));
  const [pick, setPick] = useState('');
  return html`<${U.Group} label="Доступ" hint="Действует на агентов всех участников: Claude Code, Codex, Cursor и другие">
      <${U.Row} icon="waypoints" title="Доступ агентов к пространству" detail="Выключите — и агенты не увидят здесь ничего">
        <${Toggle} on=${!m.off} disabled=${!owner} label="Доступ агентов к пространству" onChange=${(v) => set({ off: !v })} /><//>
    <//>
    ${!m.off ? html`
      <${U.Group} label="Проекты">${S.projects(s.id).map((p) => html`<${U.Row} key=${p.id} icon="kanban" title=${p.name} detail=${(m.projects || []).includes(p.id) ? 'Закрыт для агентов' : 'Открыт'}>
          <${Toggle} on=${!(m.projects || []).includes(p.id)} disabled=${!owner} label=${'Агенты видят проект ' + p.name} onChange=${(v) => toggleIn('projects', p.id, !v)} /><//>`)}
        ${!S.projects(s.id).length ? html`<${U.Empty} icon="kanban" title="Проектов нет" />` : null}<//>
      <${U.Group} label="Закрытые страницы">${blockedPages.map((p) => html`<${U.Row} key=${p.id} lead=${p.icon || html`<${Icon} name="file-text" size=${16} />`} title=${S.title(p)}>
          ${owner ? html`<button class="btn small" onClick=${() => toggleIn('pages', p.id, false)}>Открыть</button>` : null}<//>`)}
        ${owner ? html`<div class="sr"><select class="select grow" value=${pick} aria-label="Страница, которую закрыть" onChange=${(e) => setPick(e.target.value)}>
            <option value="">Выберите страницу…</option>${candidates.map((p) => html`<option value=${p.id}>${S.title(p)}</option>`)}</select>
          <button class="btn" disabled=${!pick} onClick=${() => { toggleIn('pages', pick, true); setPick(''); }}>Закрыть</button></div>` : null}
        ${!owner && !blockedPages.length ? html`<${U.Empty} icon="file-text" title="Нет закрытых страниц" />` : null}<//>` : null}`;
}

const SPACE_SECTIONS = [
  { id: 'general', group: 'Пространство', title: 'Общие', icon: 'settings', keys: ['name', 'icon', 'iconImage', 'type'], hint: 'Название, иконка и тип пространства.' },
  { id: 'members', group: 'Пространство', title: 'Участники', icon: 'users', hint: 'Роли и доступ к проектам применяются сразу.' },
  { id: 'invites', group: 'Пространство', title: 'Приглашения по ссылке', icon: 'link', inviter: true, hint: 'Кто открыл ссылку и что ответил.' },
  { id: 'projects', group: 'Содержимое', title: 'Проекты', icon: 'kanban', hint: 'Откройте проект, чтобы настроить его типы, таскфлоу и шаблоны.' },
  { id: 'mcp', group: 'Содержимое', title: 'Artifact MCP', icon: 'waypoints', keys: ['mcp'], hint: 'Что видят ИИ-агенты участников.' },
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
