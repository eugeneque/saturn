import { useEffect, useState } from '../vendor/preact-htm.js';
import { html, Icon, Mono, Serif } from './ui.js';
import * as S from './store.js';
import { WidgetCard } from './legacy-dashboard.js';
import { KINDS as REGISTRY, defaultSize } from './widgets/kinds.js';
import { openMetricEditor } from './widgets/metric-editor.js';
import { open } from './workspace.js';
const CURATED = ['weather', 'mail', 'calendar', 'rates'];
const KINDS = Object.keys(REGISTRY);
const TITLES = Object.fromEntries(Object.entries(REGISTRY).map(([k, v]) => [k, v[0]]));
export function DashboardView() {
  const db = S.useData(), [editing, setEditing] = useState(false), [drag, setDrag] = useState(null);
  useEffect(() => {
    if (S.setting('home.curated.v1')) return;
    CURATED.forEach(k => { if (!S.db.widgets.some(w => w.kind === k)) S.addWidget(k, defaultSize(k), 'color'); });
    S.setSetting('home.curated.v1', '1');
  }, []);
  const widgets = db.widgets.filter(w => KINDS.includes(w.kind));
  const move = target => {
    if (!drag || target === drag) return;
    const ids = db.widgets.map(w => w.id), from = ids.indexOf(drag), to = ids.indexOf(target);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1); ids.splice(to, 0, drag); S.reorderWidgets(ids); setDrag(null);
  };
  return html`<div class="scroll"><main class="home home-concept">
    <header class="home-header"><div><${Mono}>${new Date().toLocaleDateString('ru', {weekday:'long',day:'numeric',month:'long'})}<//><${Serif} lead="Главная" size=${38} /></div><button class="btn" onClick=${() => setEditing(!editing)}><${Icon} name="sliders-horizontal" />${editing ? 'Готово' : 'Настроить'}</button></header>
    <div class="home-split"><section class="home-guide"><span class="home-eyebrow">ВАШЕ ПРОСТРАНСТВО</span><h1>Освободите место<br/><em>для важного.</em></h1><p>Соберите мысли, планы и знания в одном месте. Начните с небольшой записи — остальное сложится по ходу дня.</p>
      ${[['01','Запишите мысль','Создайте страницу для идеи, заметки или нового проекта.','file-text',() => { const id = db.spaces[0]?.id || S.createSpace('Личное','🪐'); open({type:'page',id:S.createPage(id)}); }],['02','Спланируйте день','Посмотрите встречи и оставьте время для себя.','calendar',() => open({type:'calendar'})],['03','Оставайтесь на связи','Откройте почту и ответьте на важные сообщения.','mail',() => open({type:'mail'})]].map(([n,t,d,i,action]) => html`<button class="home-guide-step" onClick=${action}><span>${n}</span><div><h2>${t}</h2><p>${d}</p></div><${Icon} name="arrow-up-right" /></button>`)}
    </section><aside class="home-instruments"><div class="home-section-title"><h2>Сегодня под рукой</h2><span class="muted">${widgets.length} / ${KINDS.length}</span></div>
      ${editing ? html`<div class="home-add">${KINDS.filter(k => k !== 'metric' && !widgets.some(w => w.kind === k)).map(k => html`<button class="btn" onClick=${() => S.addWidget(k, defaultSize(k), 'color')}>+ ${TITLES[k]}</button>`)}
        <button class="btn primary" onClick=${() => openMetricEditor()}><${Icon} name="wand-sparkles" /> Своя метрика</button>
        <p class="muted">Перетаскивайте карточки. Цвет, размер и удаление — в меню правой кнопки.</p></div>` : null}
      <div class="wgrid home-widget-grid">${widgets.map(w => html`<div key=${w.id} class="home-widget-slot" style=${{gridColumn: w.span === 3 ? 'span 2' : 'span 1'}} draggable=${editing} onDragStart=${() => setDrag(w.id)} onDragEnd=${() => setDrag(null)} onDragOver=${e => { if(editing) e.preventDefault(); }} onDrop=${e => {e.preventDefault(); move(w.id);}}><${WidgetCard} w=${w} /></div>`)}</div>
      ${!widgets.length ? html`<p class="home-empty">Здесь спокойно. Добавьте нужные блоки через «Настроить».</p>` : null}
    </aside></div></main></div>`;
}
