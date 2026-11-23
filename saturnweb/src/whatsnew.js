// «Что нового?» — как UI/WhatsNewView.swift: шапка и лента выпусков по образцу notion.com/releases
// (дата с версией слева прилипает при прокрутке), а над лентой — презентация свежей версии плитками,
// как итоговый слайд Apple Keynote: плитки выезжают по очереди при каждом открытии.
// Адрес #/whatsNew/<версия> сразу прокручивает к записи этой версии.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { dateTitle, latest, RELEASES, SEEN_KEY } from './changelog.js';
import { customizeSidebar } from './sidebar.js';
import * as S from './store.js';
import { html, Icon, Moment } from './ui.js';
import { open } from './workspace.js';

export function WhatsNewView({ focus }) {
  const [take, setTake] = useState(0);
  const ref = useRef();

  useEffect(() => { if (S.setting(SEEN_KEY) !== latest.version) S.setSetting(SEEN_KEY, latest.version); }, []);
  useEffect(() => {
    if (!focus) return;
    const t = setTimeout(() => ref.current?.querySelector(`[data-version="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'start' }), 60);
    return () => clearTimeout(t);
  }, [focus]);

  const follow = (r) => {
    if (r.link?.target === 'customize-sidebar') customizeSidebar();
    else if (r.link) open({ type: r.link.target });
  };

  return html`<div class="scroll wn" ref=${ref}><div class="wn-wrap">
    <header class="wn-head">
      <div class="grow">
        <h1>Что нового?</h1>
        <p>Новые функции, улучшения и исправления Artifact.</p>
        <button class="wn-replay" onClick=${() => setTake(take + 1)}><${Icon} name="play" /> Показать презентацию ${latest.version}</button>
      </div>
      <${GiftSketch} />
    </header>
    <${Keynote} key=${take} release=${latest} />
    ${RELEASES.map((r) => html`<${Entry} key=${r.version} release=${r} follow=${() => follow(r)} />`)}
  </div></div>`;
}

// MARK: - Презентация

const SPAN = { small: [1, 1], wide: [2, 1], tall: [1, 2], large: [2, 2] };

/** Итоговый слайд: сетка 6×3, в центре — название версии, вокруг плотно лежат плитки нововведений. */
function Keynote({ release }) {
  return html`<div class="keynote">
    <div class="kn-tile kn-hero" style=${{ '--d': '0s' }}>
      <${Moment} corners=${['Artifact', dateTitle(release), '']}>
        <div class="kn-hero-body">
          <div class="mono" style="color:rgba(255,255,255,.6)">Что нового</div>
          <div class="kn-version">Artifact <em>${release.version}</em></div>
          <div class="kn-sub">${release.title}</div>
        </div>
      <//>
    </div>
    ${release.highlights.map((h, i) => {
      const [w, hh] = SPAN[h.size || 'small'];
      return html`<div key=${h.title} class=${`kn-tile kn-${h.style || 'light'} kn-${h.size || 'small'}`}
        style=${{ gridColumn: `span ${w}`, gridRow: `span ${hh}`, '--d': 0.25 + i * 0.07 + 's', '--t': h.tint }}>
        ${h.style === 'dark' ? html`<${Moment} class="kn-fill" />` : null}
        <div class="kn-body">
          ${h.stat ? html`<div class="kn-stat">${h.stat}</div>` : html`<span class="kn-icon"><${Icon} name=${h.icon} /></span>`}
          <div class="kn-title">${h.title}</div>
          ${h.detail ? html`<div class="kn-detail">${h.detail}</div>` : null}
        </div>
      </div>`;
    })}
  </div>`;
}

// MARK: - Лента

/** Выпуск: над ним тонкая линия; слева дата и версия (position: sticky), справа заголовок, обложка, текст, подразделы. */
function Entry({ release, follow }) {
  const list = release.highlights.filter((h) => !h.about);
  const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
  return html`<article class="wn-release" data-version=${release.version}>
    <div class="wn-meta"><time>${dateTitle(release)}</time><span class="wn-pill">${release.version}</span></div>
    <div class="wn-body">
      <h2>${release.title}</h2>
      <${Cover} release=${release} />
      ${release.lead.map((p) => html`<p>${p}</p>`)}
      ${list.length ? html`<p class="wn-list">${list.map((h) => html`<span>→ ${h.title}${h.detail ? ` (${lower(h.detail)})` : ''}</span>`)}</p>` : null}
      ${release.link ? html`<button class="wn-link" onClick=${follow}>${release.link.title} →</button>` : null}
      ${release.highlights.filter((h) => h.about).map((h) => html`<section class="wn-feature">
        <h3>${h.title}</h3>
        <div class="wn-media" style=${{ '--t': h.tint }}><div class="wn-window">
          <span class="kn-icon"><${Icon} name=${h.icon} /></span><span>${h.detail || h.title}</span></div></div>
        <p>${h.about}</p>
      </section>`)}
    </div>
  </article>`;
}

/** Одни и те же мазки для версии: генератор засевается её номером. */
function strokes(release) {
  let seed = [...release.version].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const colors = release.palette.slice(1);
  return Array.from({ length: 26 }, (_, i) => {
    const wide = i < 8;
    return {
      left: next() * 100, top: next() * 100,
      w: (wide ? 35 : 12) * (0.6 + next()), h: (wide ? 22 : 5) * (0.6 + next()),
      rot: next() * 180 - 90, color: colors[i % colors.length], op: 0.45 + next() * 0.5, blur: wide ? 26 : 5 + next() * 8,
    };
  });
}

/** Обложка записи: живописные мазки цветами версии и стеклянная капсула со значками, как у Notion. */
function Cover({ release }) {
  return html`<div class="wn-cover" style=${{ background: release.palette[0] }}>
    ${strokes(release).map((s) => html`<span class="wn-stroke" style=${{
      left: s.left + '%', top: s.top + '%', width: s.w + '%', height: s.h + '%', background: s.color, opacity: s.op,
      filter: `blur(${s.blur}px)`, transform: `translate(-50%, -50%) rotate(${s.rot}deg)` }}></span>`)}
    <div class="wn-capsule">${release.cover.map((i) => html`<span><${Icon} name=${i} /></span>`)}</div>
  </div>`;
}

/** Рисунок в шапке: открытая коробка, из которой вылетают искры, — штрихом, как у Notion. */
const GiftSketch = () => html`<div class="wn-sketch" aria-hidden="true">
  <span style="font-size:96px;left:28px;top:44px"><${Icon} name="package-open" /></span>
  <span style="font-size:26px;left:34px;top:12px"><${Icon} name="sparkle" /></span>
  <span style="font-size:32px;left:84px;top:0"><${Icon} name="sparkles" /></span>
  <span style="font-size:17px;left:122px;top:44px"><${Icon} name="star" /></span>
  <span style="font-size:14px;left:14px;top:62px"><${Icon} name="sparkle" /></span>
</div>`;
