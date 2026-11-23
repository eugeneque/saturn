// Artifact Wiki — конструктор вики-систем. Отдельно от «Документации» (страницы редактора) и от задач:
// вики — сайт базы знаний проекта или пространства, как справочный центр: главная со списком статей, фильтр по
// тегам и поиск, слева — дерево разделов, статья — заголовок, вводная, теги, время чтения и блоки.
// Блоки: текст, заголовки, списки, цитата, выноска, код, иллюстрация, разделитель, FAQ и карточки страниц.
// Ссылки на другие страницы вики — [текст](wiki:id) (кнопка «Ссылка на страницу» или «[[» в тексте); у статьи
// видно, кто на неё ссылается. Виджетов и комментариев на вики нет — это не страница редактора.
// Сервер: saturnadmin/src/wiki.ts (очистка блоков) и workspace.ts (права как у задач проекта).
import { useEffect, useMemo, useRef, useState } from '../vendor/preact-htm.js';
import { upload } from './api.js';
import * as S from './store.js';
import { confirmBox, html, Icon, menu, modal, pickFile, relative, toast } from './ui.js';
import { open } from './workspace.js';

const plural = (n, a, b, c) => { const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? b : c; };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
export const wikiTitle = (p) => (p?.title ? p.title : 'Без названия');

/** Где живёт раздел «Wiki»: id маршрута — проект или пространство. */
export function wikiPlace(id) {
  const f = S.folder(id);
  if (f?.type === 'project') return { spaceId: f.spaceId, projectId: f.id, name: f.name, project: f };
  const s = S.space(id);
  return s ? { spaceId: s.id, projectId: null, name: s.name, project: null } : null;
}
/** Маршрут к списку вики, где лежит эта вики. */
export const hubRoute = (w) => ({ type: 'wikis', id: w.projectId || w.spaceId });

// MARK: - Текст: **жирный**, *курсив*, `код`, [ссылка](https://…) и [ссылка](wiki:id)

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|\*[^*\s\n][^*\n]*\*)/g;
function inline(text) {
  const out = [];
  let last = 0;
  for (const m of String(text || '').matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(html`<strong>${t.slice(2, -2)}</strong>`);
    else if (t.startsWith('`')) out.push(html`<code>${t.slice(1, -1)}</code>`);
    else if (t.startsWith('[')) {
      const [, label, href] = t.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (href.startsWith('wiki:')) {
        const target = S.wikiPage(href.slice(5));
        out.push(target
          ? html`<a class="wiki-link" href=${'#/wikiPage/' + target.id} onClick=${(e) => { e.preventDefault(); open({ type: 'wikiPage', id: target.id }); }}>${label}</a>`
          : html`<span class="wiki-link gone" title="Страница удалена">${label}</span>`);
      } else if (/^(https?:|mailto:)/i.test(href)) out.push(html`<a href=${href} target="_blank" rel="noopener noreferrer">${label}</a>`);
      else out.push(label);
    } else out.push(html`<em>${t.slice(1, -1)}</em>`);
    last = m.index + t.length;
  }
  if (last < String(text || '').length) out.push(text.slice(last));
  // Одиночный перевод строки — <br>.
  return out.flatMap((x) => (typeof x === 'string' ? x.split('\n').flatMap((s, i) => (i ? [html`<br />`, s] : [s])) : [x]));
}
const paragraphs = (text) => String(text || '').split(/\n{2,}/).filter((x) => x.trim());
/** Обычный текст без разметки — для поиска и времени чтения. */
const plainText = (s) => String(s || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`]/g, '');

function pageText(p) {
  const parts = [p.title, p.summary];
  for (const b of p.blocks || []) {
    parts.push(b.text, b.caption, b.title);
    for (const x of b.items || []) parts.push(typeof x === 'string' ? x : `${x.q} ${x.a}`);
    for (const r of b.rows || []) parts.push(r.join(' '));
  }
  return plainText(parts.filter(Boolean).join(' '));
}
export const readMinutes = (p) => Math.max(1, Math.round(pageText(p).split(/\s+/).filter(Boolean).length / 180));
/** Обложка для списка: своя или первая иллюстрация статьи. */
const thumbOf = (p) => p.cover || (p.blocks || []).find((b) => b.type === 'image' && b.url)?.url || '';
/** На какие страницы вики ссылается статья. */
export function linksOf(p) {
  const out = new Set();
  const scan = (s) => { if (typeof s === 'string') for (const m of s.matchAll(/\]\(wiki:([\w-]+)\)/g)) out.add(m[1]); };
  for (const b of p.blocks || []) {
    scan(b.text); scan(b.caption);
    for (const x of b.items || []) typeof x === 'string' ? scan(x) : (scan(x?.q), scan(x?.a));
    for (const r of b.rows || []) r.forEach(scan);
    for (const id of b.pages || []) out.add(id);
  }
  out.delete(p.id);
  return [...out];
}
export const backlinks = (p) => S.db.wikiPages.filter((x) => x.wikiId === p.wikiId && x.id !== p.id && linksOf(x).includes(p.id));
/** Цепочка родителей страницы (без неё самой), от корня. */
export function wikiPath(p) {
  const out = [];
  for (let x = S.wikiPage(p?.parentId), i = 0; x && i < 50; x = S.wikiPage(x.parentId), i++) out.unshift(x);
  return out;
}
const descendants = (p) => { const out = new Set([p.id]); for (let grew = true; grew;) { grew = false; for (const x of S.wikiPagesOf(p.wikiId)) if (!out.has(x.id) && out.has(x.parentId)) { out.add(x.id); grew = true; } } return out; };

// MARK: - Действия

/** Выбор страницы вики: меню с поиском. exclude — id, которых не показывать. */
export function pickWikiPage(anchor, wikiId, onPick, { exclude = [], allowNew = false, title = 'Страницы вики' } = {}) {
  const skip = new Set(exclude);
  const pages = S.wikiPagesOf(wikiId).filter((p) => !skip.has(p.id));
  menu(anchor, [
    { header: title },
    ...pages.map((p) => ({ label: wikiTitle(p), icon: p.icon ? html`<span>${p.icon}</span>` : 'file-text', note: wikiPath(p).map(wikiTitle).join(' › ') || undefined, action: () => onPick(p) })),
    ...(allowNew ? ['-', { label: 'Новая страница…', icon: 'plus', action: () => { const p = S.createWikiPage(wikiId, null, { title: 'Новая страница' }); if (p) onPick(p); } }] : []),
    ...(!pages.length && !allowNew ? [{ label: 'Других страниц пока нет', disabled: true }] : []),
  ], { search: pages.length > 6, width: 300 });
}

export function newWikiPage(wikiId, parentId = null) {
  const p = S.createWikiPage(wikiId, parentId, { title: '' });
  if (p) open({ type: 'wikiPage', id: p.id, tab: 'edit' });
}

export async function removeWikiPage(p) {
  const kids = descendants(p).size - 1;
  if (!await confirmBox(`Удалить «${wikiTitle(p)}»?`, kids ? `Вместе с ней удалятся вложенные страницы (${kids}). Ссылки на них станут неактивными.` : 'Ссылки на неё с других страниц станут неактивными.')) return false;
  const back = p.parentId ? { type: 'wikiPage', id: p.parentId } : { type: 'wiki', id: p.wikiId };
  S.deleteWikiPage(p.id);
  open(back);
  return true;
}

/** Создание и настройка вики: название, описание, значок; при создании — заготовка разделов. */
function WikiDialog({ close, place, w }) {
  const [name, setName] = useState(w?.name || '');
  const [description, setDescription] = useState(w?.description || '');
  const [icon, setIcon] = useState(w?.icon || '📘');
  const [preset, setPreset] = useState('help');
  const ICONS = ['📘', '📚', '🧭', '🛠️', '🚀', '💡', '🧪', '📐', '🗂️', '🪐'];
  const submit = (e) => {
    e.preventDefault();
    const data = { name: name.trim() || 'Wiki', description: description.trim(), icon };
    if (w) { S.updateWiki(w.id, data); close(); return; }
    const created = S.createWiki(place.spaceId, place.projectId, data);
    if (preset === 'help') seedHelpCenter(created.id);
    close();
    open({ type: 'wiki', id: created.id });
  };
  return html`<form onSubmit=${submit}>
    <div class="modal-head"><div style="font-weight:600;font-size:15px">${w ? 'Настройки вики' : 'Новая вики'}</div></div>
    <div class="modal-body" style="display:flex;flex-direction:column;gap:10px">
      <div class="space-icon-pick">${ICONS.map((i) => html`<button type="button" key=${i} class=${'space-icon' + (icon === i ? ' on' : '')} onClick=${() => setIcon(i)}>${i}</button>`)}</div>
      <input class="input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder="Например, «Справочный центр»" autofocus maxlength="120" />
      <textarea class="input wiki-textarea" rows="3" value=${description} onInput=${(e) => setDescription(e.target.value)} placeholder="Коротко: о чём эта вики и для кого" maxlength="1000"></textarea>
      ${w ? null : html`<div class="space-type">
        ${[{ id: 'help', ic: 'book-open', t: 'Справочный центр', d: 'Разделы «Начало работы» и «Вопросы и ответы» с примерами блоков.' }, { id: 'empty', ic: 'file', t: 'Пустая', d: 'Только главная — разделы добавите сами.' }].map((o) => html`
          <button type="button" key=${o.id} class=${'space-type-card' + (preset === o.id ? ' on' : '')} onClick=${() => setPreset(o.id)}>
            <span class="ico"><${Icon} name=${o.ic} /></span><span class="st-title">${o.t}</span><span class="st-sub">${o.d}</span>
          </button>`)}
      </div>`}
    </div>
    <div class="modal-foot">
      <button type="button" class="btn" onClick=${close}>Отмена</button>
      <button class="btn primary" disabled=${!name.trim()}>${w ? 'Сохранить' : 'Создать'}</button>
    </div>
  </form>`;
}
export const newWikiDialog = (place) => modal((close) => html`<${WikiDialog} close=${close} place=${place} />`);
export const wikiSettings = (w) => modal((close) => html`<${WikiDialog} close=${close} w=${w} />`);

export async function removeWiki(w) {
  const n = S.wikiPagesOf(w.id).length;
  if (!await confirmBox(`Удалить вики «${w.name}»?`, `Удалятся все её страницы (${n}). Восстановить их не получится.`)) return;
  S.deleteWiki(w.id);
  open(hubRoute(w));
}

/** Заготовка справочного центра: два раздела со ссылками друг на друга и блок FAQ. */
function seedHelpCenter(wikiId) {
  const b = (type, extra = {}) => ({ id: uid(), type, ...extra });
  const start = S.createWikiPage(wikiId, null, { title: 'Начало работы', icon: '🚀', label: 'Руководство', tags: ['Основы'], summary: 'С чего начать: как устроена эта вики и где искать ответы.' });
  const faq = S.createWikiPage(wikiId, null, { title: 'Вопросы и ответы', icon: '💬', label: 'FAQ', tags: ['Основы'], summary: 'Короткие ответы на частые вопросы.' });
  S.updateWikiPage(start.id, { blocks: [
    b('text', { text: 'Эта вики — база знаний команды: здесь живут руководства, правила и ответы на частые вопросы. Каждая страница может ссылаться на другие — так знания связываются между собой.' }),
    b('h2', { text: 'Как устроена вики' }),
    b('bullets', { items: ['Разделы слева — это страницы верхнего уровня, внутри них — вложенные статьи.', 'Теги помогают отфильтровать статьи на главной.', `Частые вопросы собраны в разделе [Вопросы и ответы](wiki:${faq.id}).`] }),
    b('callout', { tone: 'tip', text: 'Чтобы сослаться на другую страницу, наберите **[[** в тексте или нажмите «Ссылка на страницу» на панели правки.' }),
    b('cards', { title: 'Что почитать дальше', pages: [faq.id] }),
  ] }, { now: true });
  S.updateWikiPage(faq.id, { blocks: [
    b('faq', { title: 'Частые вопросы', items: [
      { id: uid(), q: 'Чем вики отличается от документации проекта?', a: 'Документация — рабочие страницы проекта с виджетами и обсуждениями. Вики — опубликованная база знаний: статьи, иллюстрации и ответы на вопросы, без комментариев.' },
      { id: uid(), q: 'Кто может править вики?', a: 'Участники с правом записи в проект (для вики пространства — участники без ограничений по проектам). Остальные только читают.' },
      { id: uid(), q: 'Как добавить иллюстрацию?', a: 'Нажмите «Редактировать», затем «+» → «Иллюстрация», или просто вставьте картинку из буфера обмена в текстовый блок.' },
    ] }),
    b('text', { text: `Не нашли ответ? Начните с раздела [Начало работы](wiki:${start.id}).` }),
  ] }, { now: true });
}

// MARK: - Список вики (проекта или пространства)

export function WikiHub({ id }) {
  S.useData();
  const place = wikiPlace(id);
  if (!place) return html`<div class="empty-state">Проект или пространство недоступны</div>`;
  const list = S.wikisOf(place.spaceId, place.projectId);
  const space = S.space(place.spaceId);
  const canCreate = place.project ? !(space?.shared && space.projectPermissions?.[place.projectId] === 'read') : !space?.shared || !space.projects;
  return html`<div class="wiki-scroll"><div class="wiki-hub">
    <div class="wiki-eyebrow">Artifact Wiki · ${place.name}</div>
    <h1 class="wiki-h1">Вики</h1>
    <p class="wiki-lead">Базы знаний ${place.project ? 'проекта' : 'пространства'}: руководства, справка и ответы на частые вопросы. Отдельно от документации и задач — со своими разделами, ссылками между страницами и иллюстрациями.</p>
    <div class="wiki-hub-grid">
      ${list.map((w) => {
        const pages = S.wikiPagesOf(w.id), last = Math.max(w.updated || 0, ...pages.map((p) => p.updated || 0));
        return html`<button key=${w.id} class="wiki-hub-card" onClick=${() => open({ type: 'wiki', id: w.id })}>
          <span class="wiki-hub-icon">${w.icon || '📘'}</span>
          <span class="wiki-hub-name">${w.name}</span>
          ${w.description ? html`<span class="wiki-hub-desc">${w.description}</span>` : null}
          <span class="wiki-hub-meta">${pages.length} ${plural(pages.length, 'страница', 'страницы', 'страниц')}${last ? ' · ' + relative(last) : ''}${w.readOnly ? ' · только чтение' : ''}</span>
        </button>`;
      })}
      ${canCreate ? html`<button class="wiki-hub-card wiki-hub-new" onClick=${() => newWikiDialog(place)}>
        <span class="wiki-hub-plus"><${Icon} name="plus" /></span><span class="wiki-hub-name">Новая вики</span>
        <span class="wiki-hub-desc">Справочный центр, онбординг, регламенты — сколько угодно отдельных вики.</span>
      </button>` : null}
    </div>
    ${!list.length && !canCreate ? html`<div class="empty-state">Вики здесь пока нет</div>` : null}
  </div></div>`;
}

// MARK: - Главная вики: как «Guides & tutorials» — фильтр по тегам, поиск, список статей

export function WikiHome({ id }) {
  S.useData();
  const w = S.wiki(id);
  const [tag, setTag] = useState('');
  const [query, setQuery] = useState('');
  if (!w) return html`<div class="empty-state">Вики удалена или недоступна</div>`;
  const edit = S.canEditWiki(w);
  const pages = S.wikiPagesOf(w.id);
  const tags = [...new Set(pages.flatMap((p) => p.tags || []))].sort((a, b) => a.localeCompare(b, 'ru'));
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = pages
    .filter((p) => !tag || (p.tags || []).includes(tag))
    .filter((p) => !words.length || words.every((x) => pageText(p).toLocaleLowerCase().includes(x)))
    .sort((a, b) => (query || tag ? (b.updated || 0) - (a.updated || 0) : wikiOrder(a) - wikiOrder(b)));
  const place = wikiPlace(w.projectId || w.spaceId);
  const more = (e) => menu(e.currentTarget, [
    { label: 'Настройки вики…', icon: 'settings', action: () => wikiSettings(w) },
    '-', { label: 'Удалить вики', icon: 'trash-2', danger: true, action: () => removeWiki(w) }], { align: 'end', width: 220 });
  return html`<div class="wiki-scroll"><div class="wiki-home">
    <div class="wiki-home-top">
      <button class="wiki-eyebrow link" onClick=${() => open(hubRoute(w))}>Artifact Wiki · ${place?.name || ''}</button>
      <span class="grow"></span>
      ${edit ? html`<button class="btn small" onClick=${() => newWikiPage(w.id)}><${Icon} name="plus" size=${13} /> Страница</button>
        <button class="icon-btn" title="Ещё" onClick=${more}><${Icon} name="ellipsis" /></button>` : html`<span class="wiki-badge"><${Icon} name="eye-off" size=${12} /> Только чтение</span>`}
    </div>
    <h1 class="wiki-h1">${w.icon ? html`<span class="wiki-h1-icon">${w.icon}</span>` : null}${w.name}</h1>
    ${w.description ? html`<p class="wiki-lead">${w.description}</p>` : null}
    <div class="wiki-filters">
      <label class="wiki-search"><${Icon} name="search" /><input value=${query} onInput=${(e) => setQuery(e.target.value)} placeholder="Поиск по вики" onKeyDown=${(e) => e.key === 'Escape' && setQuery('')} /></label>
      <button class=${'wiki-chip' + (!tag ? ' on' : '')} onClick=${() => setTag('')}>Все</button>
      ${tags.map((t) => html`<button key=${t} class=${'wiki-chip' + (tag === t ? ' on' : '')} onClick=${() => setTag(tag === t ? '' : t)}>${t}</button>`)}
      ${tag || query ? html`<button class="wiki-clear" onClick=${() => { setTag(''); setQuery(''); }}>Сбросить</button>` : null}
      <span class="grow"></span>
      <span class="wiki-count">${shown.length} ${plural(shown.length, 'страница', 'страницы', 'страниц')}</span>
    </div>
    <div class="wiki-list">
      ${shown.map((p) => html`<${WikiRow} key=${p.id} p=${p} />`)}
      ${!pages.length ? html`<div class="wiki-empty">
        <div class="wiki-empty-title">В вики пока нет страниц</div>
        <div class="muted">${edit ? 'Создайте первую статью — разделы появятся слева, а здесь будет их список.' : 'Авторы ещё не добавили статьи.'}</div>
        ${edit ? html`<button class="btn primary" style="margin-top:14px" onClick=${() => newWikiPage(w.id)}><${Icon} name="plus" size=${13} /> Новая страница</button>` : null}
      </div>` : !shown.length ? html`<div class="wiki-empty"><div class="muted">Ничего не нашлось</div></div>` : null}
    </div>
  </div></div>`;
}

/** Порядок «как в дереве»: раздел, затем его статьи. */
function wikiOrder(p) {
  const chain = [...wikiPath(p), p];
  return chain.reduce((acc, x, i) => acc + (siblingsIndex(x) + 1) / Math.pow(64, i), 0);
}
const siblingsIndex = (p) => S.wikiPagesOf(p.wikiId, p.parentId ?? null).findIndex((x) => x.id === p.id);

function WikiRow({ p }) {
  const thumb = thumbOf(p), path = wikiPath(p);
  return html`<a class="wiki-row" href=${'#/wikiPage/' + p.id} onClick=${(e) => { e.preventDefault(); open({ type: 'wikiPage', id: p.id }); }}>
    <div class="grow" style="min-width:0">
      <div class="wiki-row-label">${p.label || (path.length ? path.map(wikiTitle).join(' › ') : 'Статья')}</div>
      <div class="wiki-row-title">${p.icon ? html`<span class="wiki-row-icon">${p.icon}</span>` : null}${wikiTitle(p)}</div>
      ${p.summary ? html`<div class="wiki-row-summary">${p.summary}</div>` : null}
      <div class="wiki-meta"><span class="wiki-meta-time"><${Icon} name="clock" size=${13} /> ${readMinutes(p)} мин чтения</span>${(p.tags || []).map((t) => html`<span key=${t} class="wiki-tag">${t}</span>`)}</div>
    </div>
    ${thumb ? html`<div class="wiki-thumb"><img src=${thumb} alt="" loading="lazy" /></div>` : null}
  </a>`;
}

// MARK: - Статья

export function WikiArticle({ id, tab }) {
  S.useData();
  const p = S.wikiPage(id);
  const w = p && S.wiki(p.wikiId);
  const canEdit = S.canEditWiki(w);
  const [editing, setEditing] = useState(tab === 'edit');
  useEffect(() => { setEditing(tab === 'edit' && canEdit); }, [id, tab]);
  useEffect(() => () => S.flushWikiPages(), [id]);
  if (!p || !w) return html`<div class="empty-state">Страница вики удалена или недоступна</div>`;
  const editMode = editing && canEdit;
  const toggle = () => { if (editMode) S.flushWikiPages(); setEditing(!editMode); open({ type: 'wikiPage', id, ...(editMode ? {} : { tab: 'edit' }) }); };
  const path = wikiPath(p);
  const more = (e) => menu(e.currentTarget, [
    { label: 'Новая подстраница', icon: 'file-plus', action: () => newWikiPage(w.id, p.id) },
    { label: 'Переместить в…', icon: 'folder-input', action: () => moveDialog(e, p) },
    { label: 'Скопировать ссылку', icon: 'link', action: () => navigator.clipboard?.writeText(location.origin + location.pathname + '#/wikiPage/' + p.id).then(() => toast('Ссылка скопирована')) },
    '-', { label: 'Удалить страницу', icon: 'trash-2', danger: true, action: () => removeWikiPage(p) }], { align: 'end', width: 230 });
  const heads = (p.blocks || []).filter((b) => (b.type === 'h2' || b.type === 'h3') && b.text);
  return html`<div class="wiki-scroll" key=${id}><div class=${'wiki-article' + (editMode ? ' editing' : '')}>
    <div class="wiki-main">
      <div class="wiki-crumbs">
        <button class="link" onClick=${() => open({ type: 'wiki', id: w.id })}>${w.icon ? w.icon + ' ' : ''}${w.name}</button>
        ${path.map((x) => html`<${Icon} name="chevron-right" size=${13} /><button class="link" onClick=${() => open({ type: 'wikiPage', id: x.id })}>${wikiTitle(x)}</button>`)}
        <span class="grow"></span>
        ${canEdit ? html`<button class=${'btn small' + (editMode ? ' primary' : '')} onClick=${toggle}><${Icon} name=${editMode ? 'check' : 'pencil'} size=${13} /> ${editMode ? 'Готово' : 'Редактировать'}</button>
          <button class="icon-btn" title="Ещё" onClick=${more}><${Icon} name="ellipsis" /></button>` : null}
      </div>
      ${editMode ? html`<${ArticleEditor} p=${p} />` : html`<${ArticleView} p=${p} />`}
      ${editMode ? null : html`<${ArticleFooter} p=${p} canEdit=${canEdit} />`}
    </div>
    ${!editMode && heads.length > 1 ? html`<aside class="wiki-toc">
      <div class="wiki-toc-title">На этой странице</div>
      ${heads.map((b) => html`<a key=${b.id} class=${'wiki-toc-item' + (b.type === 'h3' ? ' sub' : '')} href=${'#' + 'h-' + b.id} onClick=${(e) => { e.preventDefault(); document.getElementById('h-' + b.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>${plainText(b.text)}</a>`)}
    </aside>` : null}
  </div></div>`;
}

function moveDialog(e, p) {
  const skip = descendants(p);
  menu(e.currentTarget || e, [
    { header: 'Переместить в' },
    { label: 'Верхний уровень', icon: 'layers', key: !p.parentId ? '✓' : undefined, action: () => S.moveWikiPage(p.id, null, Date.now()) },
    ...S.wikiPagesOf(p.wikiId).filter((x) => !skip.has(x.id)).map((x) => ({ label: wikiTitle(x), icon: x.icon ? html`<span>${x.icon}</span>` : 'file-text', key: p.parentId === x.id ? '✓' : undefined, action: () => S.moveWikiPage(p.id, x.id, Date.now()) })),
  ], { search: S.wikiPagesOf(p.wikiId).length > 6, width: 280 });
}

function ArticleView({ p }) {
  const by = p.updatedBy?.name;
  return html`<article class="wiki-doc">
    <h1 class="wiki-title">${p.icon ? html`<span class="wiki-h1-icon">${p.icon}</span>` : null}${wikiTitle(p)}</h1>
    ${p.summary ? html`<p class="wiki-summary">${p.summary}</p>` : null}
    <div class="wiki-meta big">
      ${p.label ? html`<span class="wiki-tag strong">${p.label}</span>` : null}
      ${(p.tags || []).map((t) => html`<span key=${t} class="wiki-tag">${t}</span>`)}
      <span class="wiki-meta-time"><${Icon} name="clock" size=${14} /> ${readMinutes(p)} мин чтения</span>
      ${p.updated ? html`<span class="wiki-meta-time">Обновлено ${relative(p.updated)}${by ? ' · ' + by : ''}</span>` : null}
    </div>
    ${p.cover ? html`<figure class="wiki-cover"><img src=${p.cover} alt="" /></figure>` : null}
    <div class="wiki-body">${(p.blocks || []).map((b) => html`<${BlockView} key=${b.id} b=${b} p=${p} />`)}</div>
    ${!(p.blocks || []).length ? html`<p class="muted">Страница пока пустая.</p>` : null}
  </article>`;
}

function BlockView({ b, p }) {
  switch (b.type) {
    case 'text': return html`<div class="wb-text">${paragraphs(b.text).map((x) => html`<p>${inline(x)}</p>`)}</div>`;
    case 'h2': return html`<h2 class="wb-h2" id=${'h-' + b.id}>${inline(b.text)}</h2>`;
    case 'h3': return html`<h3 class="wb-h3" id=${'h-' + b.id}>${inline(b.text)}</h3>`;
    case 'bullets': return html`<ul class="wb-list">${(b.items || []).filter((x) => x.trim()).map((x) => html`<li>${inline(x)}</li>`)}</ul>`;
    case 'numbers': return html`<ol class="wb-list">${(b.items || []).filter((x) => x.trim()).map((x) => html`<li>${inline(x)}</li>`)}</ol>`;
    case 'quote': return html`<blockquote class="wb-quote">${paragraphs(b.text).map((x) => html`<p>${inline(x)}</p>`)}</blockquote>`;
    case 'callout': return html`<div class=${'wb-callout ' + (b.tone || 'info')}><span class="wb-callout-icon">${b.icon || CALLOUT[b.tone || 'info'].icon}</span><div>${paragraphs(b.text).map((x) => html`<p>${inline(x)}</p>`)}</div></div>`;
    case 'code': return html`<figure class="wb-code">${b.lang ? html`<figcaption>${b.lang}</figcaption>` : null}<pre><code>${b.text}</code></pre></figure>`;
    case 'image': return b.url ? html`<figure class=${'wb-image ' + (b.size || 'normal')}><img src=${b.url} alt=${b.alt || b.caption || ''} loading="lazy" />${b.caption ? html`<figcaption>${inline(b.caption)}</figcaption>` : null}</figure>` : null;
    case 'divider': return html`<hr class="wb-divider" />`;
    case 'faq': return html`<section class="wb-faq">
      ${b.title ? html`<h2 class="wb-h2" id=${'h-' + b.id}>${b.title}</h2>` : null}
      ${(b.items || []).filter((x) => x.q).map((x) => html`<details key=${x.id} class="wb-faq-item"><summary><span class="grow">${x.q}</span><${Icon} name="chevron-down" class="wb-faq-chev" /></summary>
        <div class="wb-faq-a">${paragraphs(x.a).map((t) => html`<p>${inline(t)}</p>`)}</div></details>`)}
    </section>`;
    case 'table': {
      const rows = (b.rows || []).filter((r) => r.some((x) => x.trim()));
      if (!rows.length) return null;
      const [head, ...body] = b.header === false ? [null, ...rows] : rows;
      return html`<figure class="wb-table"><div class="wb-table-scroll"><table>
        ${head ? html`<thead><tr>${head.map((x) => html`<th>${inline(x)}</th>`)}</tr></thead>` : null}
        <tbody>${body.map((r) => html`<tr>${r.map((x) => html`<td>${inline(x)}</td>`)}</tr>`)}</tbody>
      </table></div>${b.caption ? html`<figcaption>${inline(b.caption)}</figcaption>` : null}</figure>`;
    }
    case 'cards': {
      const pages = (b.pages || []).map(S.wikiPage).filter(Boolean);
      if (!pages.length) return null;
      return html`<section class="wb-cards">${b.title ? html`<h3 class="wb-h3">${b.title}</h3>` : null}
        <div class="wb-cards-grid">${pages.map((x) => html`<${PageCard} key=${x.id} p=${x} />`)}</div></section>`;
    }
  }
  return null;
}

function PageCard({ p }) {
  const thumb = thumbOf(p);
  return html`<a class="wiki-card" href=${'#/wikiPage/' + p.id} onClick=${(e) => { e.preventDefault(); open({ type: 'wikiPage', id: p.id }); }}>
    ${thumb ? html`<div class="wiki-card-thumb"><img src=${thumb} alt="" loading="lazy" /></div>` : null}
    <div class="wiki-card-body">
      <div class="wiki-row-label">${p.label || 'Статья'}</div>
      <div class="wiki-card-title">${p.icon ? p.icon + ' ' : ''}${wikiTitle(p)}</div>
      ${p.summary ? html`<div class="wiki-card-summary">${p.summary}</div>` : null}
      <div class="wiki-meta"><span class="wiki-meta-time"><${Icon} name="clock" size=${12} /> ${readMinutes(p)} мин</span></div>
    </div>
  </a>`;
}

/** Низ статьи: вложенные страницы, обратные ссылки, соседние статьи. */
function ArticleFooter({ p, canEdit }) {
  const kids = S.wikiPagesOf(p.wikiId, p.id);
  const back = backlinks(p);
  const sibs = S.wikiPagesOf(p.wikiId, p.parentId ?? null), i = sibs.findIndex((x) => x.id === p.id);
  const prev = sibs[i - 1], next = sibs[i + 1];
  return html`<div class="wiki-foot">
    ${kids.length || canEdit ? html`<section>
      <div class="wiki-foot-h">В этом разделе</div>
      ${kids.length ? html`<div class="wb-cards-grid">${kids.map((x) => html`<${PageCard} key=${x.id} p=${x} />`)}</div>` : null}
      ${canEdit ? html`<button class="tree-add" style="margin-top:6px" onClick=${() => newWikiPage(p.wikiId, p.id)}><${Icon} name="plus" /><span>Добавить подстраницу</span></button>` : null}
    </section>` : null}
    ${back.length ? html`<section>
      <div class="wiki-foot-h"><${Icon} name="link" size=${13} /> Ссылаются на эту страницу · ${back.length}</div>
      <div class="wiki-backlinks">${back.map((x) => html`<a key=${x.id} class="wiki-backlink" href=${'#/wikiPage/' + x.id} onClick=${(e) => { e.preventDefault(); open({ type: 'wikiPage', id: x.id }); }}>
        <span>${x.icon || '📄'}</span><span class="grow ellipsis">${wikiTitle(x)}</span><span class="faint small">${wikiPath(x).map(wikiTitle).join(' › ')}</span></a>`)}</div>
    </section>` : null}
    ${prev || next ? html`<nav class="wiki-pager">
      ${prev ? html`<button class="wiki-pager-btn" onClick=${() => open({ type: 'wikiPage', id: prev.id })}><span class="faint small">← Назад</span><span>${wikiTitle(prev)}</span></button>` : html`<span></span>`}
      ${next ? html`<button class="wiki-pager-btn end" onClick=${() => open({ type: 'wikiPage', id: next.id })}><span class="faint small">Далее →</span><span>${wikiTitle(next)}</span></button>` : null}
    </nav>` : null}
  </div>`;
}

// MARK: - Правка статьи

const CALLOUT = { info: { icon: 'ℹ️', title: 'Сведения' }, tip: { icon: '💡', title: 'Совет' }, warning: { icon: '⚠️', title: 'Внимание' }, note: { icon: '📌', title: 'Заметка' } };
const BLOCK_TYPES = [
  { type: 'text', label: 'Текст', icon: 'text' },
  { type: 'h2', label: 'Заголовок', icon: 'heading-2' },
  { type: 'h3', label: 'Подзаголовок', icon: 'heading-3' },
  { type: 'bullets', label: 'Список', icon: 'list' },
  { type: 'numbers', label: 'Нумерованный список', icon: 'list-ordered' },
  { type: 'quote', label: 'Цитата', icon: 'quote' },
  { type: 'callout', label: 'Выноска', icon: 'info' },
  { type: 'code', label: 'Код', icon: 'code' },
  { type: 'image', label: 'Иллюстрация', icon: 'image' },
  { type: 'faq', label: 'FAQ — вопросы и ответы', icon: 'message-circle-question' },
  { type: 'cards', label: 'Карточки страниц', icon: 'layout-grid' },
  { type: 'table', label: 'Таблица', icon: 'table' },
  { type: 'divider', label: 'Разделитель', icon: 'minus' },
];
const freshBlock = (type) => {
  const b = { id: uid(), type };
  if (['text', 'h2', 'h3', 'quote', 'code', 'callout'].includes(type)) b.text = '';
  if (type === 'bullets' || type === 'numbers') b.items = [''];
  if (type === 'callout') b.tone = 'info';
  if (type === 'image') Object.assign(b, { url: '', caption: '', size: 'normal' });
  if (type === 'faq') Object.assign(b, { title: 'Частые вопросы', items: [{ id: uid(), q: '', a: '' }] });
  if (type === 'cards') Object.assign(b, { title: '', pages: [] });
  if (type === 'table') Object.assign(b, { header: true, caption: '', rows: [['', '', ''], ['', '', ''], ['', '', '']] });
  return b;
};
/** Текст переносится между блоками со строками и со списками. */
function convert(b, type) {
  const text = b.text ?? (b.items || []).join('\n');
  const n = freshBlock(type);
  n.id = b.id;
  if ('text' in n) n.text = type === 'h2' || type === 'h3' ? text.replace(/\n+/g, ' ') : text;
  if ('items' in n && type !== 'faq') n.items = text ? text.split('\n') : [''];
  return n;
}

async function uploadImage(file) {
  if (!file) return '';
  if (!/^image\//.test(file.type)) { toast('Нужна картинка: PNG, JPG, GIF, WebP или SVG', true); return ''; }
  if (file.size > 20 * 1024 * 1024) { toast('Картинка больше 20 МБ', true); return ''; }
  try { return (await upload(file)).url; } catch (e) { toast(e.message || 'Не удалось загрузить картинку', true); return ''; }
}

/** Активный текстовый ввод правки: панель форматирования действует на него. */
let focused = null;
function wrapSelection(before, after = before, placeholder = 'текст') {
  const el = focused;
  if (!el || !document.contains(el)) { toast('Поставьте курсор в текст блока'); return; }
  const { selectionStart: a, selectionEnd: z, value } = el;
  const sel = value.slice(a, z) || placeholder;
  setField(el, value.slice(0, a) + before + sel + after + value.slice(z), a + before.length, a + before.length + sel.length);
}
/** Вставка в поле с событием input — Preact видит правку как обычный ввод. */
function setField(el, value, from, to = from) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  el.setSelectionRange(from, to);
}
function insertWikiLink(anchor, wikiId, selfId, el = focused, replaceBefore = 0) {
  if (!el || !document.contains(el)) { toast('Поставьте курсор в текст блока'); return; }
  const { selectionStart: a0, selectionEnd: z } = el;
  pickWikiPage(anchor, wikiId, (p) => {
    const a = a0 - replaceBefore, value = el.value;
    const label = value.slice(a0, z) || wikiTitle(p);
    const link = `[${label}](wiki:${p.id})`;
    setField(el, value.slice(0, a) + link + value.slice(z), a + link.length);
  }, { exclude: [selfId], allowNew: true, title: 'Ссылка на страницу вики' });
}
function insertUrl() {
  const el = focused;
  if (!el || !document.contains(el)) { toast('Поставьте курсор в текст блока'); return; }
  const { selectionStart: a, selectionEnd: z, value } = el;
  const url = prompt('Адрес ссылки (https://…)', 'https://');
  if (!url || !/^(https?:\/\/|mailto:)\S+$/i.test(url.trim())) return;
  const label = value.slice(a, z) || url.trim();
  const link = `[${label}](${url.trim()})`;
  setField(el, value.slice(0, a) + link + value.slice(z), a + link.length);
}

/** Поле, растущее по содержимому. «[[» открывает выбор страницы; вставка картинки — блок иллюстрации. */
function Field({ value, onInput, placeholder, class: cls = '', mono = false, single = false, wikiId, selfId, onImage, autofocus }) {
  const ref = useRef();
  const fit = () => { const el = ref.current; if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; } };
  useEffect(fit, [value]);
  useEffect(() => { if (autofocus) ref.current?.focus(); }, []);
  const input = (e) => {
    let v = e.target.value;
    if (single) v = v.replace(/\n+/g, ' ');
    onInput(v);
    const el = e.target, at = el.selectionStart;
    if (wikiId && e.inputType?.startsWith('insert') && v.slice(at - 2, at) === '[[') insertWikiLink(el, wikiId, selfId, el, 2);
  };
  const paste = async (e) => {
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (!file || !onImage) return;
    e.preventDefault();
    const url = await uploadImage(file);
    if (url) onImage(url);
  };
  return html`<textarea ref=${ref} rows="1" class=${'wiki-field ' + cls + (mono ? ' mono' : '')} value=${value} placeholder=${placeholder}
    onInput=${input} onFocus=${(e) => { focused = e.target; }} onPaste=${paste} spellcheck=${!mono}
    onKeyDown=${(e) => { if (single && e.key === 'Enter') e.preventDefault(); if (mono && e.key === 'Tab') { e.preventDefault(); const el = e.target; setField(el, el.value.slice(0, el.selectionStart) + '  ' + el.value.slice(el.selectionEnd), el.selectionStart + 2); } }}></textarea>`;
}

function ArticleEditor({ p }) {
  const blocks = p.blocks || [];
  const [fresh, setFresh] = useState(null);
  const set = (patch) => S.updateWikiPage(p.id, patch);
  const setBlocks = (next) => set({ blocks: next });
  const patchBlock = (id, patch) => setBlocks(blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const insertAt = (index, type, extra = {}) => { const b = { ...freshBlock(type), ...extra }; setBlocks([...blocks.slice(0, index), b, ...blocks.slice(index)]); setFresh(b.id); return b; };
  const addMenu = (e, index) => menu(e.currentTarget, BLOCK_TYPES.map((t) => ({ label: t.label, icon: t.icon, action: () => insertAt(index, t.type) })), { width: 240, search: true });
  const tags = useMemo(() => (p.tags || []).join(', '), [p.id]);
  const [tagText, setTagText] = useState(tags);
  const setCover = async () => { const url = await uploadImage(await pickFile('image/*')); if (url) set({ cover: url }); };
  return html`<div class="wiki-editor">
    <div class="wiki-toolbar" role="toolbar" aria-label="Форматирование">
      <button class="icon-btn" title="Жирный (**текст**)" onMouseDown=${(e) => e.preventDefault()} onClick=${() => wrapSelection('**')}><b>Ж</b></button>
      <button class="icon-btn" title="Курсив (*текст*)" onMouseDown=${(e) => e.preventDefault()} onClick=${() => wrapSelection('*')}><i>К</i></button>
      <button class="icon-btn" title="Код (\`текст\`)" onMouseDown=${(e) => e.preventDefault()} onClick=${() => wrapSelection('`')}><${Icon} name="code" /></button>
      <span class="wiki-toolbar-sep"></span>
      <button class="btn small" onMouseDown=${(e) => e.preventDefault()} onClick=${(e) => insertWikiLink(e.currentTarget, p.wikiId, p.id)}><${Icon} name="book-open" size=${13} /> Ссылка на страницу</button>
      <button class="btn small" onMouseDown=${(e) => e.preventDefault()} onClick=${insertUrl}><${Icon} name="link" size=${13} /> Внешняя ссылка</button>
      <span class="grow"></span>
      <span class="faint small">Сохраняется автоматически</span>
    </div>

    <div class="wiki-edit-head">
      <div class="row" style="gap:8px">
        <input class="wiki-icon-input" value=${p.icon || ''} maxlength="4" placeholder="📄" title="Значок (эмодзи)" onInput=${(e) => set({ icon: e.target.value.trim() })} />
        <${Field} single value=${p.title || ''} onInput=${(v) => set({ title: v })} placeholder="Название страницы" class="wiki-title-input" autofocus=${!p.title} />
      </div>
      <${Field} value=${p.summary || ''} onInput=${(v) => set({ summary: v })} placeholder="Вводная: одно-два предложения о том, что внутри" class="wiki-summary-input" />
      <div class="wiki-edit-meta">
        <label><span>Метка</span><input class="input" value=${p.label || ''} maxlength="40" placeholder="Руководство, Статья, FAQ…" onInput=${(e) => set({ label: e.target.value })} /></label>
        <label class="grow"><span>Теги через запятую</span><input class="input" value=${tagText} placeholder="Основы, Безопасность" onInput=${(e) => { setTagText(e.target.value); set({ tags: [...new Set(e.target.value.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 12) }); }} /></label>
        <div class="wiki-cover-pick">
          <span>Обложка</span>
          ${p.cover ? html`<div class="row" style="gap:6px"><img src=${p.cover} alt="" /><button class="btn small" onClick=${setCover}>Заменить</button><button class="icon-btn" title="Убрать обложку" onClick=${() => set({ cover: '' })}><${Icon} name="x" /></button></div>`
            : html`<button class="btn small" onClick=${setCover}><${Icon} name="image" size=${13} /> Загрузить</button>`}
        </div>
      </div>
    </div>

    <div class="wiki-blocks">
      ${blocks.map((b, i) => html`<div key=${b.id} class="wiki-block-edit">
        <div class="wiki-block-gutter">
          <button class="icon-btn" title="Добавить блок выше" onClick=${(e) => addMenu(e, i)}><${Icon} name="plus" /></button>
          <button class="icon-btn" title="Действия с блоком" onClick=${(e) => menu(e.currentTarget, [
            { header: BLOCK_TYPES.find((t) => t.type === b.type)?.label },
            { label: 'Выше', icon: 'arrow-up', disabled: !i, action: () => { const n = [...blocks]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setBlocks(n); } },
            { label: 'Ниже', icon: 'arrow-down', disabled: i === blocks.length - 1, action: () => { const n = [...blocks]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; setBlocks(n); } },
            { label: 'Дублировать', icon: 'copy', action: () => setBlocks([...blocks.slice(0, i + 1), JSON.parse(JSON.stringify({ ...b, id: uid(), items: b.items?.map((x) => (typeof x === 'object' ? { ...x, id: uid() } : x)) })), ...blocks.slice(i + 1)]) },
            ...(['text', 'h2', 'h3', 'bullets', 'numbers', 'quote', 'callout', 'code'].includes(b.type) ? [{ label: 'Превратить в', icon: 'refresh-cw', items: BLOCK_TYPES.filter((t) => ['text', 'h2', 'h3', 'bullets', 'numbers', 'quote', 'callout', 'code'].includes(t.type) && t.type !== b.type).map((t) => ({ label: t.label, icon: t.icon, action: () => setBlocks(blocks.map((x) => (x.id === b.id ? convert(b, t.type) : x))) })) }] : []),
            '-', { label: 'Удалить блок', icon: 'trash-2', danger: true, action: () => setBlocks(blocks.filter((x) => x.id !== b.id)) }], { width: 220 })}><${Icon} name="grip-vertical" /></button>
        </div>
        <div class="grow" style="min-width:0"><${BlockEditor} b=${b} p=${p} autofocus=${fresh === b.id} patch=${(patch) => patchBlock(b.id, patch)}
          addImageAfter=${(url) => insertAt(i + 1, 'image', { url })} /></div>
      </div>`)}
      <button class="wiki-add-block" onClick=${(e) => addMenu(e, blocks.length)}><${Icon} name="plus" /> Добавить блок</button>
      ${!blocks.length ? html`<div class="wiki-quick">${['text', 'h2', 'image', 'faq', 'callout', 'cards'].map((t) => {
        const d = BLOCK_TYPES.find((x) => x.type === t);
        return html`<button key=${t} class="wiki-quick-btn" onClick=${() => insertAt(0, t)}><${Icon} name=${d.icon} /> ${d.label}</button>`;
      })}</div>` : null}
    </div>
  </div>`;
}

function BlockEditor({ b, p, patch, addImageAfter, autofocus }) {
  const common = { wikiId: p.wikiId, selfId: p.id, autofocus };
  switch (b.type) {
    case 'text': return html`<${Field} ...${common} value=${b.text} onInput=${(text) => patch({ text })} placeholder="Текст. **Жирный**, *курсив*, [[ — ссылка на страницу, вставьте картинку — появится иллюстрация" class="wb-text" onImage=${addImageAfter} />`;
    case 'h2': return html`<${Field} ...${common} single value=${b.text} onInput=${(text) => patch({ text })} placeholder="Заголовок" class="wb-h2" />`;
    case 'h3': return html`<${Field} ...${common} single value=${b.text} onInput=${(text) => patch({ text })} placeholder="Подзаголовок" class="wb-h3" />`;
    case 'quote': return html`<div class="wb-quote"><${Field} ...${common} value=${b.text} onInput=${(text) => patch({ text })} placeholder="Цитата" /></div>`;
    case 'bullets': case 'numbers': return html`<div class="wiki-list-edit">
      <span class="faint small">${b.type === 'bullets' ? 'Список' : 'Нумерованный список'} — каждый пункт с новой строки</span>
      <${Field} ...${common} value=${(b.items || []).join('\n')} onInput=${(v) => patch({ items: v.split('\n') })} placeholder="Первый пункт" />
    </div>`;
    case 'callout': return html`<div class=${'wb-callout ' + (b.tone || 'info')}>
      <button class="wb-callout-icon wiki-tone" title="Вид выноски" onClick=${(e) => menu(e.currentTarget, Object.entries(CALLOUT).map(([tone, c]) => ({ label: c.title, icon: html`<span>${c.icon}</span>`, key: (b.tone || 'info') === tone ? '✓' : undefined, action: () => patch({ tone, icon: '' }) })))}>${b.icon || CALLOUT[b.tone || 'info'].icon}</button>
      <div class="grow"><${Field} ...${common} value=${b.text} onInput=${(text) => patch({ text })} placeholder="Важное: совет, предупреждение или заметка" /></div>
    </div>`;
    case 'code': return html`<figure class="wb-code edit">
      <input class="wiki-lang" value=${b.lang || ''} placeholder="язык (например, bash)" maxlength="30" onInput=${(e) => patch({ lang: e.target.value })} />
      <${Field} ...${common} wikiId=${null} mono value=${b.text} onInput=${(text) => patch({ text })} placeholder="Код" />
    </figure>`;
    case 'divider': return html`<hr class="wb-divider" />`;
    case 'image': return html`<${ImageEditor} b=${b} patch=${patch} />`;
    case 'faq': return html`<${FaqEditor} b=${b} p=${p} patch=${patch} />`;
    case 'cards': return html`<${CardsEditor} b=${b} p=${p} patch=${patch} />`;
    case 'table': return html`<${TableEditor} b=${b} patch=${patch} />`;
  }
  return null;
}

function ImageEditor({ b, patch }) {
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const take = async (file) => { setBusy(true); const url = await uploadImage(file); setBusy(false); if (url) patch({ url }); };
  const byUrl = () => { const url = prompt('Адрес картинки (https://…)', 'https://'); if (url && /^https?:\/\/\S+$/i.test(url.trim())) patch({ url: url.trim() }); };
  if (!b.url) return html`<div class=${'wiki-drop' + (drag ? ' on' : '')} onDragOver=${(e) => { e.preventDefault(); setDrag(true); }} onDragLeave=${() => setDrag(false)}
      onDrop=${(e) => { e.preventDefault(); setDrag(false); take([...e.dataTransfer.files].find((f) => f.type.startsWith('image/'))); }}>
    <${Icon} name="image" size=${22} />
    <div>${busy ? 'Загружаем…' : 'Перетащите картинку сюда или'}</div>
    <div class="row" style="gap:6px"><button class="btn small" disabled=${busy} onClick=${async () => take(await pickFile('image/*'))}><${Icon} name="upload" size=${13} /> Загрузить</button><button class="btn small" disabled=${busy} onClick=${byUrl}>По ссылке</button></div>
  </div>`;
  return html`<figure class=${'wb-image edit ' + (b.size || 'normal')}>
    <img src=${b.url} alt=${b.alt || ''} />
    <div class="wiki-image-bar">
      ${[['normal', 'По тексту'], ['wide', 'Шире'], ['full', 'Во всю ширину']].map(([s, t]) => html`<button key=${s} class=${'wiki-chip small' + ((b.size || 'normal') === s ? ' on' : '')} onClick=${() => patch({ size: s })}>${t}</button>`)}
      <span class="grow"></span>
      <button class="btn small" onClick=${async () => take(await pickFile('image/*'))}>Заменить</button>
    </div>
    <input class="wiki-caption" value=${b.caption || ''} placeholder="Подпись к иллюстрации" maxlength="500" onInput=${(e) => patch({ caption: e.target.value })} />
    <input class="wiki-caption alt" value=${b.alt || ''} placeholder="Описание для экранного диктора (alt)" maxlength="300" onInput=${(e) => patch({ alt: e.target.value })} />
  </figure>`;
}

function FaqEditor({ b, p, patch }) {
  const items = b.items || [];
  const setItems = (next) => patch({ items: next });
  const at = (i, change) => setItems(items.map((x, j) => (j === i ? { ...x, ...change } : x)));
  return html`<div class="wb-faq edit">
    <div class="row" style="gap:8px;margin-bottom:6px"><${Icon} name="message-circle-question" /><input class="wiki-faq-title" value=${b.title || ''} placeholder="Заголовок блока FAQ" maxlength="200" onInput=${(e) => patch({ title: e.target.value })} /></div>
    ${items.map((x, i) => html`<div key=${x.id} class="wiki-faq-edit">
      <div class="row" style="gap:6px;align-items:flex-start">
        <span class="wiki-faq-n">${i + 1}</span>
        <div class="grow">
          <${Field} single wikiId=${null} value=${x.q} onInput=${(q) => at(i, { q })} placeholder="Вопрос" class="wiki-faq-q" />
          <${Field} wikiId=${p.wikiId} selfId=${p.id} value=${x.a} onInput=${(a) => at(i, { a })} placeholder="Ответ — можно со ссылками на страницы" class="wiki-faq-a" />
        </div>
        <div class="col">
          <button class="icon-btn" title="Выше" disabled=${!i} onClick=${() => { const n = [...items]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setItems(n); }}><${Icon} name="arrow-up" /></button>
          <button class="icon-btn" title="Удалить вопрос" onClick=${() => setItems(items.filter((_, j) => j !== i))}><${Icon} name="x" /></button>
        </div>
      </div>
    </div>`)}
    <button class="tree-add" onClick=${() => setItems([...items, { id: uid(), q: '', a: '' }])}><${Icon} name="plus" /><span>Добавить вопрос</span></button>
  </div>`;
}

/** Таблица: ячейки с разметкой текста ([текст](wiki:id) — ссылка), строки и столбцы добавляются и убираются кнопками. */
function TableEditor({ b, patch }) {
  const rows = b.rows?.length ? b.rows : [['']];
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const set = (next) => patch({ rows: next });
  const cell = (i, j, v) => set(rows.map((r, a) => (a === i ? r.map((x, c) => (c === j ? v : x)) : r)));
  return html`<figure class="wb-table edit"><div class="wb-table-scroll"><table>
    <tbody>${rows.map((r, i) => html`<tr key=${i} class=${i === 0 && b.header !== false ? 'head' : ''}>
      ${r.map((x, j) => html`<td key=${j}><textarea rows="1" value=${x} placeholder=${i === 0 && b.header !== false ? 'Заголовок' : ''} onInput=${(e) => cell(i, j, e.target.value)} /></td>`)}
      <td class="wb-table-act"><button class="icon-btn" title="Удалить строку" disabled=${rows.length < 2} onClick=${() => set(rows.filter((_, a) => a !== i))}><${Icon} name="x" /></button></td>
    </tr>`)}
    <tr class="wb-table-act">${Array.from({ length: cols }, (_, j) => html`<td key=${j}><button class="icon-btn" title="Удалить столбец" disabled=${cols < 2} onClick=${() => set(rows.map((r) => r.filter((_, c) => c !== j)))}><${Icon} name="x" /></button></td>`)}<td></td></tr>
    </tbody></table></div>
    <div class="wiki-image-bar">
      <button class="btn small" onClick=${() => set([...rows, Array(cols).fill('')])}><${Icon} name="plus" size=${13} /> Строка</button>
      <button class="btn small" disabled=${cols >= 20} onClick=${() => set(rows.map((r) => [...r, '']))}><${Icon} name="plus" size=${13} /> Столбец</button>
      <label class="row" style="gap:6px"><input type="checkbox" checked=${b.header !== false} onChange=${(e) => patch({ header: e.target.checked })} /> Строка заголовков</label>
    </div>
    <input class="wiki-caption" value=${b.caption || ''} placeholder="Подпись к таблице" maxlength="500" onInput=${(e) => patch({ caption: e.target.value })} />
  </figure>`;
}

function CardsEditor({ b, p, patch }) {
  const pages = (b.pages || []).map((id) => S.wikiPage(id) || { id, gone: true });
  return html`<div class="wb-cards edit">
    <input class="wiki-faq-title" value=${b.title || ''} placeholder="Заголовок (например, «Что почитать дальше»)" maxlength="200" onInput=${(e) => patch({ title: e.target.value })} />
    <div class="wiki-card-picks">
      ${pages.map((x) => html`<span key=${x.id} class=${'wiki-pick' + (x.gone ? ' gone' : '')}>${x.gone ? 'Удалённая страница' : (x.icon ? x.icon + ' ' : '') + wikiTitle(x)}
        <button class="icon-btn" title="Убрать" onClick=${() => patch({ pages: b.pages.filter((y) => y !== x.id) })}><${Icon} name="x" /></button></span>`)}
      <button class="btn small" onClick=${(e) => pickWikiPage(e.currentTarget, p.wikiId, (x) => patch({ pages: [...new Set([...(b.pages || []), x.id])] }), { exclude: [p.id, ...(b.pages || [])], title: 'Добавить карточку' })}><${Icon} name="plus" size=${13} /> Страница</button>
    </div>
  </div>`;
}

// MARK: - Сайдбар вики: разделы и статьи деревом, как в справочном центре

/** Дерево вики. nested — внутри сайдбара под пунктом «Wiki»: без своей «Главной» и заголовка разделов. */
export function WikiTree({ w, route, go, nested = false }) {
  const [open_, setOpen] = useState(() => new Set());
  const current = route.type === 'wikiPage' ? S.wikiPage(route.id) : null;
  // Раздел текущей статьи всегда раскрыт.
  const forced = new Set(current ? [...wikiPath(current).map((x) => x.id), current.id] : []);
  const edit = S.canEditWiki(w);
  const toggle = (id) => setOpen((s) => { const n = new Set(s); n.has(id) || forced.has(id) ? (n.delete(id), forced.delete(id)) : n.add(id); return n; });
  const rowMenu = (e, p) => { e.preventDefault(); if (!edit) return; const sibs = S.wikiPagesOf(p.wikiId, p.parentId ?? null), i = sibs.findIndex((x) => x.id === p.id); menu(e, [
    { label: 'Открыть', action: () => go({ type: 'wikiPage', id: p.id }) },
    { label: 'Новая подстраница', action: () => { setOpen((s) => new Set([...s, p.id])); newWikiPage(p.wikiId, p.id); } },
    { label: 'Выше', disabled: i <= 0, action: () => swap(sibs, i, i - 1) },
    { label: 'Ниже', disabled: i >= sibs.length - 1, action: () => swap(sibs, i, i + 1) },
    { label: 'Переместить в…', action: () => moveDialog(e, p) },
    '-', { label: 'Удалить', danger: true, action: () => removeWikiPage(p) }]); };
  const row = (p, depth) => {
    const kids = S.wikiPagesOf(w.id, p.id), isOpen = open_.has(p.id) || forced.has(p.id);
    const on = route.type === 'wikiPage' && route.id === p.id;
    return html`<div key=${p.id}>
      <div class=${'side-row wiki-tree-row' + (on ? ' on' : '')} style=${{ paddingLeft: 6 + depth * 14 + 'px' }} onContextMenu=${(e) => rowMenu(e, p)}>
        <button class="grow wiki-tree-name" onClick=${() => go({ type: 'wikiPage', id: p.id })}>
          ${p.icon ? html`<span class="ico">${p.icon}</span>` : null}<span class="ellipsis">${wikiTitle(p)}</span></button>
        ${kids.length ? html`<button class="icon-btn wiki-tree-chev" aria-label=${isOpen ? 'Свернуть' : 'Развернуть'} onClick=${() => toggle(p.id)}><${Icon} name=${isOpen ? 'chevron-down' : 'chevron-right'} /></button>` : null}
      </div>
      ${kids.length && isOpen ? kids.map((k) => row(k, depth + 1)) : null}
    </div>`;
  };
  const top = S.wikiPagesOf(w.id, null);
  return html`<div class=${'wiki-tree' + (nested ? ' nested' : '')}>
    ${nested ? null : html`<button class=${'side-row nav-row' + (route.type === 'wiki' && route.id === w.id ? ' on' : '')} onClick=${() => go({ type: 'wiki', id: w.id })}><span class="ico"><${Icon} name="house" /></span><span class="grow ellipsis">Главная вики</span></button>
    <div class="side-group static">Разделы</div>`}
    ${top.map((p) => row(p, 0))}
    ${!top.length ? html`<div class="tree-empty" style="padding-left:9px">Страниц пока нет</div>` : null}
    ${edit ? html`<button class="tree-add" onClick=${() => newWikiPage(w.id)}><${Icon} name="plus" /><span>Новая страница</span></button>` : null}
  </div>`;
}
function swap(sibs, i, j) {
  const a = sibs[i], b = sibs[j];
  // Порядок задаёт sort: раздаём соседям места заново, чтобы обмен работал и при одинаковых sort.
  const order = sibs.map((x) => x.id);
  [order[i], order[j]] = [order[j], order[i]];
  const base = Date.now();
  order.forEach((id, k) => { const x = S.wikiPage(id); if (x && (x.id === a.id || x.id === b.id || x.sort !== base + k)) S.moveWikiPage(id, x.parentId, base + k); });
}
