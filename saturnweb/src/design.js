// Витрина дизайн-системы (#/design): все компоненты в одном месте — по ней проверяют облик и берут образцы
// для новых экранов. Компоненты: ui.js (базовые), ds.js (облик BoardUI), settingsui.js (страницы настроек).
import { useState } from '../vendor/preact-htm.js';
import { Avatar, html, Icon, menu, modal, popover, SearchField, Skeleton, Spinner, toast, Toggle } from './ui.js';
import * as DS from './ds.js';
import * as U from './settingsui.js';

const Block = ({ title, id, children, note }) => html`<section class="dz-block" id=${'ds-' + id}>
  <header><h2>${title}</h2>${note ? html`<p>${note}</p>` : null}</header><div class="dz-body">${children}</div></section>`;
const Line = ({ children }) => html`<div class="dz-line">${children}</div>`;

const COLORS = ['var(--blue)', 'var(--teal)', 'var(--green)', 'var(--orange)', 'var(--red)', 'var(--indigo)', '#D6409F', 'var(--gray)'];

export function DesignView() {
  const [tags, setTags] = useState(['ui']);
  const [tokens, setTokens] = useState(['ГОСТ 31818.11', 'IEC 62053-21']);
  const [checks, setChecks] = useState({ a: true, b: false });
  const [plan, setPlan] = useState('pro');
  const [color, setColor] = useState(COLORS[0]);
  const [num, setNum] = useState(7);
  const [otp, setOtp] = useState('');
  const [combo, setCombo] = useState('task');
  const [page, setPage] = useState(3);
  const [on, setOn] = useState(true);
  const [seg, setSeg] = useState('list');
  const [q, setQ] = useState('');
  const [tree, setTree] = useState('spec');
  const [navPill, setNavPill] = useState('home');
  const [slider, setSlider] = useState(40);
  const [purpose, setPurpose] = useState('work');
  return html`<div class="dz">
    <header class="dz-head"><h1>Дизайн-система</h1>
      <p>Облик BoardUI на токенах Artifact. Новые экраны собираются из этих компонентов: <code>src/ui.js</code>, <code>src/ds.js</code>, <code>src/settingsui.js</code>.</p></header>

    <${Block} title="Кнопки" id="buttons" note="Button, Button Group, Icon Button, Link Button, Close Button, Social Button">
      <${Line}><button class="btn primary">Главное действие</button><button class="btn">Вторичное</button><button class="btn tinted">Тонированное</button>
        <button class="btn danger-ghost">Удалить</button><button class="btn" disabled>Недоступно</button><button class="link-btn">Ссылка-кнопка</button><//>
      <${Line}><div class="btn-group"><button class="btn">День</button><button class="btn">Неделя</button><button class="btn">Месяц</button></div>
        <button class="icon-btn" title="Настройки"><${Icon} name="settings" /></button><button class="icon-btn" title="Закрыть"><${Icon} name="x" /></button>
        <button class="btn small"><${Icon} name="plus" size=${13} />Маленькая</button><//>
      <${Line}><${DS.SocialButton} logo=${html`<${Icon} name="mail" size=${16} />`}>Войти через почту<//><${DS.SocialButton} dark logo=${html`<${Icon} name="lock-keyhole" size=${16} />`}>Войти по ключу<//><//>
    <//>

    <${Block} title="Поля ввода" id="inputs" note="Input, Textarea, Select, Search Field, Number Field, Combobox, Token Input, Input OTP">
      <div class="dz-grid">
        <label><span class="ds-label">Название</span><input class="input" placeholder="Например, «Изделие»" /></label>
        <label><span class="ds-label">Выбор</span><select class="select"><option>Встроенный цикл</option><option>Свой таскфлоу</option></select></label>
        <div><span class="ds-label">Поиск</span><${SearchField} value=${q} onInput=${setQ} placeholder="Найти…" /></div>
        <${DS.NumberField} label="Количество" value=${num} min=${0} max=${99} onChange=${setNum} suffix="шт." />
        <${DS.Combobox} label="Тип" value=${combo} onChange=${setCombo} options=${[{ value: 'task', label: 'Задача' }, { value: 'defect', label: 'Ошибка', detail: 'DEF' }, { value: 'story', label: 'История' }, { value: 'epic', label: 'Сборник' }]} />
        <label><span class="ds-label">Дата</span><input class="input" type="date" /></label>
        <label class="dz-wide"><span class="ds-label">Описание</span><textarea class="textarea" rows="3" placeholder="Пара предложений…"></textarea></label>
        <div class="dz-wide"><${DS.TokenInput} label="Стандарты" value=${tokens} onChange=${setTokens} suggestions=${['IEC 62052-11', 'ГОСТ 31819.21', 'СТО 34.01']} /></div>
        <div><span class="ds-label">Код из письма</span><${DS.InputOTP} value=${otp} onChange=${setOtp} onComplete=${() => toast('Код введён')} /></div>
      </div>
    <//>

    <${Block} title="Выбор" id="choice" note="Checkbox, Radio, Switch, Checkbox Card, Radio Card, Segmented Control, Slider, Color Picker">
      <${Line}><label class="wi-check"><input type="checkbox" checked /> Флажок</label><label class="wi-check"><input type="radio" name="dz-r" checked /> Вариант 1</label>
        <label class="wi-check"><input type="radio" name="dz-r" /> Вариант 2</label><${Toggle} on=${on} onChange=${setOn} label="Переключатель" />
        <div class="seg">${[['list', 'Список'], ['board', 'Доска'], ['table', 'Таблица']].map(([k, t]) => html`<button class=${seg === k ? 'on' : ''} onClick=${() => setSeg(k)}>${t}</button>`)}</div><//>
      <div class="dz-grid">
        <${DS.CheckboxCard} icon="bell" title="Уведомления" detail="Письмо, когда вас упомянули" checked=${checks.a} onChange=${(v) => setChecks({ ...checks, a: v })} />
        <${DS.CheckboxCard} icon="calendar" title="Календарь" detail="Сроки задач в календаре" checked=${checks.b} onChange=${(v) => setChecks({ ...checks, b: v })} />
      </div>
      <${DS.RadioCards} name="dz-plan" value=${plan} onChange=${setPlan} columns=${3} options=${[{ value: 'free', title: 'Бесплатный', detail: 'Для себя' }, { value: 'pro', title: 'Pro', detail: 'Модели и встречи' }, { value: 'team', title: 'Команда', detail: 'Общие пространства' }]} />
      <div class="dz-wizard">
        <${DS.WizardHead} title="Для чего это пространство?" subtitle="Wizard Head и Option Cards — шаги мастера" step=${0} steps=${2} onClose=${() => toast('Закрыть')} />
        <${DS.OptionCards} label="Пример" value=${purpose} onChange=${setPurpose} options=${[
          { value: 'work', title: 'Для работы', detail: 'У выбранной карточки раскрывается уточнение', art: html`<${Icon} name="building-2" size=${32} />`, extra: html`<span class="muted small">Уточнение варианта</span>` },
          { value: 'personal', title: 'Для личной жизни', detail: 'Без уточнения', art: html`<${Icon} name="house" size=${32} />` }]} />
      </div>
      <${Line}><input type="range" min="0" max="100" value=${slider} style=${{ '--fill': slider + '%', width: '220px' }} onInput=${(e) => setSlider(+e.target.value)} aria-label="Слайдер" />
        <${DS.ColorSwatches} colors=${COLORS} value=${color} onChange=${setColor} /><//>
    <//>

    <${Block} title="Метки и статусы" id="labels" note="Badge, Chip, Tag Group, Counter, Status Dot, Kbd, Avatar, Tooltip">
      <${Line}><${DS.Badge}>Черновик<//><${DS.Badge} tone="accent">Новое<//><${DS.Badge} tone="success">Готово<//><${DS.Badge} tone="warning">Ждёт<//><${DS.Badge} tone="danger">Ошибка<//>
        <span class="chip">Чип</span><span class="badge">12</span><//>
      <${Line}><${DS.StatusDot} label="В сети" /><span>В сети</span><${DS.StatusDot} tone="warning" /><span>Отошёл</span><${DS.StatusDot} tone="danger" /><span>Ошибка</span>
        <${DS.StatusDot} tone="accent" pulse /><span>Идёт запись</span><${DS.Kbd} keys="⌘ K" /><${DS.Kbd} keys="Esc" /><//>
      <${DS.TagGroup} label="Фильтр" tags=${[{ id: 'ui', label: 'Интерфейс' }, { id: 'api', label: 'API' }, { id: 'docs', label: 'Документация' }, { id: 'bug', label: 'Ошибка', tone: 'var(--red)' }]}
        selected=${tags} onToggle=${(id) => setTags(tags.includes(id) ? tags.filter((x) => x !== id) : [...tags, id])} />
      <${Line}>${['sky', 'mint', 'rose', 'violet', 'amber'].map((c, i) => html`<${Avatar} key=${c} name=${['Анна Ким', 'Олег Петров', 'Мира', 'Виктор Сим', 'Ева Лис'][i]} color=${c} size=${32} />`)}
        <button class="btn" title="Подсказка в стиле BoardUI: белая карточка со стрелкой">Наведите — подсказка</button><//>
    <//>

    <${Block} title="Обратная связь" id="feedback" note="Spinner, Skeleton, Progress, Meter, Toast, Announcement, Notification">
      <${Line}><${Spinner} /><span class="muted">Загрузка…</span><button class="btn" onClick=${() => toast('Настройки сохранены')}>Показать уведомление</button>
        <button class="btn" onClick=${() => toast('Не удалось сохранить', true)}>Ошибка</button><//>
      <div class="dz-grid">
        <div class="col" style="gap:8px"><${Skeleton} width="70%" /><${Skeleton} /><${Skeleton} width="45%" /></div>
        <div class="col" style="gap:14px"><${DS.Meter} label="Хранилище" value=${3.2} max=${5} format=${(v, m) => `${v} из ${m} ГБ`} /><${DS.Meter} label="Задачи спринта" value=${46} max=${50} /></div>
      </div>
      <${DS.Announcement} tone="accent" title="Таскфлоу переехал" onClose=${() => toast('Скрыто')} action=${html`<button class="btn small primary">Открыть</button><button class="btn small">Позже</button>`}>Схема теперь открывается во всю страницу.<//>
    <//>

    <${Block} title="Навигация и структура" id="nav" note="Tabs, Nav Pills, Breadcrumb, Pagination, Accordion, Tree View, Carousel, Divider">
      <${DS.NavPills} active=${navPill} items=${[{ id: 'home', icon: 'house', label: 'Обзор', onClick: () => setNavPill('home') }, { id: 'mail', icon: 'mail', label: 'Почта', count: 3, onClick: () => setNavPill('mail') },
        { id: 'cal', icon: 'calendar', label: 'Календарь', onClick: () => setNavPill('cal') }, { id: 'rec', icon: 'audio-lines', label: 'Записи', onClick: () => setNavPill('rec') }]} />
      <${DS.Breadcrumb} items=${[{ label: 'Команда', icon: 'users', onClick: () => {} }, { label: 'Изделие', onClick: () => {} }, { label: 'Задачи' }]} />
      <${DS.Pagination} page=${page} pages=${12} onPage=${setPage} />
      <${DS.Divider} label="или" />
      <div class="dz-grid">
        <${DS.Accordion} defaultOpen=${['a']} items=${[{ id: 'a', icon: 'waypoints', title: 'Что такое таскфлоу?', body: 'Схема статусов и переходов, по которой идут элементы типа.' },
          { id: 'b', icon: 'users', title: 'Кто меняет настройки?', detail: 'Архитектор и Модераторы', body: 'Остальные участники видят настройки только для чтения.' }]} />
        <${DS.TreeView} selected=${tree} onSelect=${setTree} defaultOpen=${['docs', 'tech']} nodes=${[{ id: 'docs', label: 'Документация', icon: 'book-open', children: [
          { id: 'tech', label: 'Технические требования', icon: 'folder', children: [{ id: 'spec', label: 'Спецификация', icon: 'file-text', meta: 'v2' }, { id: 'tests', label: 'Испытания', icon: 'file-text' }] },
          { id: 'notes', label: 'Заметки', icon: 'file-text' }] }]} />
      </div>
      <${DS.Carousel} slides=${['Первый слайд', 'Второй слайд', 'Третий слайд'].map((t, i) => html`<div class="dz-slide" style=${{ '--sc': COLORS[i] }}>${t}</div>`)} />
    <//>

    <${Block} title="Файлы" id="files" note="File Upload">
      <${DS.FileUpload} hint="PNG, JPG или PDF до 10 МБ" onFiles=${(f) => toast('Выбрано: ' + f.map((x) => x.name).join(', '))} />
      <${DS.FileUpload} compact title="Перетащите SVG или нажмите" onFiles=${(f) => toast('Выбрано: ' + f[0].name)} />
    <//>

    <${Block} title="Слои" id="layers" note="Dropdown, Context Menu, Popover, Modal, Drawer, Help Tip">
      <${Line}><button class="btn" onClick=${(e) => menu(e.currentTarget, [{ header: 'Действия' }, { label: 'Изменить', icon: 'pencil' }, { label: 'Дублировать', icon: 'copy' }, '-', { label: 'Удалить', icon: 'trash-2', danger: true }])}>Меню</button>
        <button class="btn" onClick=${(e) => popover(e.currentTarget, () => html`<div class="col" style="gap:6px"><b>Поповер</b><span class="muted small">Произвольное содержимое у кнопки.</span></div>`, { width: 240 })}>Поповер</button>
        <button class="btn" onClick=${() => modal((close) => html`<div class="modal-head"><div class="modal-title">Модальное окно</div></div><div class="modal-body muted">Затемнение, скругление 24px.</div>
          <div class="modal-foot"><button class="btn" onClick=${close}>Отмена</button><button class="btn primary" onClick=${close}>Готово</button></div>`)}>Модальное окно</button>
        <button class="btn" onClick=${() => U.sheet('Боковая панель', () => html`<${U.Field} label="Название"><input class="input" /><//><${U.SwitchRow} title="Включено" detail="Пояснение под заголовком"><${Toggle} on=${true} label="Включено" /><//>`)}>Боковая панель</button>
        <${DS.HelpTip}>Длинное пояснение — под «?», а не абзацем на экране.<//><//>
    <//>

    <${Block} title="Страницы настроек" id="settings" note="Группа, строка, пустое состояние — settingsui.js (рецепт Settings Modal)">
      <${U.Group} label="Группа" hint="Подпись и пояснение над карточкой" action=${html`<button class="btn small"><${Icon} name="plus" size=${13} />Добавить</button>`}>
        <${U.Row} icon="bell" title="Строка с переключателем" detail="Пояснение — одной строкой"><${Toggle} on=${on} onChange=${setOn} label="Пример" /><//>
        <${U.Row} icon="waypoints" tone="var(--accent)" title="Строка-ссылка" detail="Открывает боковую панель" onClick=${() => toast('Открыто')} />
      <//>
      <${U.Group} label="Пусто"><${U.Empty} icon="inbox" title="Здесь пока ничего" text="Пустое состояние объясняет и предлагает главное действие." action=${html`<button class="btn">Создать</button>`} /><//>
    <//>
  </div>`;
}
