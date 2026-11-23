// Первый вход — как UI/Onboarding.swift: профиль (аватар, имя, ник) → пространства → «добро пожаловать».
import { useState } from '../vendor/preact-htm.js';
import { upload } from './api.js';
import { account, saveProfile, useAccount } from './account.js';
import { startFirstSteps } from './firststeps.js';
import { addSpaces, db, seed, setSetting } from './store.js';
import { Avatar, html, Icon, Mono, Moment, PAINTS, paintHex, pickFile, SaturnMascot, Serif, toast } from './ui.js';

const SUGGESTIONS = [
  ['🪐', 'Личное'], ['💼', 'Работа'], ['📚', 'Учёба'], ['🚀', 'Проекты'], ['💡', 'Идеи'],
  ['🌿', 'Здоровье'], ['✈️', 'Путешествия'], ['💰', 'Финансы'], ['📖', 'Чтение'], ['🏠', 'Дом'],
].map(([icon, name]) => ({ icon, name }));

const cleanNick = (v) => v.toLowerCase().replace(/[^a-z0-9_.]/g, '').slice(0, 24);

export function Onboarding({ onDone }) {
  const a = useAccount();
  const user = a.me?.user || {};
  const [step, setStep] = useState(0);
  const [name, setName] = useState(user.name || '');
  const [nick, setNick] = useState(user.nickname || cleanNick((user.email || '').split('@')[0]));
  const [color, setColor] = useState(db.settings['profile.color'] || 'sky');
  const [photo, setPhoto] = useState(db.settings['profile.avatar'] || '');
  const [picked, setPicked] = useState([]);
  const [custom, setCustom] = useState('');
  const [saving, setSaving] = useState(false);

  const valid = nick.length >= 3 && name.trim();
  const existing = new Set(db.spaces.map((s) => s.name.toLowerCase()));
  const available = [...SUGGESTIONS.filter((s) => !existing.has(s.name.toLowerCase())), ...picked.filter((p) => !SUGGESTIONS.some((s) => s.name === p.name))];

  async function choosePhoto() {
    const f = await pickFile('image/*');
    if (!f) return;
    try { const r = await upload(await squareImage(f)); setPhoto(r.url); } catch (e) { toast(e.message, true); }
  }

  async function next() {
    if (step === 0) {
      if (!valid || saving) return;
      setSaving(true);
      const ok = await saveProfile(name.trim(), nick);
      setSaving(false);
      if (!ok) return;
      if (!db.settings['web.seeded']) await seed([]).catch((e) => toast(e.message, true));
      setSetting('profile.color', color);
      setSetting('profile.avatar', photo || null);
      setStep(1);
    } else if (step === 1) {
      await addSpaces(picked);
      setPicked([]);
      setStep(2);
    } else {
      startFirstSteps();
      setSetting('web.onboarded', '1');
      onDone();
    }
  }

  const titles = [['Как вас', 'зовут?'], ['Где будут', 'жить', 'заметки?'], ['Добро', 'пожаловать.']];
  const story = [
    'Аватар и имя видите вы, ник — ваш адрес в Artifact: по нему вас найдут, когда появятся общие пространства.',
    'Пространства — крупные разделы вашей базы: работа, учёба, личное. Внутри — папки и страницы. Добавить новые можно в любой момент.',
    'Подключите почту, календарь и модели в «Приложениях» — и Artifact начнёт собирать всё в одно место.',
  ];

  const profileStep = html`<div class="col" style="gap:26px">
    <div><${Mono}>Профиль<//><div class="serif" style="font-size:28px;margin-top:6px">Расскажите о себе</div></div>
    <div class="row" style="gap:20px">
      <button style="border:0;background:none;padding:0;position:relative" onClick=${choosePhoto} title="Выбрать фото">
        <${Avatar} name=${name} color=${color} photo=${photo} size=${92} />
        <span style="position:absolute;right:0;bottom:0;width:28px;height:28px;border-radius:50%;background:var(--ink);color:var(--bg);display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 2.5px var(--surface)"><${Icon} name="camera" size=${12} /></span>
      </button>
      <div class="col" style="gap:10px">
        <div class="row"><button class="btn" onClick=${choosePhoto}>Выбрать фото</button>${photo ? html`<button class="btn" onClick=${() => setPhoto('')}>Убрать</button>` : null}</div>
        <div class="row" style="gap:6px">${Object.keys(PAINTS).filter((p) => p !== 'agent').map((p) => html`
          <button class=${'swatch' + (color === p ? ' on' : '')} style=${{ background: paintHex(p), width: '18px', height: '18px' }} onClick=${() => setColor(p)} title=${PAINTS[p].title}></button>`)}</div>
        <div class="hint" style="margin:0">Цвет — для аватара без фото</div>
      </div>
    </div>
    <div><label class="label">Имя</label><input class="input" style="height:40px" placeholder="Как вас зовут" value=${name} onInput=${(e) => setName(e.target.value)} />
      <div class="hint">Так Artifact обращается к вам на дашборде.</div></div>
    <div><label class="label">Никнейм</label>
      <label class="field" style="height:40px"><span class="muted" style="font-size:15px">@</span>
        <input style="font-size:15px" placeholder="nickname" value=${nick} onInput=${(e) => { const v = cleanNick(e.target.value); setNick(v); e.target.value = v; }} onKeyDown=${(e) => e.key === 'Enter' && next()} /></label>
      <div class="hint">3–24 символа: латиница, цифры, точка и подчёркивание.</div></div>
    ${a.error ? html`<div class="error-text">${a.error}</div>` : null}
  </div>`;

  const addCustom = () => {
    const n = custom.trim().slice(0, 60);
    if (n && !picked.some((p) => p.name === n)) setPicked([...picked, { icon: '🗂️', name: n }]);
    setCustom('');
  };
  const spacesStep = html`<div class="col" style="gap:24px">
    <div><${Mono}>Пространства<//><div class="serif" style="font-size:28px;margin-top:6px">Выберите, с чего начать</div></div>
    ${db.spaces.length ? html`<div class="col"><div style="font-weight:500;font-size:13px">Уже есть</div>
      <div class="row" style="flex-wrap:wrap">${db.spaces.map((s) => html`<span class="pick" style="height:32px">${s.icon} ${s.name}</span>`)}</div></div>` : null}
    <div class="col"><div style="font-weight:500;font-size:13px">Добавить</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px">
        ${available.map((s) => { const on = picked.some((p) => p.name === s.name); return html`
          <button class=${'pick' + (on ? ' on' : '')} onClick=${() => setPicked(on ? picked.filter((p) => p.name !== s.name) : [...picked, s])}>
            <span>${s.icon}</span><span class="grow ellipsis" style="font-size:13.5px">${s.name}</span>
            <${Icon} name=${on ? 'circle-check' : 'circle-plus'} style=${{ color: on ? 'var(--accent)' : 'var(--faint)' }} /></button>`; })}
      </div></div>
    <div class="col"><div style="font-weight:500;font-size:13px">Своё</div>
      <div class="row"><input class="input" style="height:40px" placeholder="Название пространства" value=${custom} onInput=${(e) => setCustom(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && addCustom()} />
        <button class="btn" disabled=${!custom.trim()} onClick=${addCustom}>Добавить</button></div></div>
  </div>`;

  const tip = (icon, t, s) => html`<div class="row" style="align-items:flex-start;gap:12px"><span class="logo" style="width:32px;height:32px"><${Icon} name=${icon} /></span>
    <div><div style="font-weight:600">${t}</div><div class="muted small">${s}</div></div></div>`;
  const doneStep = html`<div class="col" style="gap:24px">
    <div class="row" style="gap:14px"><${Avatar} name=${name} color=${color} photo=${photo} size=${56} />
      <div><div class="serif" style="font-size:26px">${name}</div><div class="muted">@${a.me?.user?.nickname || nick} · ${a.me?.user?.email}</div></div></div>
    <div class="col"><${Mono}>Ваши пространства<//><div class="row" style="flex-wrap:wrap">${db.spaces.map((s) => html`<span class="pick" style="height:32px">${s.icon} ${s.name}</span>`)}</div></div>
    <div class="col" style="gap:14px"><${Mono}>Что дальше<//>
      ${tip('mail', 'Почта и календари', 'Подключите ящики и календари в «Приложениях».')}
      ${tip('sparkles', 'Модели', 'Claude или OpenAI помогут пересказывать и разбирать страницы.')}
      ${tip('waypoints', 'Artifact MCP', 'Дайте своим агентам доступ к базе знаний.')}
    </div>
  </div>`;

  return html`<div class="onb">
    <${Moment} class="onb-story">
      <div style="margin-bottom:auto"><${SaturnMascot} size=${64} /></div>
      <${Mono} style=${{ marginBottom: '14px' }}>Шаг ${step + 1} из 3<//>
      <${Serif} lead=${titles[step][0]} italic=${titles[step][1]} tail=${titles[step][2]} size=${44} />
      <p style="color:rgba(255,255,255,.62);font-size:14.5px;margin:16px 0 0">${story[step]}</p>
    <//>
    <div class="onb-main">
      <div class="onb-body"><div>${[profileStep, spacesStep, doneStep][step]}</div></div>
      <div class="onb-foot">
        ${step === 1 ? html`<button class="btn" onClick=${() => setStep(0)}>Назад</button>` : null}
        <button class="btn primary" style="height:34px;padding:0 18px" disabled=${(step === 0 && !valid) || saving} onClick=${next}>
          ${step === 2 ? 'Открыть Artifact' : saving ? 'Сохраняю…' : 'Дальше'}</button>
      </div>
    </div>
  </div>`;
}

/** Квадрат по центру, 512 px, PNG — как setAvatar в macOS. */
export async function squareImage(file, side = 512) {
  const img = await createImageBitmap(file);
  const s = Math.min(img.width, img.height);
  const c = document.createElement('canvas');
  c.width = c.height = side;
  c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, side, side);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new File([blob], 'avatar.png', { type: 'image/png' });
}
