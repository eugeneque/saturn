// Общие кирпичики страниц настроек проекта и пространства — рецепт групп BoardUI на токенах Artifact:
// подпись группы (и действие справа) над карточкой-списком, строки «значок · название · сводка · контрол»,
// пустое состояние карточкой по центру и боковая панель (sheet) для редактирования одного объекта.
import { html, Icon, modal } from './ui.js';

/** Группа: подпись и пояснение над карточкой, действие («+ Добавить») — справа от подписи. */
export const Group = ({ label, hint, action, children, flush, class: cls = '' }) => html`<section class=${'sg ' + cls}>
  ${label || action ? html`<div class="sg-head"><div class="sg-title">${label ? html`<span class="sg-label">${label}</span>` : null}${hint ? html`<span class="sg-hint">${hint}</span>` : null}</div>
    ${action ? html`<div class="sg-actions">${action}</div>` : null}</div>` : null}
  <div class=${'sg-card' + (flush ? ' flush' : '')}>${children}</div>
</section>`;

/**
 * Строка группы. icon — имя значка или узел (lead); onClick делает всю строку кнопкой (со стрелкой справа).
 * Контролы справа (children) не открывают строку: клик по ним остаётся у них.
 */
export function Row({ icon, lead, tone, title, detail, onClick, children, label, class: cls = '' }) {
  const open = onClick ? (e) => { if (!e.target.closest('.sr-ctl')) onClick(e); } : null;
  const key = onClick ? (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onClick(e); } } : null;
  return html`<div class=${'sr' + (onClick ? ' sr-click' : '') + (cls ? ' ' + cls : '')} role=${onClick ? 'button' : null} tabindex=${onClick ? 0 : null}
      aria-label=${onClick ? label || (typeof title === 'string' ? title : null) : null} onClick=${open} onKeyDown=${key}>
    ${lead || icon ? html`<span class="sr-lead" style=${tone ? { '--tc': tone } : null}>${lead || html`<${Icon} name=${icon} size=${16} />`}</span>` : null}
    <span class="sr-text"><span class="sr-title">${title}</span>${detail ? html`<span class="sr-detail">${detail}</span>` : null}</span>
    ${children ? html`<span class="sr-ctl">${children}</span>` : null}
    ${onClick ? html`<${Icon} name="chevron-right" size=${15} class="sr-chev" />` : null}
  </div>`;
}

/** Пустое состояние внутри карточки: значок, пара строк и главное действие. */
export const Empty = ({ icon = 'inbox', title, text, action }) => html`<div class="sg-empty">
  <span class="sg-empty-ic"><${Icon} name=${icon} size=${18} /></span>
  <b>${title}</b>${text ? html`<span>${text}</span>` : null}${action || null}
</div>`;

/** Поле формы в боковой панели: подпись сверху, подсказка снизу. */
export const Field = ({ label, hint, children }) => html`<div class="sf"><span class="sf-label">${label}</span>${children}${hint ? html`<span class="sf-hint">${hint}</span>` : null}</div>`;

/** Строка-переключатель в боковой панели: текст слева, контрол справа (как SwitchCard у BoardUI). */
export const SwitchRow = ({ title, detail, children }) => html`<div class="sf-switch"><span class="sr-text"><span class="sr-title">${title}</span>${detail ? html`<span class="sr-detail">${detail}</span>` : null}</span>${children}</div>`;

/**
 * Боковая панель справа (Drawer BoardUI): заголовок, прокручиваемое тело и подвал. render(close) отдаёт
 * компонент — пусть он сам подписывается на данные (D.useDraft / S.useData), чтобы панель жила вместе с ними.
 */
export function sheet(title, render, { foot, width = 460, onClose } = {}) {
  return modal((close) => html`<div class="sheet-in" style=${{ '--sheet-w': width + 'px' }}>
    <header class="sheet-head"><h2>${title}</h2><button class="icon-btn" aria-label="Закрыть" title="Закрыть (Esc)" onClick=${close}><${Icon} name="x" size=${16} /></button></header>
    <div class="sheet-body">${render(close)}</div>
    ${foot ? html`<footer class="sheet-foot">${foot(close)}</footer>` : null}
  </div>`, { size: 'sheet', motion: 'sheet', label: title, onClose });
}
