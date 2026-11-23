// Artifact Pro — как UI/ProView.swift: тарифы и текущий план. Магазина пока нет, поэтому цены нет:
// пока MONTHLY_PRICE не задана, у Pro написано «Скоро», а переключатель «Год» спрятан.
import { useState } from '../vendor/preact-htm.js';
import { isPro, refresh, useAccount } from './account.js';
import { alertBox, html, Icon } from './ui.js';

const MONTHLY_PRICE = null; // ₽ в месяц
const YEARLY_DISCOUNT = 15;

const FREE = ['Пространства, страницы и редактор', 'Почта и календарь', 'Свои модели и ключи', 'Artifact MCP для чтения'];
const PRO = ['Всё из бесплатного', 'Модели Artifact без своего ключа', 'Записи встреч: расшифровка и саммари', 'Больше почтовых ящиков и календарей',
  'Синхронизация в браузере и на всех устройствах', 'Artifact MCP с записью для агентов'];

const price = (yearly) => MONTHLY_PRICE == null ? null : `${Math.round(MONTHLY_PRICE * (yearly ? 1 - YEARLY_DISCOUNT / 100 : 1))} ₽`;

function Plan({ title, amount, note, blurb, features, badge, pro, children }) {
  return html`<div class=${'plan' + (pro ? ' plan-pro' : '')}>
    ${pro ? html`<div class="plan-paint" aria-hidden="true"></div>` : null}
    <div class="plan-head"><span class="plan-title">${title}</span>${badge ? html`<span class="plan-badge">${badge}</span>` : null}</div>
    <div class="plan-price"><span class="serif">${amount}</span>${note ? html`<span class="muted">${note}</span>` : null}</div>
    <div class="plan-blurb">${blurb}</div>
    <ul class="plan-list">${features.map((f) => html`<li><${Icon} name="check" />${f}</li>`)}</ul>
    ${children}
  </div>`;
}

export function ProView() {
  const a = useAccount();
  const [yearly, setYearly] = useState(false);
  const pro = isPro();
  const until = a.me?.plan?.until;
  const status = pro
    ? (until ? `Pro действует до ${new Date(until).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Pro активен бессрочно')
    : 'Сейчас у вас бесплатный план';
  return html`<div class="scroll"><div class="pricing">
    <div class="pricing-head">
      <div class="pricing-eyebrow"><span></span>Тарифы</div>
      <h1 class="serif">Простые тарифы.<br /><span class="muted">Без сюрпризов.</span></h1>
    </div>
    ${MONTHLY_PRICE == null ? null : html`<div class="billing">
      <span class=${yearly ? 'muted' : ''}>Месяц</span>
      <button class=${'switch' + (yearly ? ' on' : '')} role="switch" aria-checked=${yearly} aria-label="Оплата за год" onClick=${() => setYearly(!yearly)}><i></i></button>
      <span class=${yearly ? '' : 'muted'}>Год −${YEARLY_DISCOUNT}%</span>
    </div>`}
    <div class="plans">
      <${Plan} title="Бесплатный" amount="0 ₽" note="/мес" badge=${pro ? '' : 'Текущий'}
        blurb="Для тех, кто собирает дела, заметки и почту в одном месте." features=${FREE}>
        <div class="plan-cta quiet">${pro ? 'Доступен всегда' : 'Ваш план'}</div>
      <//>
      <${Plan} pro title="Pro" amount=${price(yearly) || 'Скоро'} note=${MONTHLY_PRICE == null ? '' : '/мес'} badge=${pro ? 'Текущий' : 'Популярный'}
        blurb="Для тех, кто держит в голове слишком много." features=${PRO}>
        <button class="plan-cta dark" disabled=${pro}
          onClick=${() => alertBox('Скоро', 'Магазин Artifact Pro появится в одном из следующих обновлений. А пока Pro можно получить, записавшись на тестирование.')}>${pro ? 'Pro активен' : 'Оформить Pro'}</button>
      <//>
    </div>
    <div class="plan-status"><span class="muted">${status}</span><button class="btn small" onClick=${refresh}>Обновить статус</button></div>
  </div></div>`;
}
