// Saturn Pro — как UI/ProView.swift: что входит, текущий план. Магазина пока нет.
import { isPro, refresh, useAccount } from './account.js';
import { alertBox, html, Icon, Moment, Serif } from './ui.js';

const FEATURES = [
  ['sparkles', 'Модели без ограничений', 'Пересказ, задачи и вопросы по страницам, саммари встреч.'],
  ['mic', 'Записи встреч', 'Расшифровка, саммари, задачи и даты из разговора.'],
  ['mail', 'Больше почты', 'Несколько ящиков и календарей в одном месте.'],
  ['refresh-cw', 'Синхронизация', 'Одна база в браузере и на всех устройствах.'],
];

export function ProView() {
  const a = useAccount();
  const pro = isPro();
  const until = a.me?.plan?.until;
  return html`<div class="scroll"><div class="section">
    <${Moment} style="border-radius:var(--card-r);height:260px;margin-bottom:28px" corners=${['Saturn', pro ? 'Pro активен' : 'Бесплатный план', '']}>
      <div style="height:100%;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center">
        <${Serif} lead="Saturn" italic="Pro" size=${56} /><div style="color:rgba(255,255,255,.62);margin-top:10px">Для тех, кто держит в голове слишком много.</div>
      </div><//>
    <div class="row" style="margin-bottom:22px">
      <div class="grow"><b>${pro ? 'Saturn Pro' : 'Бесплатный план'}</b><div class="muted">${pro ? (until ? `Действует до ${new Date(until).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Бессрочно') : 'Пространства, страницы, редактор, почта, свои модели и Saturn MCP.'}</div></div>
      <button class="btn" onClick=${refresh}>Обновить статус</button>
      ${pro ? null : html`<button class="btn primary" onClick=${() => alertBox('Скоро', 'Магазин Saturn Pro появится в одном из следующих обновлений. А пока Pro можно получить, записавшись на тестирование.')}>Оформить Pro</button>`}
    </div>
    <div class="serif" style="font-size:22px;margin-bottom:12px">Что входит</div>
    <div class="grid-cards">${FEATURES.map(([i, t, d]) => html`<div class="card"><${Icon} name=${i} size=${20} style=${{ color: 'var(--accent)' }} /><div style="font-weight:600;margin-top:8px">${t}</div><div class="muted small">${d}</div></div>`)}</div>
  </div></div>`;
}
