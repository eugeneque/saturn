// Общие элементы интерфейса: значки, меню, окна, всплывашки, «момент» с космосом, аватары.
// Аналог UI/Theme.swift.
import { h, html, render, useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { ICONS } from './icons.js';

export { html, h, render };

// MARK: - Цвета Saturn (Paint в macOS)

export const PAINTS = {
  agent: { title: 'По агенту', hex: '#1F8A8A' },
  white: { title: 'Белый', hex: '#F2F0FF' },
  graphite: { title: 'Графит', hex: '#6B6E85' },
  violet: { title: 'Фиолетовый', hex: '#8F80FF' },
  coral: { title: 'Коралловый', hex: '#FF6B5C' },
  mint: { title: 'Мятный', hex: '#4DDB94' },
  amber: { title: 'Янтарный', hex: '#FFCC4D' },
  sky: { title: 'Голубой', hex: '#4DA8FF' },
  rose: { title: 'Розовый', hex: '#FF6BC2' },
};
export const paintHex = (p) => (PAINTS[p] || PAINTS.sky).hex;

/** Акцент приложения — основной цвет Saturn; «по агенту» — фирменная бирюза, белый — цвет текста. */
export function accentFor(p) {
  if (p === 'agent' || !p) return '#1F8A8A';
  if (p === 'white') return 'var(--ink)';
  return { graphite: '#6B6E85', violet: '#8F80FF', coral: '#FF6B5C', mint: '#2FB877', amber: '#E0A21B', sky: '#3D8EF0', rose: '#F0559F' }[p] || '#1F8A8A';
}

// MARK: - Значки (Lucide, см. icons.js)

export function Icon({ name, size, style, class: cls = '' }) {
  const svg = ICONS[name] || ICONS.circle;
  return html`<span class=${'svg-i ' + cls} style=${{ fontSize: size ? size + 'px' : undefined, ...style }} dangerouslySetInnerHTML=${{ __html: svg }}></span>`;
}

// Логотип коннектора. Монохромные SVG красятся маской, как .template в Apps/Connectors.swift: иначе чёрные на тёмной теме.
const LOGO_TINTS = { openai: 'var(--ink)', ollama: 'var(--ink)', github: 'var(--ink)', markdown: 'var(--ink)', apple: 'var(--ink)',
  yandex: '#FC3F1D', mailru: '#0077FF', icloud: '#3693F3' };
export function ConnectorLogo({ name, size = 16 }) {
  const tint = LOGO_TINTS[name], url = `url(connectors/${name}.svg)`;
  if (!tint) return html`<img src=${`connectors/${name}.svg`} alt="" width=${size} height=${size} style=${{ width: size + 'px', height: size + 'px' }} />`;
  return html`<span aria-hidden="true" style=${{ display: 'inline-block', flex: 'none', width: size + 'px', height: size + 'px', background: tint,
    WebkitMask: `${url} center / contain no-repeat`, mask: `${url} center / contain no-repeat` }}></span>`;
}

export const Mono = ({ children, style }) => html`<div class="mono" style=${style}>${children}</div>`;

/** Serif-заголовок с курсивным акцентом: <Serif lead="Здесь" italic="всё" size=30 />. */
export const Serif = ({ lead, italic, tail, size = 30, style }) =>
  html`<div class="serif" style=${{ fontSize: size + 'px', ...style }}>${lead}${italic ? ' ' : ''}<em>${italic}</em>${tail ? ' ' + tail : ''}</div>`;

// MARK: - Всплывашки

const toasts = [];
let toastRoot = null;
export function toast(text, error = false) {
  if (!toastRoot) { toastRoot = document.createElement('div'); toastRoot.className = 'toasts'; document.body.appendChild(toastRoot); }
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' err' : '');
  el.textContent = text;
  toastRoot.appendChild(el);
  toasts.push(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, error ? 5000 : 2600);
}

// MARK: - Меню

let popHost = null;
function host() {
  if (!popHost) { popHost = document.createElement('div'); document.body.appendChild(popHost); }
  return popHost;
}

/**
 * Контекстное меню у точки или элемента. items: [{label, icon, action, danger, key} | '-' | {header} | {label, items}].
 */
export function menu(anchor, items, opts = {}) {
  const root = host();
  const close = () => { render(null, root); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', esc, true); opts.onClose?.(); };
  const outside = (e) => { if (!root.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  let x, y;
  if (anchor instanceof Event || anchor?.clientX != null) { x = anchor.clientX; y = anchor.clientY; }
  else { const r = anchor.getBoundingClientRect(); x = opts.align === 'end' ? r.right : r.left; y = r.bottom + 4; }

  const Menu = () => {
    const ref = useRef();
    const [sub, setSub] = useState(null);
    useEffect(() => {
      const el = ref.current, r = el.getBoundingClientRect();
      let left = opts.align === 'end' ? x - r.width : x;
      left = Math.max(8, Math.min(left, innerWidth - r.width - 8));
      const top = y + r.height > innerHeight - 8 ? Math.max(8, y - r.height - (anchor?.clientX != null ? 0 : 36)) : y;
      el.style.left = left + 'px'; el.style.top = top + 'px'; el.style.visibility = 'visible';
    }, [sub]);
    const list = sub ? [{ label: '← Назад', action: () => setSub(null), keep: true }, '-', ...sub] : items;
    return html`<div class="pop" ref=${ref} style=${{ visibility: 'hidden', minWidth: (opts.width || 200) + 'px' }}>
      ${list.filter(Boolean).map((it) => it === '-' ? html`<div class="sep"></div>`
        : it.header ? html`<div class="mh">${it.header}</div>`
        : html`<button class=${'mi' + (it.danger ? ' danger' : '')} disabled=${it.disabled} style=${it.disabled ? { opacity: .45 } : null}
            onClick=${() => { if (it.items) return setSub(it.items); if (!it.keep) close(); it.action?.(); }}>
            ${it.icon != null ? html`<span class="ico">${typeof it.icon === 'string' && ICONS[it.icon] ? html`<${Icon} name=${it.icon} />` : it.icon}</span>` : null}
            <span class="ellipsis">${it.label}</span>
            ${it.items ? html`<span class="k">›</span>` : it.key ? html`<span class="k">${it.key}</span>` : null}
          </button>`)}
    </div>`;
  };
  render(html`<${Menu} />`, root);
  setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', esc, true); });
  return close;
}

/** Произвольное содержимое во всплывающем окне у элемента. render(close) → html. */
export function popover(anchor, content, opts = {}) {
  const root = host();
  const close = () => { render(null, root); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', esc, true); opts.onClose?.(); };
  const outside = (e) => { if (!root.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const r = anchor.getBoundingClientRect();
  const Pop = () => {
    const ref = useRef();
    useEffect(() => {
      const el = ref.current, b = el.getBoundingClientRect();
      let left = opts.align === 'end' ? r.right - b.width : r.left;
      left = Math.max(8, Math.min(left, innerWidth - b.width - 8));
      const top = r.bottom + 6 + b.height > innerHeight - 8 ? Math.max(8, r.top - b.height - 6) : r.bottom + 6;
      el.style.left = left + 'px'; el.style.top = top + 'px'; el.style.visibility = 'visible';
    });
    return html`<div class="pop" ref=${ref} style=${{ visibility: 'hidden', padding: opts.padding ?? 12, width: opts.width ? opts.width + 'px' : undefined }}>${content(close)}</div>`;
  };
  render(html`<${Pop} />`, root);
  setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', esc, true); });
  return close;
}

// MARK: - Окна

let modalHost = null;
/** Модальное окно: modal((close) => html`…`, {wide}). Возвращает функцию закрытия. */
export function modal(content, opts = {}) {
  if (!modalHost) { modalHost = document.createElement('div'); document.body.appendChild(modalHost); }
  const el = document.createElement('div');
  modalHost.appendChild(el);
  const close = () => { render(null, el); el.remove(); document.removeEventListener('keydown', esc); opts.onClose?.(); };
  const esc = (e) => { if (e.key === 'Escape' && el === modalHost.lastChild) close(); };
  document.addEventListener('keydown', esc);
  const Wrapper = () => html`<div class="modal-back" onMouseDown=${(e) => { if (e.target === e.currentTarget && !opts.sticky) close(); }}>
    <div class=${'modal ' + (opts.size || '')}>${content(close)}</div></div>`;
  render(html`<${Wrapper} />`, el);
  // autofocus срабатывает только при загрузке страницы — в окнах фокус ставим сами.
  requestAnimationFrame(() => el.querySelector('[autofocus]')?.focus());
  return close;
}

export function confirmBox(title, message, { ok = 'Удалить', danger = true } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const close = modal((c) => html`
      <div class="modal-head"><div style="font-weight:600;font-size:15px">${title}</div></div>
      <div class="modal-body muted">${message}</div>
      <div class="modal-foot">
        <button class="btn" onClick=${() => { done = true; c(); resolve(false); }}>Отмена</button>
        <button class=${'btn ' + (danger ? 'primary' : 'primary')} style=${danger ? { background: 'var(--danger)', color: '#fff' } : null}
          onClick=${() => { done = true; c(); resolve(true); }} autofocus>${ok}</button>
      </div>`, { onClose: () => { if (!done) resolve(false); } });
    return close;
  });
}

export function alertBox(title, message) {
  modal((c) => html`<div class="modal-head"><div style="font-weight:600;font-size:15px">${title}</div></div>
    <div class="modal-body muted" style="white-space:pre-wrap">${message}</div>
    <div class="modal-foot"><button class="btn primary" onClick=${c}>Понятно</button></div>`);
}

export function promptBox(title, value = '', { ok = 'Сохранить', placeholder = '' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    modal((c) => {
      const submit = (e) => { e.preventDefault(); done = true; c(); resolve(e.target.elements.v.value.trim()); };
      return html`<form onSubmit=${submit}>
        <div class="modal-head"><div style="font-weight:600;font-size:15px">${title}</div></div>
        <div class="modal-body"><input class="input" name="v" value=${value} placeholder=${placeholder} autofocus onFocus=${(e) => e.target.select()} /></div>
        <div class="modal-foot"><button type="button" class="btn" onClick=${() => { done = true; c(); resolve(null); }}>Отмена</button><button class="btn primary">${ok}</button></div>
      </form>`;
    }, { onClose: () => { if (!done) resolve(null); } });
  });
}

// MARK: - Космос

/** Звёзды на canvas: мерцают и чуть сдвигаются за курсором — как SpaceView в macOS. */
export function Stars({ density = 1 }) {
  const ref = useRef();
  useEffect(() => {
    const c = ref.current, ctx = c.getContext('2d');
    let raf, w = 0, hgt = 0, stars = [], mouse = { x: 0.5, y: 0.5 };
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const resize = () => {
      const r = c.getBoundingClientRect(), d = devicePixelRatio || 1;
      w = r.width; hgt = r.height;
      c.width = w * d; c.height = hgt * d; ctx.setTransform(d, 0, 0, d, 0, 0);
      const n = Math.round((w * hgt) / 2600 * density);
      stars = Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * hgt, r: Math.random() * 1.1 + 0.2, p: Math.random() * 6.28, s: Math.random() * 0.8 + 0.4, z: Math.random() }));
    };
    const move = (e) => { const r = c.getBoundingClientRect(); mouse = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    const draw = (t) => {
      ctx.clearRect(0, 0, w, hgt);
      for (const s of stars) {
        const a = 0.35 + 0.65 * Math.abs(Math.sin(s.p + t / 1000 * s.s));
        ctx.globalAlpha = a * (0.4 + s.z * 0.6);
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(s.x + (mouse.x - 0.5) * 10 * s.z, s.y + (mouse.y - 0.5) * 10 * s.z, s.r, 0, 6.28);
        ctx.fill();
      }
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(c);
    c.parentElement.addEventListener('mousemove', move);
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); c.parentElement?.removeEventListener('mousemove', move); };
  }, []);
  return html`<canvas class="stars" ref=${ref}></canvas>`;
}

export const Moment = ({ children, class: cls = '', style, corners }) => html`
  <div class=${'moment ' + cls} style=${style}>
    <${Stars} />
    <div class="moment-body" style="height:100%">${children}</div>
    ${corners ? html`<div style="position:absolute;left:16px;right:16px;bottom:14px;display:flex;justify-content:space-between;z-index:1">
      ${corners.map((c) => html`<div class="mono">${c}</div>`)}</div>` : null}
  </div>`;

/**
 * Маскот Saturn — мягкий шар с кольцом и лицом-точками; глаза смотрят за курсором и моргают.
 * Упрощённая версия Notch/SaturnView.swift: без чёлки, только для экранов приложения.
 */
export function SaturnMascot({ size = 78, planet = 'sky', ring = 'violet', mood = 'idle' }) {
  const ref = useRef();
  useEffect(() => {
    const c = ref.current, ctx = c.getContext('2d');
    const d = devicePixelRatio || 1;
    c.width = size * d; c.height = size * d; ctx.scale(d, d);
    let raf, look = { x: 0, y: 0 }, target = { x: 0, y: 0 }, nextBlink = performance.now() + 2000, blink = 0;
    const a = paintHex(planet), b = paintHex(ring);
    const move = (e) => {
      const r = c.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const len = Math.hypot(dx, dy) || 1, k = Math.min(1, len / 300);
      target = { x: dx / len * k, y: dy / len * k };
    };
    addEventListener('mousemove', move);
    const draw = (t) => {
      const s = size, cx = s / 2, cy = s / 2, R = s * 0.3;
      look.x += (target.x - look.x) * 0.12; look.y += (target.y - look.y) * 0.12;
      if (t > nextBlink) { blink = t; nextBlink = t + 2500 + Math.random() * 3000; }
      const bl = blink && t - blink < 140 ? 1 - Math.abs((t - blink) / 70 - 1) : 0;
      const wob = Math.sin(t / 700) * 0.03;
      ctx.clearRect(0, 0, s, s);
      // Кольцо сзади
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.32);
      ctx.strokeStyle = b; ctx.lineWidth = s * 0.035; ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.ellipse(0, 0, R * 1.75, R * 0.5, 0, Math.PI, Math.PI * 2); ctx.stroke(); ctx.restore();
      // Тело
      const g = ctx.createRadialGradient(cx - R * 0.4, cy - R * 0.5, R * 0.1, cx, cy, R * 1.2);
      g.addColorStop(0, '#fff'); g.addColorStop(0.18, a); g.addColorStop(1, b);
      ctx.fillStyle = g; ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.ellipse(cx, cy, R * (1 + wob), R * (1 - wob), 0, 0, Math.PI * 2); ctx.fill();
      // Кольцо спереди
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.32);
      ctx.strokeStyle = b; ctx.lineWidth = s * 0.035;
      ctx.beginPath(); ctx.ellipse(0, 0, R * 1.75, R * 0.5, 0, 0, Math.PI); ctx.stroke(); ctx.restore();
      // Лицо
      const fx = cx + look.x * R * 0.35, fy = cy + look.y * R * 0.3 - R * 0.05;
      ctx.fillStyle = '#0B0C10';
      const eh = Math.max(0.12, 1 - bl) * R * 0.13;
      for (const dx of [-R * 0.28, R * 0.28]) { ctx.beginPath(); ctx.ellipse(fx + dx, fy, R * 0.1, mood === 'sleep' ? R * 0.025 : eh, 0, 0, Math.PI * 2); ctx.fill(); }
      ctx.strokeStyle = '#0B0C10'; ctx.lineWidth = s * 0.018; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(fx, fy + R * 0.18, R * 0.13, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); removeEventListener('mousemove', move); };
  }, [size, planet, ring, mood]);
  return html`<canvas ref=${ref} style=${{ width: size + 'px', height: size + 'px', display: 'block' }}></canvas>`;
}

// MARK: - Аватар профиля

export function initials(name) {
  const s = (name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('');
  return (s || 'S').toUpperCase();
}

export function Avatar({ name, color = 'sky', photo, size = 28, pro }) {
  const c = paintHex(color);
  const style = { width: size + 'px', height: size + 'px', fontSize: size * 0.38 + 'px',
    background: photo ? `center/cover url("${photo}")` : `linear-gradient(135deg, ${c}, color-mix(in srgb, ${c} 70%, transparent))` };
  return html`<span class=${'avatar' + (pro ? ' pro' : '')} style=${style}>${photo ? '' : initials(name)}</span>`;
}

// MARK: - Мелочи

export const Toggle = ({ on, onChange, disabled }) =>
  html`<button type="button" class=${'toggle' + (on ? ' on' : '')} disabled=${disabled} onClick=${() => onChange(!on)} aria-pressed=${on}></button>`;

export const Spinner = ({ style }) => html`<span class="spinner" style=${style}></span>`;

export function SearchField({ value, onInput, placeholder = 'Поиск', autofocus, onKeyDown }) {
  return html`<label class="field"><${Icon} name="search" style=${{ color: 'var(--muted)', fontSize: '13px' }} />
    <input value=${value} onInput=${(e) => onInput(e.target.value)} placeholder=${placeholder} autofocus=${autofocus} onKeyDown=${onKeyDown} />
    ${value ? html`<button class="icon-btn" style="width:18px;height:18px" onClick=${() => onInput('')}><${Icon} name="x" /></button>` : null}
  </label>`;
}

/** «Найдено ⟦слово⟧» → разметка с подсветкой. */
export function highlighted(snippet) {
  const parts = (snippet || '').split(/⟦|⟧/);
  return parts.map((p, i) => (i % 2 ? html`<mark>${p}</mark>` : p));
}

const rtf = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' });
export function relative(ms) {
  const diff = (ms - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return 'только что';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day');
  return new Date(ms).toLocaleDateString('ru', { day: 'numeric', month: 'short', year: abs > 86400 * 300 ? 'numeric' : undefined });
}
export const timeHM = (ms) => new Date(ms).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });

export function useInterval(fn, ms) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => { const t = setInterval(() => saved.current(), ms); return () => clearInterval(t); }, [ms]);
}

export const SectionHead = ({ label, title, italic, subtitle, children }) => html`
  <div class="section-head">
    <div class="grow"><${Mono}>${label}<//><${Serif} lead=${title} italic=${italic} size=${34} style=${{ marginTop: '8px' }} />
      ${subtitle ? html`<p>${subtitle}</p>` : null}</div>
    <div class="row">${children}</div>
  </div>`;

/** Выбор файла без формы: pickFile('image/*').then(file => …). */
export function pickFile(accept = '', multiple = false, directory = false) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    if (directory) input.webkitdirectory = true;
    input.onchange = () => resolve(multiple || directory ? [...input.files] : input.files[0] || null);
    input.click();
  });
}
