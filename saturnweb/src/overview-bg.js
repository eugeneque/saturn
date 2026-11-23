// Фон «Обзора» настраивается: градиент из набора, готовый фон (картинка из набора) или своё фото.
// Градиенты — по принципу Lovable: не картинка и не blur, а SVG-«лепестки» из радиальных градиентов с плавно
// затухающей прозрачностью (стопы по smoothstep — без полос). Два слоя: широкий ореол и плотное ядро; при появлении
// ореол и ядро вырастают из 86 % и 72 % (1,3 с, easeOutQuart), потом лепестки медленно дышат.
// Выбор: setting overview.bg — id градиента, 'image:<id>' готового фона или 'photo'; своё фото — overview.photo.
import { upload } from './api.js';
import * as S from './store.js';
import { useState } from '../vendor/preact-htm.js';
import { html, Icon, pickFile, toast } from './ui.js';

/** Лепесток: цвет, центр (x, y в % ширины/высоты), радиусы (rx, ry в %), прозрачность. */
export const BACKGROUNDS = [
  { id: 'dusk', title: 'Сумерки', lobes: [
    { c: '#3F6BFF', x: 18, y: 62, rx: 42, ry: 52, o: 0.75 },
    { c: '#A93C8C', x: 52, y: 70, rx: 44, ry: 50, o: 0.8 },
    { c: '#E4622A', x: 86, y: 64, rx: 40, ry: 52, o: 0.8 },
  ] },
  { id: 'aurora', title: 'Сияние', lobes: [
    { c: '#4F88FF', x: 22, y: 98, rx: 40, ry: 46, o: 0.95 },
    { c: '#FB65C2', x: 50, y: 104, rx: 34, ry: 40, o: 0.95 },
    { c: '#FD2980', x: 66, y: 100, rx: 26, ry: 36, o: 0.7 },
    { c: '#4F88FF', x: 80, y: 98, rx: 36, ry: 44, o: 0.85 },
  ] },
  { id: 'sunrise', title: 'Рассвет', lobes: [
    { c: '#7C6CFF', x: 26, y: 100, rx: 44, ry: 44, o: 0.85 },
    { c: '#FF8A3D', x: 58, y: 106, rx: 40, ry: 42, o: 0.95 },
    { c: '#FFC46B', x: 74, y: 108, rx: 26, ry: 30, o: 0.7 },
  ] },
  { id: 'lagoon', title: 'Лагуна', lobes: [
    { c: '#1F8A8A', x: 20, y: 70, rx: 46, ry: 54, o: 0.85 },
    { c: '#3B82F6', x: 60, y: 78, rx: 42, ry: 48, o: 0.75 },
    { c: '#8B5CF6', x: 88, y: 66, rx: 36, ry: 50, o: 0.7 },
  ] },
  { id: 'none', title: 'Без фона', lobes: [] },
];
export const background = (id) => BACKGROUNDS.find((b) => b.id === id) || BACKGROUNDS[0];

/** Готовые фоны-картинки: { id, title, src }. Набор пополним позже — интерфейс уже показывает раздел. */
export const IMAGES = [];

export const currentBg = () => S.setting('overview.bg') || 'dusk';
export const setBg = (id) => S.setSetting('overview.bg', id);
/** CSS-фон для картинки: готовый фон из набора или своё фото; null — это градиент. */
export function imageOf(id) {
  if (id === 'photo') { const u = S.setting('overview.photo'); return u ? `url("${u.replace(/"/g, '%22')}") center / cover no-repeat` : null; }
  if (String(id).startsWith('image:')) { const i = IMAGES.find((x) => 'image:' + x.id === id); return i ? `url("${i.src}") center / cover no-repeat` : null; }
  return null;
}

/** Своё фото: уменьшаем до 2560 px по длинной стороне (JPEG), загружаем и сразу ставим фоном. */
export async function uploadPhoto() {
  const f = await pickFile('image/*');
  if (!f) return;
  try {
    const img = await createImageBitmap(f);
    const k = Math.min(1, 2560 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    const r = await upload(new File([blob], 'overview.jpg', { type: 'image/jpeg' }));
    S.setSetting('overview.photo', r.url);
    setBg('photo');
  } catch (e) { toast(e.message || 'Не удалось загрузить фото', true); }
}

/** Стопы с плавным спадом: непрозрачно до 55 %, дальше smoothstep до нуля. */
const STOPS = Array.from({ length: 13 }, (_, i) => {
  const t = i / 12, k = 1 - t * t * (3 - 2 * t);
  return [0.55 + t * 0.45, k];
});

/** Мини-превью для выбора фона: те же лепестки, но CSS-градиентами. */
export function bgPreview(b) {
  if (!b.lobes.length) return 'var(--surface)';
  return b.lobes.map((l) => `radial-gradient(${l.rx}% ${l.ry}% at ${l.x}% ${l.y}%, ${l.c} 0%, ${l.c}cc 45%, transparent 100%)`).join(', ') + ', #17181d';
}

export function OverviewBackground({ id }) {
  const img = imageOf(id);
  if (img) return html`<div class="ov-bg ov-bg-photo" key=${id}><div class="ov-bg-img" style=${{ background: img }}></div></div>`;
  const b = background(id);
  if (!b.lobes.length) return null;
  const defs = (layer) => b.lobes.map((l, i) => html`<radialGradient id=${`ovbg-${layer}-${i}`}>
    ${STOPS.map(([at, k]) => html`<stop offset=${at} stop-color=${l.c} stop-opacity=${k} />`)}</radialGradient>`);
  const layer = (name, scale, opacity) => html`<svg class=${'ov-bg-layer ov-bg-' + name} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <defs>${defs(name)}</defs>
    ${b.lobes.map((l, i) => html`<ellipse class="ov-lobe" style=${{ '--i': i }} cx=${l.x} cy=${l.y} rx=${l.rx * scale} ry=${l.ry * scale} fill=${`url(#ovbg-${name}-${i})`} opacity=${l.o * opacity} />`)}
  </svg>`;
  return html`<div class="ov-bg" key=${b.id}>${layer('halo', 1.35, 0.45)}${layer('core', 1, 1)}</div>`;
}

/**
 * Выбор фона — один и тот же в настройках и в меню пользователя: градиенты, готовые фоны (раздел ждёт набора)
 * и своё фото — плитка с загруженным снимком и плитка «Загрузить».
 */
export function BgPicker({ compact }) {
  S.useData();
  const cur = currentBg(), photo = S.setting('overview.photo');
  const [busy, setBusy] = useState(false);
  const load = async () => { setBusy(true); await uploadPhoto(); setBusy(false); };
  const tile = (on, title, style, onClick, body) => html`<button class=${'bgp-tile' + (on ? ' on' : '')} title=${title} aria-label=${title} aria-pressed=${on} onClick=${onClick}>
    <span class="bgp-prev" style=${style}>${body}</span>${compact ? null : html`<span class="bgp-name ellipsis">${title}</span>`}</button>`;
  return html`<div class=${'bgp' + (compact ? ' compact' : '')}>
    <div class="bgp-h">Градиенты</div>
    <div class="bgp-grid">${BACKGROUNDS.map((b) => tile(cur === b.id, b.title, { background: bgPreview(b) }, () => setBg(b.id)))}</div>
    <div class="bgp-h">Фоны</div>
    ${IMAGES.length ? html`<div class="bgp-grid">${IMAGES.map((i) => tile(cur === 'image:' + i.id, i.title, { background: `url("${i.src}") center / cover` }, () => setBg('image:' + i.id)))}</div>`
      : html`<div class="bgp-soon">Скоро здесь появятся готовые фоны</div>`}
    <div class="bgp-h">Своё фото</div>
    <div class="bgp-grid">
      ${photo ? tile(cur === 'photo', 'Моё фото', { background: `url("${photo.replace(/"/g, '%22')}") center / cover` }, () => setBg('photo')) : null}
      ${tile(false, busy ? 'Загружаем…' : photo ? 'Заменить фото' : 'Загрузить фото', null, load, html`<span class="bgp-add">${busy ? html`<span class="spinner"></span>` : html`<${Icon} name="upload" />`}</span>`)}
    </div>
    ${photo && !compact ? html`<button class="link-btn bgp-remove" onClick=${() => { S.setSetting('overview.photo', null); if (cur === 'photo') setBg('dusk'); }}>Удалить своё фото</button>` : null}
  </div>`;
}
