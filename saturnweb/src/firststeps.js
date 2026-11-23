// «Первые шаги»: карточка внизу сайдбара для тех, кто только что прошёл знакомство — как UI/FirstSteps.swift.
// Включается в конце знакомства, пропадает, когда все шаги выполнены или карточку закрыли.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { connectCalendar } from './calendar/sheets.js';
import * as S from './store.js';
import { html, Icon } from './ui.js';

const ON = 'firstSteps.on';
const DONE = 'firstSteps.done';

const STEPS = [
  { id: 'page', icon: 'file-text', title: 'Первая страница', action: 'Создать', detail: 'Запишите мысль, задачу или план: всё лежит в ваших пространствах.' },
  { id: 'mail', icon: 'mail', title: 'Подключите почту', action: 'Подключить', detail: 'Письма из всех ящиков будут рядом со страницами и встречами.' },
  { id: 'calendar', icon: 'calendar', title: 'Подключите календарь', action: 'Подключить', detail: 'События появятся на главной и в сайдбаре.' },
  { id: 'look', icon: 'palette', title: 'Выберите планету', action: 'Выбрать', detail: 'Акцентный цвет и образ Artifact — под ваше настроение.' },
];

export const startFirstSteps = () => S.setSetting(ON, '1');

const marked = () => new Set((S.setting(DONE) || '').split(',').filter(Boolean));
const derived = {
  page: () => S.db.pages.length > 0,
  mail: () => S.db.mailAccounts.length > 0,
  calendar: () => S.db.calAccounts.length > 0,
  look: () => false,
};
const isDone = (s) => marked().has(s.id) || derived[s.id]();

export function FirstSteps({ go }) {
  S.useData();
  const [index, setIndex] = useState(-1);
  const done = STEPS.filter(isDone).length;
  const visible = S.setting(ON) === '1' && done < STEPS.length;
  useEffect(() => { if (index < 0 && visible) setIndex(Math.max(0, STEPS.findIndex((s) => !isDone(s)))); });
  if (!visible || index < 0) return null;

  const step = STEPS[Math.min(index, STEPS.length - 1)];
  const finished = isDone(step);
  const next = () => {
    for (let i = 1; i <= STEPS.length; i++) {
      const j = (index + i) % STEPS.length;
      if (!isDone(STEPS[j])) return setIndex(j);
    }
  };
  const run = () => {
    if (finished) return next();
    if (step.id === 'page') {
      const space = S.db.spaces[0]?.id || S.createSpace('Личное', '🗂️');
      go({ type: 'page', id: S.createPage(space, null) });
    } else if (step.id === 'mail') go({ type: 'mail' });
    else if (step.id === 'calendar') connectCalendar();
    else go({ type: 'settings', id: 'general' });
    if (step.id === 'page' || step.id === 'look') {
      S.setSetting(DONE, [...marked(), step.id].join(','));
      next();
    }
  };

  return html`<div class="first-steps">
    <div class="fs-art">
      <span class="fs-ico"><${Icon} name=${finished ? 'check' : step.icon} /></span>
      <button class="fs-go" onClick=${run}>${finished ? 'Готово' : step.action}</button>
    </div>
    <div class="fs-body">
      <div class="fs-title">${step.title}</div>
      <div class="fs-detail">${step.detail}</div>
      <div class="fs-foot">
        <span class="fs-ring" style=${{ '--p': (done / STEPS.length) * 100 }}></span>
        <span>${done} из ${STEPS.length}</span><span class="grow"></span>
        <button class="fs-skip" onClick=${() => S.setSetting(ON, null)}>Пропустить</button>
        <button class="fs-next" onClick=${next}>Далее</button>
      </div>
    </div>
  </div>`;
}
