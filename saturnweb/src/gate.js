// Экран входа: слева картина с деревом, справа на тёмном фоне за деревом — логин и пароль.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { access, login, signOut, useAccount } from './account.js';
import { html, Mono, Serif, Spinner } from './ui.js';

export function Gate({ onContinue }) {
  const a = useAccount();
  const state = access();
  const previousState = useRef(state);
  useEffect(() => {
    if (state === 'granted' && previousState.current !== 'granted') onContinue();
    previousState.current = state;
  }, [state]);
  const [name, setName] = useState(a.login || '');
  const [password, setPassword] = useState('');
  const granted = state === 'granted';

  const heading = granted ? ['С возвращением', 'в Artifact'] : ['Вход в', 'Artifact'];
  const subtitle = granted
    ? `Вы вошли как ${a.me.user.email}. Продолжите работу или войдите с другим аккаунтом.`
    : 'Введите логин или почту и пароль. Нет доступа или забыли пароль — обратитесь к администратору.';
  const submit = (e) => { e.preventDefault(); if (name.trim() && password && !a.busy) login(name.trim(), password); };
  const switchAccount = () => { setName(''); setPassword(''); signOut(); };

  const form = granted ? html`<div class="gate-form">
      <button class="gate-btn" onClick=${onContinue}>Открыть Artifact</button>
      <div class="gate-links"><button class="gate-link" onClick=${switchAccount}>Выйти и войти с другим аккаунтом</button></div>
    </div>`
    : html`<form class="gate-form" onSubmit=${submit}>
      <input class="gate-field" name="login" placeholder="Логин или почта" aria-label="Логин или почта" autocomplete="username" autocapitalize="none" spellcheck="false"
        value=${name} onInput=${(e) => setName(e.target.value)} autofocus />
      <input class="gate-field" name="password" type="password" placeholder="Пароль" aria-label="Пароль" autocomplete="current-password"
        value=${password} onInput=${(e) => setPassword(e.target.value)} />
      <button class="gate-btn" disabled=${a.busy || !name.trim() || !password}>${a.busy ? html`<${Spinner} />` : 'Войти'}</button>
    </form>`;

  return html`<div class="gate">
    <div class="gate-art"><img src="assets/gate.jpg" alt="" /></div>
    <div class="gate-tagline">
      <${Serif} lead="Ask questions." italic="Get answers." size=${40} />
      <${Mono}>Artifact · веб-версия<//>
    </div>
    <div class="gate-panel">
      <div class="gate-mid">
        <div>
          <h1><${Serif} lead=${heading[0]} italic=${heading[1]} size=${46} style=${{ fontSize: 'clamp(34px, 4.2vw, 50px)' }} /></h1>
          <p class="sub">${subtitle}</p>
        </div>
        ${form}
        ${a.error ? html`<div role="alert" style=${{ fontSize: '13px', color: 'var(--red)' }}>${a.error}</div>` : null}
      </div>
    </div>
  </div>`;
}
