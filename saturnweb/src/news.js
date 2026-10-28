// Новости: сводка RSS российских и американских изданий — как UI/NewsView.swift. Ленты собирает сервер.
import { useEffect, useMemo, useState } from '../vendor/preact-htm.js';
import { store } from './api.js';
import { fromMarkdown, toJson } from './blocks.js';
import * as S from './store.js';
import { html, Icon, menu, popover, relative, SearchField, SectionHead, Spinner, toast, Toggle } from './ui.js';
import { news } from './widgets/world.js';
import { open } from './workspace.js';

const read = new Set(store.get('saturn.news.read', []));
const markRead = (id) => { read.add(id); store.set('saturn.news.read', [...read].slice(-500)); };

function SourceBadge({ s }) {
  if (!s) return null;
  return html`<span class="news-src"><i style=${{ background: s.color }}>${s.name[0]}</i>${s.name}</span>`;
}

export function NewsView() {
  const n = news.use();
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState('all');
  const [source, setSource] = useState('');
  const [layout, setLayout] = useState(store.get('saturn.news.layout', 'feed'));
  const [, tick] = useState(0);
  const sources = n.value?.sources || [];
  const by = Object.fromEntries(sources.map((s) => [s.id, s]));
  const disabled = new Set(store.get('saturn.news.disabled', []));

  useEffect(() => {
    const key = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'r') { e.preventDefault(); news.refresh(true); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const items = useMemo(() => (n.value?.items || []).filter((x) => !disabled.has(x.source)
    && (region === 'all' || by[x.source]?.region === region) && (!source || x.source === source)
    && (!query || (x.title + ' ' + x.summary).toLowerCase().includes(query.toLowerCase()))), [n.value, region, source, query, disabled.size]);
  const lead = items.filter((x) => x.image).slice(0, 3);
  const rest = items.filter((x) => !lead.includes(x));

  const toPage = (x) => {
    const space = S.db.spaces[0];
    if (!space) return;
    const id = S.createPage(space.id, null, x.title, toJson(fromMarkdown(`${x.summary}\n\n[${by[x.source]?.name || 'Источник'}](${x.link})`)));
    S.savePage(id, { icon: '📰' });
    open({ type: 'page', id });
  };
  const ctx = (e, x) => { e.preventDefault(); menu(e, [
    { label: 'Скопировать ссылку', action: () => navigator.clipboard.writeText(x.link).then(() => toast('Ссылка скопирована')) },
    { label: 'Сохранить страницей', action: () => toPage(x) }]); };
  const visit = (x) => { markRead(x.id); tick((t) => t + 1); };

  const sourcesMenu = (e) => popover(e.currentTarget, () => html`<div class="col" style="gap:4px;width:260px">
    ${['russia', 'usa'].map((r) => html`<div class="mono" style="margin-top:6px">${r === 'russia' ? '🇷🇺 Россия' : '🇺🇸 США'}</div>
      ${sources.filter((s) => s.region === r).map((s) => html`<label class="row" style="justify-content:space-between"><span>${s.name}</span>
        <${Toggle} on=${!disabled.has(s.id)} onChange=${(on) => { on ? disabled.delete(s.id) : disabled.add(s.id); store.set('saturn.news.disabled', [...disabled]); news.refresh(true); tick((t) => t + 1); }} /></label>`)}`)}
  </div>`, { align: 'end' });

  const card = (x, i) => html`<a class=${'news-card' + (i === 0 ? ' lead' : '') + (read.has(x.id) ? ' read' : '')} href=${x.link} target="_blank" rel="noopener" onClick=${() => visit(x)} onContextMenu=${(e) => ctx(e, x)}>
    <div class="img" style=${{ backgroundImage: `url("${x.image}")` }}></div><${SourceBadge} s=${by[x.source]} /><div class="ti">${x.title}</div>
    ${i === 0 ? html`<div class="muted">${x.summary}</div>` : null}</a>`;
  const row = (x) => html`<a class=${'news-row' + (read.has(x.id) ? ' read' : '')} href=${x.link} target="_blank" rel="noopener" onClick=${() => visit(x)} onContextMenu=${(e) => ctx(e, x)}>
    <div class="grow"><div class="row"><${SourceBadge} s=${by[x.source]} /><span class="faint small">${relative(x.date)}</span></div>
      <div style="font-weight:600;font-size:14px;margin-top:3px">${x.title}</div><div class="muted small" style="margin-top:2px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${x.summary}</div></div>
    ${x.image ? html`<div class="thumb" style=${{ backgroundImage: `url("${x.image}")` }}></div>` : null}</a>`;

  return html`<div class="scroll"><div class="section">
    <${SectionHead} label=${n.at ? `Обновлено ${relative(n.at)}` : 'Новости'} title="Что" italic="происходит">
      <button class="icon-btn" title="Обновить (⌘R)" onClick=${() => news.refresh(true)}>${n.loading ? html`<${Spinner} />` : html`<${Icon} name="refresh-cw" />`}</button>
      <button class="btn" onClick=${sourcesMenu}><${Icon} name="list-filter" /> Источники</button>
    <//>
    <div class="row" style="flex-wrap:wrap;margin-bottom:22px">
      <div style="width:260px"><${SearchField} value=${query} onInput=${setQuery} placeholder="Поиск по новостям" /></div>
      <div class="seg">${[['all', 'Все'], ['russia', 'Россия'], ['usa', 'США']].map(([k, t]) => html`<button class=${region === k ? 'on' : ''} onClick=${() => { setRegion(k); setSource(''); }}>${t}</button>`)}</div>
      <select class="select" style="width:auto;height:28px" value=${source} onChange=${(e) => setSource(e.target.value)}>
        <option value="">Все источники</option>${sources.filter((s) => !disabled.has(s.id) && (region === 'all' || s.region === region)).map((s) => html`<option value=${s.id}>${s.name}</option>`)}</select>
      <span class="spacer"></span>
      <div class="seg">${[['feed', 'Лента'], ['split', 'Россия / США']].map(([k, t]) => html`<button class=${layout === k ? 'on' : ''} onClick=${() => { setLayout(k); store.set('saturn.news.layout', k); }}>${t}</button>`)}</div>
    </div>
    ${!items.length ? html`<div class="empty-state">${n.loading || !n.value ? html`<${Spinner} />` : 'Ничего не нашлось'}</div>`
      : layout === 'split' ? html`<div style="display:grid;grid-template-columns:1fr 1fr;gap:28px">${['russia', 'usa'].map((r) => html`<div>
          <div class="serif" style="font-size:22px;margin-bottom:6px">${r === 'russia' ? 'Россия' : 'США'}</div>${items.filter((x) => by[x.source]?.region === r).slice(0, 40).map(row)}</div>`)}</div>`
      : html`${!query && lead.length ? html`<div class="news-hero">${lead.map(card)}</div>` : null}
        <div class="mono" style="margin-bottom:4px">Лента</div>${(query ? items : rest).slice(0, 150).map(row)}`}
    ${n.value?.failed?.length ? html`<div class="hint" style="margin-top:20px">Не ответили: ${n.value.failed.map((id) => by[id]?.name || id).join(', ')}</div>` : null}
  </div></div>`;
}
