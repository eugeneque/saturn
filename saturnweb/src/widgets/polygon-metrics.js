// Reuse the authenticated web app's metric editor and rendering inside the editor iframe.
import { html, render } from '../../vendor/preact-htm.js';
import { widgetConfig } from './kinds.js';
import { openMetricEditor } from './metric-editor.js';
import { metricOf } from './metrics.js';
import { RENDER } from './widgets.js';

// Внутри Widget Polygon схема — не отдельная тёмная карточка дашборда, а содержимое виджета редактора:
// заголовок уже есть в шапке виджета, цвета берутся из токенов редактора (они наследуются в Shadow DOM),
// а таблица на узком виджете оставляет столько колонок, сколько помещается, а не обрезает их.
const POLYGON_CSS = `
:host { display: block; height: 100%; }
.widget.polygon-metric { height: 100%; padding: 0; border-radius: 0; background: transparent; color: var(--ink); box-shadow: none; border: 0;
  overflow: hidden; container-type: inline-size; font: 13px/1.4 var(--sans); --a: var(--accent); }
.polygon-metric > .w-head { display: none; }
.polygon-metric .w-body { overflow: auto; scrollbar-width: none; }
.polygon-metric .w-body::-webkit-scrollbar { display: none; }
.polygon-metric .dim { color: var(--muted); }
.polygon-metric .faint { color: var(--faint); }
.polygon-metric .small { font-size: 12px; }
.polygon-metric .metric-num { font: 700 clamp(34px, 14cqw, 56px)/1 var(--sans); letter-spacing: -.035em; font-variant-numeric: tabular-nums; color: var(--ink); }
.polygon-metric .w-bar-track, .polygon-metric .w-track { background: color-mix(in srgb, var(--ink) 9%, transparent); }
.polygon-metric .witem:hover, .polygon-metric button.wbtn { background: color-mix(in srgb, var(--ink) 6%, transparent); }
.polygon-metric button.wbtn { color: var(--ink); border-radius: 99px; padding: 0 14px; font-weight: 600; }
.polygon-metric button.wbtn:hover { background: color-mix(in srgb, var(--ink) 10%, transparent); }
.polygon-metric table.w-table { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; font-size: 13px; }
/* Шапка (BoardUI Table) — серая скруглённая полоса во всю ширину виджета; строки — под ней с тонкими разделителями. */
.polygon-metric table.w-table th { height: 32px; padding: 0 12px; border: 0; background: var(--secondary); color: var(--muted);
  font: 500 12px var(--sans); letter-spacing: 0; text-transform: none; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.polygon-metric table.w-table th:first-child { border-radius: var(--radius-md) 0 0 var(--radius-md); }
.polygon-metric table.w-table th:last-child { border-radius: 0 var(--radius-md) var(--radius-md) 0; }
.polygon-metric table.w-table td { height: 40px; padding: 0 12px; border-bottom: 1px solid var(--border);
  vertical-align: middle; max-width: none !important; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.polygon-metric table.w-table tbody tr:last-child td { border-bottom: 0; }
.polygon-metric table.w-table td:first-child { font-weight: 600; font-variant-numeric: tabular-nums; }
.polygon-metric table.w-table tbody tr.go:hover td, .polygon-metric table.w-table tbody tr.go:focus-visible td { background: color-mix(in srgb, var(--ink) 4%, transparent); }
.polygon-metric table.w-table tbody tr.go:focus-visible { outline: none; }
.polygon-metric .w-ic-cell { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.polygon-metric .sql-error { color: #FF453A; }
@container (max-width: 680px) { .polygon-metric table.w-table :is(th, td):nth-child(n+5) { display: none; } }
@container (max-width: 500px) { .polygon-metric table.w-table :is(th, td):nth-child(n+4) { display: none; } }
@container (max-width: 360px) { .polygon-metric table.w-table :is(th, td):nth-child(n+3) { display: none; } }
@container (max-width: 220px) { .polygon-metric table.w-table :is(th, td):nth-child(n+2) { display: none; } }
`;

/** Название схемы для шапки виджета — то же, что показывает дашборд. */
export function metricTitle(w) {
  const cfg = widgetConfig(w);
  return cfg.title || (cfg.mode === 'sql' ? 'SQL' : metricOf(cfg.metric)?.title) || 'Метрика';
}

export function installPolygonMetrics(target) {
  if (target.SaturnCustomWidgets) return;
  const roots = new WeakMap();
  target.SaturnCustomWidgets = {
    edit(w, onSave) {
      return openMetricEditor(w ? { ...w, kind: 'metric', span: 2 } : null, { polygon: true, onSave });
    },
    title: metricTitle,
    render(body, w) {
      let root = roots.get(body);
      if (!root) {
        body.textContent = '';
        const host = body.ownerDocument.createElement('div');
        host.style.cssText = 'height:100%;min-width:0';
        body.append(host);
        const shadow = host.attachShadow({ mode: 'open' });
        const css = body.ownerDocument.createElement('link');
        css.rel = 'stylesheet'; css.href = new URL('../../app.css', import.meta.url).href;
        const style = body.ownerDocument.createElement('style');
        style.textContent = POLYGON_CSS;
        root = body.ownerDocument.createElement('div');
        root.className = 'widget polygon-metric';
        shadow.append(css, style, root);
        roots.set(body, root);
      }
      render(html`<${RENDER.metric} size=${2} w=${{ ...w, kind: 'metric' }} />`, root);
    },
    dispose(body) {
      const root = roots.get(body);
      if (root) render(null, root);
      roots.delete(body);
    },
  };
}
