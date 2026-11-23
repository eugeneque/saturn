// «Обзор» личного пространства — главный экран в духе Lovable: настраиваемый фон (градиент, готовый фон или своё
// фото), приветствие и под ним ваши виджеты (Widget Polygon) — задачи и сроки из всех проектов, к которым есть
// доступ. Снизу выезжает панель с недавно открытыми страницами карточками с превью.
import { useState } from '../vendor/preact-htm.js';
import { useAccount } from './account.js';
import { latest } from './changelog.js';
import { isMeetingPage } from './meetings.js';
import { currentBg, imageOf, OverviewBackground } from './overview-bg.js';
import { PageView } from './page.js';
import * as S from './store.js';
import { html, Icon, relative } from './ui.js';
import { open, visits } from './workspace.js';

// MARK: - Карточки страниц

const hue = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
function coverOf(p) {
  try {
    const c = JSON.parse(p.cover || 'null');
    const src = c?.kind === 'image' && c.file ? '/v1/f/' + encodeURIComponent(c.file) : c?.kind === 'url' ? c.url : null;
    return src ? `url("${String(src).replace(/"/g, '%22')}") center ${c.y ?? 50}% / cover no-repeat` : null;
  } catch { return null; }
}

function PageCard({ p, when, i }) {
  const cover = coverOf(p), h = hue(p.id);
  const sp = S.space(p.spaceId);
  return html`<button class="ov-card" style=${{ '--d': Math.min(i, 8) * 40 + 'ms' }} onClick=${() => open({ type: 'page', id: p.id })}>
    <span class="ov-card-prev" style=${{ background: cover || `linear-gradient(155deg, hsl(${h} 70% 62% / .30), hsl(${(h + 50) % 360} 70% 56% / .10) 70%), var(--ov-card-bg)` }}>
      ${cover ? null : html`<span class="ov-mini">
        <span class="ov-mini-ico">${p.icon || html`<${Icon} name="file-text" />`}</span>
        <b class="ellipsis">${S.title(p)}</b><i></i><i></i><i style="width:58%"></i></span>`}
    </span>
    <span class="ov-card-meta">
      <span class="ov-card-av">${sp?.icon || html`<${Icon} name="layers" />`}</span>
      <span class="grow ov-card-text"><b class="ellipsis">${S.title(p)}</b><small class="ellipsis">${when}${sp ? ' · ' + sp.name : ''}</small></span>
    </span>
  </button>`;
}

const visible = (p) => p && !S.isHomePage(p.id) && !isMeetingPage(p.id);

/** Нижняя панель — только страницы, которые вы недавно открывали (в этом браузере), свежие первыми. */
function RecentPanel({ sp }) {
  S.useData();
  const [more, setMore] = useState(false);
  const list = visits().map((v) => ({ p: S.page(v.id), when: 'Открыта ' + relative(v.at) })).filter((x) => visible(x.p));
  const shown = list.slice(0, more ? 24 : 6);
  return html`<div class="ov-pages">
    <div class="ov-panel-head">
      <h2 class="ov-panel-title">Недавно открытые</h2>
      ${list.length ? html`<span class="ov-count">${list.length}</span>` : null}
      <span class="grow"></span>
      <button class="ov-link" onClick=${() => open({ type: 'space', id: sp.id })}>Все страницы <${Icon} name="chevron-right" /></button>
    </div>
    ${shown.length ? html`<div class="ov-cards">${shown.map((x, i) => html`<${PageCard} key=${x.p.id} p=${x.p} when=${x.when} i=${i} />`)}</div>`
      : html`<div class="ov-empty">Открытые страницы появятся здесь</div>`}
    ${list.length > 6 ? html`<div class="ov-more"><button class="ov-link" onClick=${() => setMore(!more)}>${more ? 'Свернуть' : `Показать ещё ${Math.min(list.length, 24) - 6}`}</button></div>` : null}
  </div>`;
}

const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер'; };

export function OverviewView({ sp }) {
  S.useData();
  const user = useAccount().me?.user || {};
  const first = (user.name || '').split(' ')[0];
  const pageId = S.overviewPage(sp);
  const bg = currentBg();
  return html`<div class="ov scroll">
    <section class=${'ov-hero' + (imageOf(bg) ? ' on-photo' : '')}>
      <${OverviewBackground} id=${bg} />
      <button class="ov-chip" onClick=${() => open({ type: 'whatsNew' })}><span class="ov-chip-dot"><${Icon} name="gift" /></span><span class="ellipsis">Что нового: ${latest.title}</span><${Icon} name="chevron-right" /></button>
      <h1 class="ov-title">${greeting()}${first ? ', ' + first : ''}</h1>
      <div class="ov-widgets">
        <${PageView} key=${pageId} id=${pageId} bare />
        <p class="ov-widgets-hint">«Изменить» на сетке — добавить или передвинуть виджеты, в ⋯ виджета — выбрать проект из любого пространства.</p>
      </div>
    </section>
    <section class="ov-panel"><${RecentPanel} sp=${sp} /></section>
  </div>`;
}
