// Мастер нового пространства, в два шага: «Для чего это пространство?» (работа, личное, учёба; у работы — общее с командой
// или только для себя) и «Оформление» — название и аватар (эмодзи или своя картинка) с живым предпросмотром строки сайдбара.
import { useState } from '../vendor/preact-htm.js';
import { upload } from './api.js';
import * as DS from './ds.js';
import { squareImage } from './onboarding.js';
import { SpaceIcon } from './spacesettings.js';
import * as S from './store.js';
import { html, Icon, modal, toast, Toggle } from './ui.js';

const ICONS = ['🪐', '💼', '🏠', '📚', '🎓', '🚀', '🎯', '🌿', '🎨', '💡'];
const SVG_LIMIT = 64 * 1024;

// Рисунки в одну линию, цвет — от текста: одинаково читаются в светлой и тёмной теме.
const svg = (body) => html`<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ART = {
  work: svg(html`
    <path d="M8 42V14l12-5v33" fill="var(--surface)" /><path d="M20 42V18h18v24" fill="var(--surface)" />
    <path d="M12 17h4M12 22h4M12 27h4M12 32h4M24 23h3M31 23h3M24 28h3M31 28h3M24 33h3M31 33h3" />
    <path d="M27 42v-4h4v4M5 42h38M28 18v-4h6v4" />`),
  personal: svg(html`
    <path d="M10 22v20h28V22" fill="var(--surface)" /><path d="M6 24 24 8l18 16" />
    <path d="M32 13V8h4v8.5" /><path d="M20 42V31a4 4 0 0 1 8 0v11" /><path d="M13 27h4v4h-4zM31 27h4v4h-4z" />
    <path d="M4 42h40" /><path d="M41 42c1-3 3-4 4-4" />`),
  school: svg(html`
    <path d="M6 42V24h36v18" fill="var(--surface)" /><path d="M14 24V15l10-6 10 6v9" fill="var(--surface)" />
    <path d="M24 9V3l6 2-6 2" /><circle cx="24" cy="17" r="3" />
    <path d="M10 29h3v4h-3zM35 29h3v4h-3zM16 29h3v4h-3zM29 29h3v4h-3z" /><path d="M21 42v-9h6v9M3 42h42" />`),
};

const PURPOSES = {
  work: { title: 'Для работы', detail: 'Проекты, цели команды, заметки со встреч', name: 'Работа', icon: '💼' },
  personal: { title: 'Для личной жизни', detail: 'Пишите, думайте яснее, держите всё в порядке', name: 'Личное', icon: '🏠' },
  school: { title: 'Для учёбы', detail: 'Конспекты, исследования и задачи в одном месте', name: 'Учёба', icon: '📚' },
};

function NewSpaceWizard({ close, onCreated }) {
  const [step, setStep] = useState(0);
  const [purpose, setPurpose] = useState('');
  const [team, setTeam] = useState(true);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const [image, setImage] = useState('');
  const [busy, setBusy] = useState(false);
  const type = purpose === 'work' && team ? 'team' : 'personal';
  const preview = { name: name.trim() || PURPOSES[purpose]?.name || 'Пространство', icon, iconImage: image, type };

  const next = () => {
    if (!purpose) return;
    if (!name.trim()) setName(PURPOSES[purpose].name);
    if (!icon && !image) setIcon(PURPOSES[purpose].icon);
    setStep(1);
  };

  async function pickImage(file) {
    if (!file) return;
    setBusy(true);
    try {
      if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
        if (file.size > SVG_LIMIT) throw new Error('SVG больше 64 КБ — упростите файл');
        const text = await file.text();
        if (!/<svg[\s>]/i.test(text)) throw new Error('Это не SVG-файл');
        // data-URI в <img>: скрипты и внешние ссылки внутри SVG браузер так не исполняет.
        setImage('data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(text))));
      } else {
        if (!file.type.startsWith('image/')) throw new Error('Нужна картинка: PNG, JPG или SVG');
        setImage((await upload(await squareImage(file, 256))).url);
      }
    } catch (e) { toast(e.message || 'Не удалось загрузить картинку', true); }
    setBusy(false);
  }

  const create = () => {
    if (!name.trim() || busy) return;
    const id = S.createSpace(name.trim(), icon, type, { iconImage: image, purpose });
    close(); onCreated?.(id);
  };

  if (step === 0) return html`<div class="wiz">
    <${DS.WizardHead} title="Для чего это пространство?" subtitle="Пара шагов — и новое пространство готово" step=${0} steps=${2} onClose=${close} />
    <div class="modal-body wiz-body">
      <${DS.OptionCards} label="Для чего пространство" value=${purpose} onChange=${setPurpose} options=${Object.entries(PURPOSES).map(([value, p]) => ({
        value, title: p.title, detail: p.detail, art: ART[value],
        extra: value === 'work' ? html`<label class="wiz-team">
          <span class="wiz-team-ic"><${Icon} name="users" /></span>
          <span class="grow"><span class="wiz-team-t">Работать вместе с командой</span>
            <span class="wiz-team-d">${team ? 'Общее: пригласите коллег и откройте им нужные проекты' : 'Только для вас — сделать общим можно потом'}</span></span>
          <${Toggle} on=${team} onChange=${setTeam} label="Общее с командой" /></label>` : null,
      }))} />
    </div>
    <div class="wiz-foot"><button class="btn primary wiz-cta" disabled=${!purpose} onClick=${next}>Продолжить<${Icon} name="arrow-right" /></button></div>
  </div>`;

  return html`<form class="wiz" onSubmit=${(e) => { e.preventDefault(); create(); }}>
    <${DS.WizardHead} title="Оформите пространство" subtitle=${type === 'team' ? 'Название и аватар увидят все участники' : 'Название и аватар можно поменять в настройках'}
      step=${1} steps=${2} onBack=${() => setStep(0)} onClose=${close} />
    <div class="modal-body wiz-body">
      <div class="wiz-avatar">
        <span class="wiz-avatar-big"><${SpaceIcon} s=${preview} size=${72} /></span>
        <div class="wiz-avatar-pick">
          <div class="space-icon-pick">${ICONS.map((i) => html`<button type="button" key=${i} aria-label=${i}
            class=${'space-icon' + (icon === i && !image ? ' on' : '')} onClick=${() => { setIcon(i); setImage(''); }}>${i}</button>`)}</div>
          <div class="row" style="gap:8px">
            <${DS.FileUpload} compact accept="image/*,.svg" title=${busy ? 'Загружаем…' : 'Своя картинка'} hint="PNG, JPG или SVG" onFiles=${(f) => pickImage(f[0])} />
            ${image ? html`<button type="button" class="btn small" onClick=${() => setImage('')}>Убрать</button>` : null}
          </div>
        </div>
      </div>
      <label class="wiz-field"><span class="wiz-label">Название</span>
        <input class="input" value=${name} maxlength="120" onInput=${(e) => setName(e.target.value)} placeholder=${type === 'team' ? 'Например, «Команда продукта»' : 'Например, «Личное»'} autofocus /></label>
      <div class="wiz-preview" aria-label="Так пространство будет выглядеть в меню">
        <${SpaceIcon} s=${preview} size=${28} />
        <span class="grow wiz-preview-text"><span class="ellipsis">${preview.name}</span>
          <span class="wiz-preview-sub">${type === 'team' ? 'Общее · 1 участник' : 'Личное пространство'}</span></span>
        <${Icon} name="check" />
      </div>
    </div>
    <div class="wiz-foot"><button class="btn primary wiz-cta" disabled=${!name.trim() || busy}>Создать пространство</button></div>
  </form>`;
}

/** Открыть мастер; onCreated(id) — после создания (обычно — переключиться в новое пространство). */
export const newSpaceDialog = (onCreated) => modal((close) => html`<${NewSpaceWizard} close=${close} onCreated=${onCreated} />`, { size: 'wizard', label: 'Новое пространство' });
