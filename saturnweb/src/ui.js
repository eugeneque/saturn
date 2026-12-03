// Общие элементы интерфейса: значки, меню, окна, всплывашки, «момент» с космосом, аватары.
// Аналог UI/Theme.swift.
import { h, html, render, useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { ICONS } from './icons.js';
import { enter, exit } from './motion.js';

export { html, h, render };

// MARK: - Цвета Artifact (Paint в macOS)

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

/** Цвет декоративной планеты; основной интерфейс использует системный --accent. */
export function accentFor(p) {
  if (p === 'agent' || !p) return '#2F7BF6';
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
  enter(el, 'rise');
  setTimeout(async () => {
    await exit(el, 'fade');
    el.remove();
    const index = toasts.indexOf(el);
    if (index >= 0) toasts.splice(index, 1);
  }, error ? 5000 : 2600);
}

// MARK: - Меню

let popHost = null;
function host() {
  if (!popHost) { popHost = document.createElement('div'); document.body.appendChild(popHost); }
  return popHost;
}

/**
 * Масштаб интерфейса (html { zoom } в app.css): во всех браузерах координаты мыши и getBoundingClientRect
 * отдаются в пикселях окна, а left/top и размеры — в масштабированных. Проба измеряет коэффициент один раз.
 */
let scaleK = 0;
export function viewScale() {
  if (!scaleK) {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:100px;top:0;width:1px;height:1px;visibility:hidden';
    document.body.appendChild(d);
    scaleK = d.getBoundingClientRect().left / 100 || 1;
    d.remove();
  }
  return scaleK;
}

/**
 * Нажатие «мимо» всплывающего окна. Страница редактора — iframe того же источника, и нажатия в нём не доходят
 * до документа оболочки: слушаем и документы таких фреймов, иначе меню не закрывалось кликом по странице.
 */
function onPressOutside(handler) {
  const docs = [document];
  for (const f of document.querySelectorAll('iframe')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch { /* чужой источник */ } }
  docs.forEach((d) => d.addEventListener('mousedown', handler, true));
  return () => docs.forEach((d) => d.removeEventListener('mousedown', handler, true));
}

// И наоборот: нажатие в оболочке закрывает меню внутри открытого редактора страницы (панель, «/», меню блока).
// Модуль импортируется и в тестах на Node с заглушкой document — там слушать нечего.
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('mousedown', () => {
  for (const f of document.querySelectorAll('iframe.editor-frame')) { try { f.contentWindow?.saturn?.dismiss?.(); } catch { /* ещё грузится */ } }
}, true);

// MARK: - Подсказки (BoardUI Tooltip)

/**
 * Подсказки ко всем кнопкам и значкам с атрибутом title — белая карточка в тонкой рамке со стрелкой, как Tooltip
 * BoardUI, вместо системного жёлтого/серого окошка. title остаётся в разметке (доступность, поиск в тестах);
 * на время наведения он прячется в data-tip-title, чтобы браузер не показал свою подсказку поверх нашей.
 */
function installTooltips() {
  if (installTooltips.done || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  installTooltips.done = true;
  const TARGET = 'button[title], a[title], [role="button"][title], .icon-btn[title], [data-tip-title]';
  let tip = null, owner = null, timer = 0, warmUntil = 0;
  const restore = (el) => { if (el?.dataset.tipTitle != null) { el.setAttribute('title', el.dataset.tipTitle); delete el.dataset.tipTitle; } };
  const hide = () => {
    clearTimeout(timer);
    if (owner) { restore(owner); owner = null; warmUntil = Date.now() + 350; }
    if (tip) { const t = tip; tip = null; t.classList.remove('on'); setTimeout(() => t.remove(), 160); }
  };
  const show = (el, text) => {
    tip = document.createElement('div');
    tip.className = 'ds-tip';
    tip.setAttribute('role', 'tooltip');
    tip.innerHTML = '<span></span><i></i>';
    tip.firstChild.textContent = text;
    document.body.appendChild(tip);
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, k = viewScale();
    const below = r.top - h - 10 < 6;
    const cx = r.left + r.width / 2;
    const left = Math.max(6, Math.min(cx - w / 2, innerWidth - w - 6));
    tip.style.left = left / k + 'px';
    tip.style.top = (below ? r.bottom + 8 : r.top - h - 8) / k + 'px';
    tip.style.setProperty('--caret', (cx - left) / k + 'px');
    tip.classList.toggle('below', below);
    requestAnimationFrame(() => tip?.classList.add('on'));
  };
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest?.(TARGET);
    if (el === owner) return;
    hide();
    if (!el || el.closest('input, textarea, select, [contenteditable="true"]')) return;
    const text = (el.getAttribute('title') || el.dataset.tipTitle || '').trim();
    if (!text) return;
    owner = el;
    el.dataset.tipTitle = text;
    el.removeAttribute('title');
    if (!el.hasAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', text);
    // Первая подсказка — с задержкой, соседние (пока «тёплая») — сразу, как в macOS.
    timer = setTimeout(() => { if (owner === el && el.isConnected) show(el, text); }, Date.now() < warmUntil ? 0 : 450);
  }, true);
  document.addEventListener('pointerout', (e) => { if (owner && !owner.contains(e.relatedTarget)) hide(); }, true);
  for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, hide, true);
  // Прокрутка уводит якорь — показанную подсказку прячем; ещё не показанная встанет уже на новое место.
  for (const type of ['scroll', 'wheel']) document.addEventListener(type, () => { if (tip) hide(); }, true);
  addEventListener('blur', hide);
}
installTooltips();

/**
 * Контекстное меню у точки или элемента. items: [{label, icon, action, danger, key} | '-' | {header} | {label, items}].
 */
export function menu(anchor, items, opts = {}) {
  const root = document.createElement('div');
  host().appendChild(root);
  let closed = false, stopOutside = () => {};
  const close = () => {
    if (closed) return;
    closed = true;
    stopOutside();
    document.removeEventListener('keydown', esc, true);
    opts.onClose?.();
    // Пока окно гаснет, оно уже не меню: не ловит клики и не видно читалкам и поиску по ролям.
    const el = root.firstElementChild;
    if (el) { el.removeAttribute('role'); el.setAttribute('aria-hidden', 'true'); el.style.pointerEvents = 'none'; }
    exit(el).then(() => { render(null, root); root.remove(); });
  };
  const outside = (e) => { if (!root.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  let x, y;
  if (anchor instanceof Event || anchor?.clientX != null) { x = anchor.clientX; y = anchor.clientY; }
  else { const r = anchor.getBoundingClientRect(); x = opts.align === 'end' ? r.right : r.left; y = r.bottom + 4; }

  const Menu = () => {
    const ref = useRef();
    const [sub, setSub] = useState(null);
    const [query, setQuery] = useState('');
    useEffect(() => { if (opts.search) ref.current?.querySelector('input')?.focus(); }, []);
    useEffect(() => {
      const el = ref.current, r = el.getBoundingClientRect();
      let left = opts.align === 'end' ? x - r.width : x;
      left = Math.max(8, Math.min(left, innerWidth - r.width - 8));
      const top = y + r.height > innerHeight - 8 ? Math.max(8, y - r.height - (anchor?.clientX != null ? 0 : 36)) : y;
      el.style.left = left / viewScale() + 'px'; el.style.top = top / viewScale() + 'px'; el.style.visibility = 'visible';
      if (!el.dataset.shown) { el.dataset.shown = '1'; enter(el); }
    }, [sub, query]);
    const list = sub ? [{ label: '← Назад', action: () => setSub(null), keep: true }, '-', ...sub] : items;
    const filtered = list.filter(Boolean).filter(it => !query || (it.label || '').toLocaleLowerCase().includes(query.toLocaleLowerCase()));
    const navigate = e => {
      if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
      const buttons = [...ref.current.querySelectorAll('button:not(:disabled)')];
      const index = buttons.indexOf(document.activeElement);
      if (e.key === 'Enter') { if (document.activeElement?.tagName === 'INPUT') { e.preventDefault(); buttons[0]?.click(); } return; }
      e.preventDefault();
      buttons[(index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    };
    return html`<div class="pop" role="menu" ref=${ref} onKeyDown=${navigate} style=${{ visibility: 'hidden', minWidth: (opts.width || 200) + 'px' }}>
      ${opts.search ? html`<input class="menu-search winput" autoFocus placeholder="Поиск действий…" aria-label="Поиск действий" value=${query} onInput=${e => setQuery(e.target.value)} />` : null}
      ${filtered.map((it) => it === '-' ? html`<div class="sep"></div>`
        : it.header ? html`<div class="mh">${it.header}</div>`
        : html`<button role="menuitem" class=${'mi' + (it.danger ? ' danger' : '')} disabled=${it.disabled} title=${it.title} style=${it.disabled ? { opacity: .45 } : null}
            onClick=${() => { if (it.items) { setQuery(''); return setSub(it.items); } if (!it.keep) close(); Promise.resolve().then(() => it.action?.()).catch(e => toast(e.message, true)); }}>
            ${it.icon != null ? html`<span class="ico">${typeof it.icon === 'string' && ICONS[it.icon] ? html`<${Icon} name=${it.icon} />` : it.icon}</span>` : null}
            <span class="ellipsis">${it.label}</span>
            ${it.note ? html`<span class="mi-note">${it.note}</span>` : null}
            ${it.items ? html`<span class="k">›</span>` : it.key ? html`<span class="k">${it.key}</span>` : null}
          </button>`)}
      ${query && !filtered.length ? html`<div class="mh">Ничего не найдено</div>` : null}
      ${opts.footer && !sub && !query ? html`<div class="page-menu-footer">${opts.footer}</div>` : null}
    </div>`;
  };
  render(html`<${Menu} />`, root);
  setTimeout(() => { if (!closed) { stopOutside = onPressOutside(outside); document.addEventListener('keydown', esc, true); } });
  return close;
}

/** Произвольное содержимое во всплывающем окне у элемента. render(close) → html. */
export function popover(anchor, content, opts = {}) {
  const root = document.createElement('div');
  host().appendChild(root);
  let closed = false, stopOutside = () => {};
  const close = () => {
    if (closed) return;
    closed = true;
    stopOutside();
    document.removeEventListener('keydown', esc, true);
    opts.onClose?.();
    // Пока окно гаснет, оно уже не меню: не ловит клики и не видно читалкам и поиску по ролям.
    const el = root.firstElementChild;
    if (el) { el.removeAttribute('role'); el.setAttribute('aria-hidden', 'true'); el.style.pointerEvents = 'none'; }
    exit(el).then(() => { render(null, root); root.remove(); });
  };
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
      el.style.left = left / viewScale() + 'px'; el.style.top = top / viewScale() + 'px'; el.style.visibility = 'visible';
      if (!el.dataset.shown) { el.dataset.shown = '1'; enter(el); }
    });
    return html`<div class="pop" ref=${ref} style=${{ visibility: 'hidden', padding: opts.padding ?? 12, width: opts.width ? opts.width + 'px' : undefined }}>${content(close)}</div>`;
  };
  render(html`<${Pop} />`, root);
  setTimeout(() => { if (!closed) { stopOutside = onPressOutside(outside); document.addEventListener('keydown', esc, true); } });
  return close;
}

// MARK: - Окна

let modalHost = null;
/** Модальное окно: modal((close) => html`…`, {wide}). Возвращает функцию закрытия. */
export function modal(content, opts = {}) {
  if (!modalHost) { modalHost = document.createElement('div'); document.body.appendChild(modalHost); }
  const el = document.createElement('div');
  modalHost.appendChild(el);
  const previousFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', keydown);
    opts.onClose?.();
    Promise.all([exit(el.querySelector('.modal-back'), 'fade'), exit(el.querySelector('.modal'), opts.motion)]).then(() => {
      render(null, el);
      el.remove();
      if (previousFocus?.isConnected) previousFocus.focus?.();
    });
  };
  const keydown = (e) => {
    if (el !== modalHost.lastChild) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const focusable = [...el.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')].filter((node) => !node.hidden && node.getClientRects().length);
    if (!focusable.length) { e.preventDefault(); el.querySelector('.modal')?.focus(); return; }
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', keydown);
  const Wrapper = () => html`<div class=${'modal-back' + (opts.size ? ' back-' + opts.size : '')} onMouseDown=${(e) => { if (e.target === e.currentTarget && !opts.sticky) close(); }}>
    <div class=${'modal ' + (opts.size || '')} role="dialog" aria-modal="true" aria-label=${opts.label || 'Диалог'} tabindex="-1">${content(close)}</div></div>`;
  render(html`<${Wrapper} />`, el);
  enter(el.querySelector('.modal-back'), 'fade');
  enter(el.querySelector('.modal'), opts.motion || 'scale');
  requestAnimationFrame(() => { if (!closed) (el.querySelector('[autofocus]') || el.querySelector('.modal'))?.focus(); });
  return close;
}

export function confirmBox(title, message, { ok = 'Удалить', danger = true } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const close = modal((c) => html`
      <div class="modal-head"><div class="modal-title">${title}</div></div>
      <div class="modal-body muted">${message}</div>
      <div class="modal-foot">
        <button class="btn" onClick=${() => { done = true; c(); resolve(false); }}>Отмена</button>
        <button class=${'btn primary' + (danger ? ' destructive' : '')}
          onClick=${() => { done = true; c(); resolve(true); }} autofocus>${ok}</button>
      </div>`, { onClose: () => { if (!done) resolve(false); } });
    return close;
  });
}

export function alertBox(title, message) {
  modal((c) => html`<div class="modal-head"><div class="modal-title">${title}</div></div>
    <div class="modal-body muted" style="white-space:pre-wrap">${message}</div>
    <div class="modal-foot"><button class="btn primary" onClick=${c}>Понятно</button></div>`);
}

export function promptBox(title, value = '', { ok = 'Сохранить', placeholder = '' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    modal((c) => {
      const submit = (e) => { e.preventDefault(); done = true; c(); resolve(e.target.elements.v.value.trim()); };
      return html`<form onSubmit=${submit}>
        <div class="modal-head"><div class="modal-title">${title}</div></div>
        <div class="modal-body"><input class="input" name="v" value=${value} placeholder=${placeholder} autofocus onFocus=${(e) => e.target.select()} /></div>
        <div class="modal-foot"><button type="button" class="btn" onClick=${() => { done = true; c(); resolve(null); }}>Отмена</button><button class="btn primary">${ok}</button></div>
      </form>`;
    }, { onClose: () => { if (!done) resolve(null); } });
  });
}

// MARK: - «Момент»

/** Акцентная поверхность для заставок и шапок разделов (MCP, «Что нового», загрузка). */
export const Moment = ({ children, class: cls = '', style, corners }) => html`
  <div class=${'moment ' + cls} style=${style}>
    <div class="moment-body" style="height:100%">${children}</div>
    ${corners ? html`<div style="position:absolute;left:16px;right:16px;bottom:14px;display:flex;justify-content:space-between;z-index:1">
      ${corners.map((c) => html`<div class="mono">${c}</div>`)}</div>` : null}
  </div>`;

/**
 * Маскот Artifact — мягкий шар с кольцом и лицом-точками; глаза смотрят за курсором и моргают.
 * Упрощённая версия Notch/SaturnView.swift: без чёлки, только для экранов приложения.
 */
export function SaturnMascot({ size = 78, planet = 'sky', ring = 'violet', mood = 'idle' }) {
  return html`<img src="./assets/brand/artifact-mark.svg" width=${size} height=${size} alt="Artifact" />`;
}

// MARK: - Аватар профиля

export function initials(name) {
  const s = (name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('');
  return (s || 'S').toUpperCase();
}

export function Avatar({ name, color = 'sky', photo, size = 28, pro }) {
  // BoardUI Avatar: мягкая заливка цвета и тёмные инициалы того же тона (фото — во весь круг).
  const c = paintHex(color);
  const style = { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.4) + 'px', '--av': c,
    ...(photo ? { background: `center/cover url("${photo}")` } : {}) };
  return html`<span class=${'avatar' + (pro ? ' pro' : '')} style=${style}>${photo ? '' : initials(name)}</span>`;
}

// MARK: - Мелочи

export const Toggle = ({ on, onChange, disabled, label, title }) =>
  html`<button type="button" class=${'toggle' + (on ? ' on' : '')} disabled=${disabled} onClick=${() => onChange(!on)} aria-pressed=${on} aria-label=${label} title=${title}></button>`;

export const Spinner = ({ style }) => html`<span class="spinner" style=${style}></span>`;

export function Button({ variant = 'secondary', size = 'default', class: cls = '', children, ...props }) {
  return html`<button class=${`btn ${variant} ${size === 'small' ? 'small' : ''} ${cls}`} ...${props}>${children}</button>`;
}

export function IconButton({ name, label, class: cls = '', ...props }) {
  return html`<button class=${`icon-btn ${cls}`} aria-label=${label} title=${props.title || label} ...${props}><${Icon} name=${name} /></button>`;
}

export const Card = ({ class: cls = '', children, ...props }) => html`<div class=${`card ${cls}`} ...${props}>${children}</div>`;
export const Badge = ({ class: cls = '', children, ...props }) => html`<span class=${`badge ${cls}`} ...${props}>${children}</span>`;
export const Skeleton = ({ width = '100%', height = 12, radius = 6, style, ...props }) => html`<span class="skeleton" aria-hidden="true" style=${{ width, height, borderRadius: radius, ...style }} ...${props}></span>`;
export const EmptyState = ({ icon = 'inbox', title, children, action }) => html`<div class="empty-state">
  ${icon ? html`<div class="empty-state-icon"><${Icon} name=${icon} size=${22} /></div>` : null}
  ${title ? html`<div class="serif">${title}</div>` : null}
  ${children ? html`<div class="empty-state-copy">${children}</div>` : null}${action}
</div>`;

/** Поле поиска (BoardUI Search Field): пилюля с лупой, кнопка очистки появляется с масштабом. */
export function SearchField({ value, onInput, placeholder = 'Поиск', autofocus, onKeyDown }) {
  return html`<label class="field search-field"><${Icon} name="search" style=${{ color: 'var(--muted)', fontSize: '13px' }} />
    <input type="search" value=${value} onInput=${(e) => onInput(e.target.value)} placeholder=${placeholder} autofocus=${autofocus} onKeyDown=${onKeyDown} aria-label=${placeholder} />
    <button type="button" class=${'icon-btn sf-clear' + (value ? ' on' : '')} tabindex=${value ? 0 : -1} aria-hidden=${value ? null : 'true'} title="Очистить поиск" onClick=${() => onInput('')}><${Icon} name="x" /></button>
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
