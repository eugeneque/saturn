// Reuse the authenticated web app's metric editor and rendering inside the editor iframe.
import { html, render } from '../../vendor/preact-htm.js';
import { openMetricEditor } from './metric-editor.js';
import { RENDER } from './widgets.js';

export function installPolygonMetrics(target) {
  if (target.SaturnCustomWidgets) return;
  const roots = new WeakMap();
  target.SaturnCustomWidgets = {
    edit(w, onSave) {
      return openMetricEditor(w ? { ...w, kind: 'metric', span: 2 } : null, { polygon: true, onSave });
    },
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
        style.textContent = ':host { display:block; } .polygon-metric { height:100%; overflow:auto; padding:12px; }';
        root = body.ownerDocument.createElement('div');
        root.className = 'widget polygon-metric';
        root.style.setProperty('--a', 'var(--accent)');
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
