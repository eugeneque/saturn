// Компоненты дизайн-системы Artifact — облик BoardUI (boardui.com/components) на наших токенах (editor/tokens.css).
// Новые экраны собираются из них и из ui.js (Button, IconButton, Toggle, menu, popover, modal, toast, Avatar, Spinner,
// SearchField, Skeleton) и settingsui.js (группы и строки настроек, боковая панель). Витрина всех компонентов — #/design.
// Стили — блок «Компоненты дизайн-системы (src/ds.js)» в app.css, классы ds-*.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { html, Icon, pickFile, popover } from './ui.js';

const cx = (...a) => a.filter(Boolean).join(' ');

// MARK: - Метки и значки

/** Badge: короткая подпись-плашка. tone: neutral | accent | success | warning | danger. */
export const Badge = ({ tone = 'neutral', children }) => html`<span class=${'ds-badge ' + tone}>${children}</span>`;

/** Status Dot: точка с ореолом. tone: success | warning | danger | accent | neutral; pulse — «идёт сейчас». */
export const StatusDot = ({ tone = 'success', pulse, label }) => html`<span class=${cx('ds-dot', tone, pulse && 'pulse')} role=${label ? 'img' : null} aria-label=${label || null}><i></i></span>`;

/** Kbd: клавиша или сочетание — Kbd keys="⌘ K". */
export const Kbd = ({ keys = '' }) => html`<span class="ds-kbds">${String(keys).split(/\s+/).filter(Boolean).map((k) => html`<kbd>${k}</kbd>`)}</span>`;

/**
 * Tag Group: набор меток. tags — [{ id, label, tone? }]; selected — id выбранных (для фильтров);
 * onToggle(id) делает метки выбираемыми, onRemove(id) показывает крестик.
 */
export function TagGroup({ tags, selected = [], onToggle, onRemove, label, size = 'sm', empty }) {
  return html`<div class="ds-tags-wrap">${label ? html`<span class="ds-label">${label}</span>` : null}
    <div class="ds-tags" role=${onToggle ? 'listbox' : 'list'} aria-multiselectable=${onToggle ? 'true' : null}>
      ${tags.map((t) => { const on = selected.includes(t.id); return html`<span key=${t.id} role=${onToggle ? 'option' : 'listitem'} aria-selected=${onToggle ? String(on) : null}
        class=${cx('ds-tag', size, on && 'on', onToggle && 'clickable')} style=${t.tone ? { '--tc': t.tone } : null} tabindex=${onToggle ? 0 : null}
        onClick=${onToggle ? () => onToggle(t.id) : null} onKeyDown=${onToggle ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(t.id); } } : null}>
        <span class="ellipsis">${t.label}</span>
        ${onRemove ? html`<button type="button" class="ds-tag-x" aria-label=${'Убрать ' + t.label} title="Убрать" onClick=${(e) => { e.stopPropagation(); onRemove(t.id); }}><${Icon} name="x" size=${10} /></button>` : null}
      </span>`; })}
      ${!tags.length && empty ? html`<span class="ds-hint">${empty}</span>` : null}
    </div></div>`;
}

/**
 * Token Input: поле, в котором значения становятся метками. Enter, запятая или Tab — добавить;
 * Backspace в пустом поле — убрать последнее. suggestions — подсказки списком под полем.
 */
export function TokenInput({ value = [], onChange, placeholder = 'Добавить…', label, suggestions = [], disabled }) {
  const [text, setText] = useState('');
  const [focus, setFocus] = useState(false);
  const add = (v) => { v = v.trim(); if (v && !value.includes(v)) onChange([...value, v]); setText(''); };
  const hints = text ? suggestions.filter((s) => !value.includes(s) && s.toLowerCase().includes(text.toLowerCase())).slice(0, 6) : [];
  return html`<label class=${cx('ds-token-input', focus && 'focus', disabled && 'disabled')}>
    ${label ? html`<span class="ds-label">${label}</span>` : null}
    <span class="ds-token-box">
      ${value.map((v) => html`<span key=${v} class="ds-token">${v}${disabled ? null : html`<button type="button" aria-label=${'Убрать ' + v} onClick=${(e) => { e.preventDefault(); onChange(value.filter((x) => x !== v)); }}><${Icon} name="x" size=${10} /></button>`}</span>`)}
      ${disabled ? null : html`<input value=${text} placeholder=${value.length ? '' : placeholder} aria-label=${label || placeholder}
        onFocus=${() => setFocus(true)} onBlur=${() => { setFocus(false); add(text); }} onInput=${(e) => setText(e.target.value)}
        onKeyDown=${(e) => {
          if ((e.key === 'Enter' || e.key === ',' || (e.key === 'Tab' && text)) && !e.isComposing) { e.preventDefault(); add(hints[0] && e.key !== ',' && text.length > 1 ? hints[0] : text); }
          else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        }} />`}
    </span>
    ${focus && hints.length ? html`<span class="ds-token-hints">${hints.map((h) => html`<button type="button" key=${h} onMouseDown=${(e) => { e.preventDefault(); add(h); }}>${h}</button>`)}</span>` : null}
  </label>`;
}

// MARK: - Выбор

/** Checkbox Card: карточка-выбор с подписью и пояснением, флажок справа. */
export const CheckboxCard = ({ title, detail, icon, checked, onChange, disabled }) => html`<label class=${cx('ds-choice', checked && 'on', disabled && 'disabled')}>
  ${icon ? html`<span class="ds-choice-ic">${typeof icon === 'string' ? html`<${Icon} name=${icon} size=${16} />` : icon}</span>` : null}
  <span class="ds-choice-text"><span class="ds-choice-title">${title}</span>${detail ? html`<span class="ds-choice-detail">${detail}</span>` : null}</span>
  <input type="checkbox" checked=${checked} disabled=${disabled} onChange=${(e) => onChange(e.target.checked)} />
</label>`;

/** Radio Card: группа карточек-вариантов. options — [{ value, title, detail, icon }]. */
export const RadioCards = ({ name, value, options, onChange, columns }) => html`<div class="ds-choices" role="radiogroup" style=${columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : null}>
  ${options.map((o) => html`<label key=${o.value} class=${cx('ds-choice', value === o.value && 'on')}>
    ${o.icon ? html`<span class="ds-choice-ic"><${Icon} name=${o.icon} size=${16} /></span>` : null}
    <span class="ds-choice-text"><span class="ds-choice-title">${o.title}</span>${o.detail ? html`<span class="ds-choice-detail">${o.detail}</span>` : null}</span>
    <input type="radio" name=${name} checked=${value === o.value} onChange=${() => onChange(o.value)} />
  </label>`)}
</div>`;

/** Шапка шага мастера (диалог из нескольких шагов): «назад» слева, «закрыть» справа, по центру заголовок, подзаголовок
 *  и точки шагов. onBack не задан — стрелка остаётся на месте, но неактивна (шапка не прыгает между шагами). */
export const WizardHead = ({ title, subtitle, step, steps, onBack, onClose }) => html`<div class="ds-wizard-head">
  <div class="ds-wizard-bar">
    <button type="button" class="icon-btn" aria-label="Назад" title="Назад" disabled=${!onBack} onClick=${onBack}><${Icon} name="arrow-left" /></button>
    ${steps > 1 ? html`<span class="ds-wizard-dots" aria-label=${`Шаг ${step + 1} из ${steps}`}>${Array.from({ length: steps }, (_, i) => html`<i class=${cx(i === step && 'on', i < step && 'done')}></i>`)}</span>` : null}
    <button type="button" class="icon-btn" aria-label="Закрыть" title="Закрыть" onClick=${onClose}><${Icon} name="x" /></button>
  </div>
  <h2 class="ds-wizard-title">${title}</h2>
  ${subtitle ? html`<p class="ds-wizard-sub">${subtitle}</p>` : null}
</div>`;

/** Option Cards: крупные карточки-варианты с иллюстрацией (выбор «для чего» в мастерах). У выбранной под карточкой
 *  раскрывается её extra — уточнение именно этого варианта. options — [{ value, title, detail, art, extra }]. */
export const OptionCards = ({ value, options, onChange, label }) => html`<div class="ds-options" role="radiogroup" aria-label=${label}>
  ${options.map((o) => html`<div key=${o.value} class=${cx('ds-option', value === o.value && 'on')}>
    <button type="button" role="radio" aria-checked=${value === o.value} class="ds-option-main" onClick=${() => onChange(o.value)}>
      ${o.art ? html`<span class="ds-option-art" aria-hidden="true">${o.art}</span>` : null}
      <span class="ds-option-text"><span class="ds-option-title">${o.title}</span>${o.detail ? html`<span class="ds-option-detail">${o.detail}</span>` : null}</span>
    </button>
    ${o.extra ? html`<div class=${cx('fold', value === o.value && 'open')} inert=${value !== o.value}><div><div class="ds-option-extra">${o.extra}</div></div></div>` : null}
  </div>`)}
</div>`;

/** Color Swatches: готовые цвета кругами (Color Picker BoardUI, без свободного выбора). */
export const ColorSwatches = ({ colors, value, onChange, label = 'Цвет' }) => html`<div class="ds-swatches" role="radiogroup" aria-label=${label}>
  ${colors.map((c) => html`<button key=${c} type="button" role="radio" aria-checked=${value === c} aria-label=${c} class=${cx('ds-swatch', value === c && 'on')} style=${{ '--sw': c }} onClick=${() => onChange(c)}></button>`)}
</div>`;

/** Number Field: число с кнопками − и +, стрелки ↑/↓ меняют на шаг. */
export function NumberField({ value, onChange, min = -Infinity, max = Infinity, step = 1, label, suffix, width, disabled }) {
  const clamp = (v) => Math.min(max, Math.max(min, v));
  const set = (v) => { if (!Number.isNaN(v)) onChange(clamp(v)); };
  return html`<label class=${cx('ds-number', disabled && 'disabled')} style=${width ? { width: width + 'px' } : null}>
    ${label ? html`<span class="ds-label">${label}</span>` : null}
    <span class="ds-number-box">
      <input type="text" inputmode="numeric" value=${value ?? ''} disabled=${disabled} aria-label=${label || 'Число'}
        onInput=${(e) => { const v = parseFloat(String(e.target.value).replace(',', '.')); if (!Number.isNaN(v)) set(v); }}
        onKeyDown=${(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); set((+value || 0) + (e.key === 'ArrowUp' ? step : -step)); } }} />
      ${suffix ? html`<span class="ds-number-suffix">${suffix}</span>` : null}
      <span class="ds-number-steps">
        <button type="button" tabindex="-1" aria-label="Меньше" disabled=${disabled || value <= min} onClick=${(e) => { e.preventDefault(); set((+value || 0) - step); }}><${Icon} name="minus" size=${12} /></button>
        <button type="button" tabindex="-1" aria-label="Больше" disabled=${disabled || value >= max} onClick=${(e) => { e.preventDefault(); set((+value || 0) + step); }}><${Icon} name="plus" size=${12} /></button>
      </span>
    </span>
  </label>`;
}

/** Input OTP: код из отдельных клеток; вставка разносится по клеткам, onComplete — когда заполнено. */
export function InputOTP({ length = 6, value = '', onChange, onComplete, error }) {
  const refs = useRef([]);
  const chars = Array.from({ length }, (_, i) => value[i] || '');
  const put = (i, s) => {
    const digits = s.replace(/\D/g, '');
    if (!digits && s) return;
    const next = (value.slice(0, i) + digits + value.slice(i + digits.length)).slice(0, length);
    onChange(next);
    refs.current[Math.min(length - 1, i + Math.max(1, digits.length))]?.focus();
    if (next.length === length && !next.includes(' ')) onComplete?.(next);
  };
  return html`<div class=${cx('ds-otp', error && 'error')} role="group" aria-label="Код подтверждения">
    ${chars.map((c, i) => html`<input key=${i} ref=${(el) => (refs.current[i] = el)} class="ds-otp-cell" inputmode="numeric" autocomplete=${i ? 'off' : 'one-time-code'} maxlength=${i ? 1 : length}
      value=${c} aria-label=${'Цифра ' + (i + 1)} onInput=${(e) => put(i, e.target.value)} onFocus=${(e) => e.target.select()}
      onKeyDown=${(e) => { if (e.key === 'Backspace' && !c && i) { e.preventDefault(); onChange(value.slice(0, i - 1)); refs.current[i - 1]?.focus(); } }} />`)}
  </div>`;
}

/**
 * Combobox: поле с поиском и списком вариантов. options — [{ value, label, detail? }].
 * Стрелки и Enter выбирают, Esc закрывает; свободный ввод — allowCustom.
 */
export function Combobox({ value, options, onChange, placeholder = 'Выберите…', label, allowCustom }) {
  const cur = options.find((o) => o.value === value);
  const [q, setQ] = useState(cur?.label || '');
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  useEffect(() => { if (!open) setQ(cur?.label || (allowCustom ? value || '' : '')); }, [value, open]);
  const list = options.filter((o) => !q || q === cur?.label || o.label.toLowerCase().includes(q.toLowerCase()));
  const pick = (o) => { onChange(o ? o.value : q); setOpen(false); };
  return html`<label class=${cx('ds-combo', open && 'open')}>
    ${label ? html`<span class="ds-label">${label}</span>` : null}
    <span class="ds-combo-box">
      <input value=${q} placeholder=${placeholder} role="combobox" aria-expanded=${open} aria-label=${label || placeholder}
        onFocus=${(e) => { setOpen(true); e.target.select(); }} onBlur=${() => setTimeout(() => setOpen(false), 120)}
        onInput=${(e) => { setQ(e.target.value); setOpen(true); setI(0); }}
        onKeyDown=${(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setI((x) => Math.min(list.length - 1, x + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
          else if (e.key === 'Enter') { e.preventDefault(); if (list[i]) pick(list[i]); else if (allowCustom) pick(null); }
          else if (e.key === 'Escape') setOpen(false);
        }} />
      <${Icon} name="chevron-down" size=${14} class="ds-combo-chev" />
    </span>
    ${open ? html`<span class="ds-combo-list" role="listbox">${list.length ? list.map((o, j) => html`<button type="button" key=${o.value} role="option" aria-selected=${o.value === value}
        class=${cx('ds-combo-opt', j === i && 'focus')} onMouseDown=${(e) => { e.preventDefault(); pick(o); }} onMouseEnter=${() => setI(j)}>
        <span class="grow ellipsis">${o.label}</span>${o.detail ? html`<span class="ds-hint">${o.detail}</span>` : null}${o.value === value ? html`<${Icon} name="check" size=${14} />` : null}</button>`)
      : html`<span class="ds-combo-empty">${allowCustom && q ? `Enter — использовать «${q}»` : 'Ничего не найдено'}</span>`}</span>` : null}
  </label>`;
}

// MARK: - Загрузка, прогресс, листание

/** File Upload: зона для перетаскивания файла или выбора по клику. onFiles(File[]). */
export function FileUpload({ accept = '', multiple, onFiles, title = 'Перетащите файл или нажмите, чтобы выбрать', hint, compact }) {
  const [over, setOver] = useState(0);
  const take = (files) => { const list = [...(files || [])]; if (list.length) onFiles(multiple ? list : [list[0]]); };
  return html`<div class=${cx('ds-upload', over && 'over', compact && 'compact')} role="button" tabindex="0" aria-label=${title}
    onClick=${async () => take(await pickFile(accept, multiple).then((f) => (Array.isArray(f) ? f : f ? [f] : [])))}
    onKeyDown=${async (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); take(await pickFile(accept, multiple).then((f) => (Array.isArray(f) ? f : f ? [f] : []))); } }}
    onDragEnter=${(e) => { e.preventDefault(); setOver((n) => n + 1); }} onDragLeave=${() => setOver((n) => Math.max(0, n - 1))}
    onDragOver=${(e) => e.preventDefault()} onDrop=${(e) => { e.preventDefault(); setOver(0); take(e.dataTransfer.files); }}>
    <span class="ds-upload-ic"><${Icon} name="upload" size=${18} /></span>
    <span class="ds-upload-title">${over ? 'Отпустите, чтобы загрузить' : title}</span>
    ${hint ? html`<span class="ds-hint">${hint}</span>` : null}
  </div>`;
}

/** Meter: доля от целого с подписью и числом справа; tone меняется по порогам warn/danger (доли 0…1). */
export function Meter({ value, max = 100, label, format = (v, m) => `${Math.round((v / m) * 100)}%`, warn = 0.75, danger = 0.9 }) {
  const k = max ? Math.min(1, Math.max(0, value / max)) : 0;
  return html`<div class=${cx('ds-meter', k >= danger ? 'danger' : k >= warn ? 'warn' : '')}>
    <div class="ds-meter-head">${label ? html`<span>${label}</span>` : null}<span class="ds-meter-val">${format(value, max)}</span></div>
    <div class="ds-meter-track" role="meter" aria-valuemin="0" aria-valuemax=${max} aria-valuenow=${value} aria-label=${label || null}><i style=${{ width: k * 100 + '%' }}></i></div>
  </div>`;
}

/** Pagination: «назад / номера / вперёд»; длинные ряды схлопываются в «…». */
export function Pagination({ page, pages, onPage }) {
  const nums = [];
  for (let n = 1; n <= pages; n++) if (n === 1 || n === pages || Math.abs(n - page) <= 1) nums.push(n); else if (nums[nums.length - 1] !== '…') nums.push('…');
  return html`<nav class="ds-pages" aria-label="Страницы">
    <button type="button" class="ds-page nav" disabled=${page <= 1} aria-label="Предыдущая" onClick=${() => onPage(page - 1)}><${Icon} name="chevron-left" size=${15} /></button>
    ${nums.map((n, i) => (n === '…' ? html`<span key=${'g' + i} class="ds-page gap">…</span>`
      : html`<button type="button" key=${n} class=${cx('ds-page', n === page && 'on')} aria-current=${n === page ? 'page' : null} onClick=${() => onPage(n)}>${n}</button>`))}
    <button type="button" class="ds-page nav" disabled=${page >= pages} aria-label="Следующая" onClick=${() => onPage(page + 1)}><${Icon} name="chevron-right" size=${15} /></button>
  </nav>`;
}

/** Carousel: слайды с листанием стрелками и точками-индикаторами (активная — вытянутая). */
export function Carousel({ slides, label = 'Карусель' }) {
  const [i, setI] = useState(0);
  const go = (n) => setI((n + slides.length) % slides.length);
  return html`<div class="ds-carousel" role="region" aria-roledescription="карусель" aria-label=${label}>
    <div class="ds-carousel-track" style=${{ transform: `translateX(${-i * 100}%)` }}>${slides.map((s, j) => html`<div key=${j} class="ds-slide" aria-hidden=${j !== i}>${s}</div>`)}</div>
    <div class="ds-carousel-bar">
      <div class="ds-carousel-dots">${slides.map((_, j) => html`<button type="button" key=${j} class=${j === i ? 'on' : ''} aria-label=${'Слайд ' + (j + 1)} onClick=${() => setI(j)}></button>`)}</div>
      <span class="grow"></span>
      <button type="button" class="icon-btn" aria-label="Назад" onClick=${() => go(i - 1)}><${Icon} name="chevron-left" size=${15} /></button>
      <button type="button" class="icon-btn" aria-label="Вперёд" onClick=${() => go(i + 1)}><${Icon} name="chevron-right" size=${15} /></button>
    </div>
  </div>`;
}

// MARK: - Структура и сообщения

/** Accordion: раскрывающиеся разделы. items — [{ id, title, detail?, icon?, body }]; multiple — несколько открытых. */
export function Accordion({ items, multiple, defaultOpen = [] }) {
  const [open, setOpen] = useState(defaultOpen);
  const toggle = (id) => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : multiple ? [...o, id] : [id]));
  return html`<div class="ds-accordion">${items.map((it) => { const on = open.includes(it.id); return html`<div key=${it.id} class=${cx('ds-acc-item', on && 'open')}>
    <button type="button" class="ds-acc-trigger" aria-expanded=${on} onClick=${() => toggle(it.id)}>
      ${it.icon ? html`<${Icon} name=${it.icon} size=${18} class="ds-acc-ic" />` : null}
      <span class="ds-choice-text"><span class="ds-acc-title">${it.title}</span>${it.detail ? html`<span class="ds-choice-detail">${it.detail}</span>` : null}</span>
      <${Icon} name="chevron-down" size=${16} class="ds-acc-chev" />
    </button>
    <div class="ds-acc-panel" hidden=${!on}><div class="ds-acc-body">${it.body}</div></div>
  </div>`; })}</div>`;
}

/** Tree View: дерево с линиями-направляющими. nodes — [{ id, label, icon?, meta?, children? }]. */
export function TreeView({ nodes, selected, onSelect, defaultOpen = [] }) {
  const [open, setOpen] = useState(defaultOpen);
  const row = (n, depth) => {
    const kids = n.children?.length, on = open.includes(n.id);
    return html`<div key=${n.id} role="treeitem" aria-expanded=${kids ? on : null} aria-selected=${selected === n.id}>
      <div class=${cx('ds-tree-row', selected === n.id && 'on')} style=${{ '--depth': depth }} onClick=${() => onSelect?.(n.id)}>
        ${Array.from({ length: depth }, (_, d) => html`<span key=${d} class="ds-tree-guide" style=${{ left: 14 + d * 18 + 'px' }}></span>`)}
        ${kids ? html`<button type="button" class=${cx('ds-tree-chev', on && 'on')} aria-label=${on ? 'Свернуть' : 'Развернуть'} onClick=${(e) => { e.stopPropagation(); setOpen((o) => (on ? o.filter((x) => x !== n.id) : [...o, n.id])); }}><${Icon} name="chevron-right" size=${14} /></button>` : html`<span class="ds-tree-chev"></span>`}
        ${n.icon ? html`<${Icon} name=${n.icon} size=${16} class="ds-tree-ic" />` : null}
        <span class="grow ellipsis">${n.label}</span>${n.meta != null ? html`<span class="ds-hint">${n.meta}</span>` : null}
      </div>
      ${kids && on ? html`<div role="group">${n.children.map((c) => row(c, depth + 1))}</div>` : null}
    </div>`;
  };
  return html`<div class="ds-tree" role="tree">${nodes.map((n) => row(n, 0))}</div>`;
}

/** Breadcrumb: путь «Раздел / Подраздел / Здесь»; items — [{ label, icon?, onClick? }], последний — текущий. */
export const Breadcrumb = ({ items }) => html`<nav class="ds-crumbs" aria-label="Путь">${items.map((it, i) => html`
  ${i ? html`<${Icon} name="chevron-right" size=${12} class="ds-crumb-sep" />` : null}
  ${i < items.length - 1 && it.onClick ? html`<button type="button" class="ds-crumb" onClick=${it.onClick}>${it.icon ? html`<${Icon} name=${it.icon} size=${14} />` : null}${it.label}</button>`
    : html`<span class=${cx('ds-crumb', i === items.length - 1 && 'current')} aria-current=${i === items.length - 1 ? 'page' : null}>${it.icon ? html`<${Icon} name=${it.icon} size=${14} />` : null}${it.label}</span>`}`)}</nav>`;

/**
 * NavPills: компактная навигация из кнопок-значков (BoardUI Icon Tabs). У выбранной кнопки подпись плавно раскрывается
 * в «пилюлю», у остальных — только значок с подсказкой. items — [{ id, icon, label, onClick, count? }].
 */
export const NavPills = ({ items, active, label = 'Навигация' }) => html`<nav class="ds-navpills" aria-label=${label}>${items.map((it) => {
  const on = it.id === active;
  return html`<button type="button" key=${it.id} class=${cx('ds-navpill', on && 'on')} onClick=${it.onClick} title=${on ? null : it.label}
    aria-label=${it.label} aria-current=${on ? 'page' : null}>
    <${Icon} name=${it.icon} /><span class="ds-navpill-label" aria-hidden="true"><span>${it.label}</span></span>
    ${it.count ? html`<span class="ds-navpill-dot" aria-hidden="true"></span>` : null}
  </button>`; })}</nav>`;

/** Announcement: заметное сообщение в карточке — значок, заголовок, текст, действие и крестик. */
export const Announcement = ({ icon = 'sparkles', title, children, action, onClose, tone }) => html`<div class=${cx('ds-announce', tone)} role="status">
  <${Icon} name=${icon} size=${18} class="ds-announce-ic" />
  <div class="ds-announce-text"><b>${title}</b>${children ? html`<span>${children}</span>` : null}${action ? html`<div class="ds-announce-act">${action}</div>` : null}</div>
  ${onClose ? html`<button type="button" class="icon-btn ds-announce-x" aria-label="Скрыть" title="Скрыть" onClick=${onClose}><${Icon} name="x" size=${14} /></button>` : null}
</div>`;

/** Divider: линия; с подписью — линия, текст по центру, линия. */
export const Divider = ({ label }) => (label ? html`<div class="ds-divider labeled" role="separator"><span>${label}</span></div>` : html`<hr class="ds-divider" />`);

/** Social Button: вход через внешний сервис — логотип и подпись. */
export const SocialButton = ({ logo, children, dark, onClick }) => html`<button type="button" class=${cx('ds-social', dark && 'dark')} onClick=${onClick}>${logo ? html`<span class="ds-social-logo">${logo}</span>` : null}${children}</button>`;

/** Подсказка-пояснение к значку «?»: короткий текст во всплывающем окне по клику (для длинных пояснений вместо абзацев). */
export const HelpTip = ({ children, label = 'Подробнее' }) => html`<button type="button" class="icon-btn ds-help" aria-label=${label} title=${label}
  onClick=${(e) => popover(e.currentTarget, () => html`<div class="ds-help-pop">${children}</div>`, { width: 280 })}><${Icon} name="circle-help" size=${15} /></button>`;
