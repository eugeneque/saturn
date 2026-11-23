// Экран входа в закрытую бету: слева картина с деревом, справа на тёмном фоне за деревом — вход по письму (кнопка или код).
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { access, APPLY_URL, refresh, requestLogin, signOut, useAccount, verifyCode } from './account.js';
import { html, Icon, Mono, Serif, Spinner } from './ui.js';

export function Gate({ onContinue }) {
  const a = useAccount();
  const state = access();
  const beta = a.me?.beta;
  const previousState = useRef(state);
  useEffect(() => {
    if (state === 'granted' && previousState.current !== 'granted') onContinue();
    previousState.current = state;
  }, [state]);
  const [email, setEmail] = useState(a.email || '');
  const [code, setCode] = useState('');
  const [recover, setRecover] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const switchAccount = () => { setEmail(''); setCode(''); setRecover(false); signOut(); };
  const savedApplication = state === 'signedOut' && a.applicationEmail && a.phase !== 'sent' && !recover;
  const who = a.me?.user?.email || a.email;

  useEffect(() => {
    if (state !== 'denied') return;
    const check = () => { if (document.visibilityState === 'visible') refresh(); };
    const timer = setInterval(check, 5000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [state]);

  let heading = ['Вход в', 'Artifact'];
  let subtitle = 'Artifact в закрытой бете. Войдите по почте, которую указали в заявке, — пришлём письмо для входа.';
  if (state === 'granted') { heading = ['С возвращением', 'в Artifact']; subtitle = `Вы вошли как ${who}. Продолжите работу или войдите с другой почтой.`; }
  else if (state === 'denied' && beta === 'waiting') { heading = ['Заявка', 'на проверке']; subtitle = `Администрация ещё не одобрила доступ к веб-версии для ${who}. Оставьте эту страницу открытой — после одобрения Artifact откроется автоматически. Мы также сообщим вам по почте.`; }
  else if (state === 'denied' && beta === 'rejected') { heading = ['Пока', 'без доступа']; subtitle = `Мест в бете пока мало. Мы напишем на ${who}, когда они появятся.`; }
  else if (state === 'denied') { heading = ['Нужна', 'заявка']; subtitle = `Для ${who} нет одобренной заявки. Оставьте её на сайте — мы рассмотрим и напишем.`; }
  else if (a.phase === 'sent') { heading = ['Проверьте', 'почту']; subtitle = `Письмо ушло на ${a.email}. Нажмите в нём «Войти» — здесь или на телефоне, — и Artifact откроется сам.`; }
  else if (recover) { heading = ['Восстановить', 'доступ']; subtitle = 'Пароля в Artifact нет — доступ всегда возвращается через почту. Укажите адрес из заявки, и мы пришлём свежее письмо со ссылкой и кодом для входа.'; }

  const digits = (s) => s.replace(/\D/g, '').slice(0, 6);
  const send = (e) => { e?.preventDefault(); if (email.includes('@') && !a.busy) requestLogin(email.trim().toLowerCase()); };
  const verify = (c = code) => { if (digits(c).length === 6 && !a.busy) verifyCode(digits(c)); };
  const left = Math.ceil(60 - (Date.now() - a.sentAt) / 1000);
  const busy = (label) => (a.busy ? html`<${Spinner} />` : label);
  const field = html`<input class="gate-field" type="email" placeholder="you@example.com" autocomplete="email" value=${email} onInput=${(e) => setEmail(e.target.value)} autofocus />`;

  if (savedApplication) { heading = ['Заявка', 'отправлена']; subtitle = `Вы оставили заявку с почтой ${a.applicationEmail}. Подтвердите почту для проверки доступа и автоматического входа после одобрения.`; }

  let form;
  if (state === 'granted') {
    form = html`<div class="gate-form">
      <button class="gate-btn" onClick=${onContinue}>Открыть Artifact</button>
      <div class="gate-links"><button class="gate-link" onClick=${switchAccount}>Выйти и войти с другой почтой</button></div>
    </div>`;
  } else if (state === 'denied') {
    form = html`<div class="gate-form">
      ${beta === 'waiting' ? html`<div class="row" role="status" style="gap:12px;color:rgba(255,255,255,.75)"><${Spinner} /> Ожидаем одобрения доступа</div>` : null}
      ${beta !== 'waiting' && beta !== 'rejected' ? html`<a class="gate-btn" href=${APPLY_URL} target="_blank" style="text-decoration:none">Оставить заявку <${Icon} name="arrow-up-right" /></a>` : null}
      <button class=${'gate-btn' + (beta === 'waiting' || beta === 'rejected' ? '' : ' ghost')} onClick=${refresh} disabled=${a.busy}>${busy('Проверить снова')}</button>
      <div class="gate-links"><button class="gate-link" onClick=${switchAccount}>Войти с другой почтой</button></div>
    </div>`;
  } else if (a.phase === 'sent') {
    form = html`<div class="gate-form">
      <div class="row" style="height:40px;color:rgba(255,255,255,.75)"><${Spinner} /> Ждём, когда вы нажмёте «Войти» в письме</div>
      <${Mono} style=${{ color: 'rgba(255,255,255,.35)', marginTop: '6px' }}>или введите код из письма<//>
      <input class="gate-field" placeholder="6 цифр" inputmode="numeric" autocomplete="one-time-code" value=${code}
        onInput=${(e) => { const v = digits(e.target.value); setCode(v); if (v.length === 6) verify(v); }} onKeyDown=${(e) => e.key === 'Enter' && verify()} />
      <button class="gate-btn" onClick=${() => verify()} disabled=${a.busy || digits(code).length !== 6}>${busy('Войти по коду')}</button>
      <div class="gate-links">
        <button class="gate-link" disabled=${left > 0 || a.busy} onClick=${() => { setCode(''); requestLogin(a.email); }}>${left > 0 ? `Ещё раз через ${left} с` : 'Отправить ещё раз'}</button>
        <button class="gate-link" onClick=${switchAccount}>Другая почта</button>
      </div>
    </div>`;
  } else if (savedApplication) {
    form = html`<div class="gate-form">
      <div class="row" role="status" style="gap:12px;color:rgba(255,255,255,.75)"><${Spinner} /> Заявка отправлена · ${a.applicationEmail}</div>
      <button class="gate-btn" disabled=${a.busy} onClick=${() => requestLogin(a.applicationEmail)}>${busy('Подтвердить почту')}</button>
      <div class="gate-links"><button class="gate-link" onClick=${switchAccount}>Войти с другой почтой</button></div>
    </div>`;
  } else if (recover) {
    form = html`<form class="gate-form" onSubmit=${send}>
      ${field}
      <button class="gate-btn" disabled=${a.busy || !email.includes('@')}>${busy('Прислать письмо для входа')}</button>
      <ul class="gate-tips">
        <li>Письма нет пару минут — загляните в «Спам» и «Промоакции».</li>
        <li>Сменили почту — <a href=${APPLY_URL} target="_blank">оставьте заявку</a> с новым адресом.</li>
      </ul>
      <div class="gate-links"><button type="button" class="gate-link" onClick=${() => setRecover(false)}>← Назад ко входу</button></div>
    </form>`;
  } else {
    form = html`<form class="gate-form" onSubmit=${send}>
      ${field}
      <button class="gate-btn" disabled=${a.busy || !email.includes('@')}>${busy('Войти')}</button>
      <div class="gate-links">
        <button type="button" class="gate-link" onClick=${() => setRecover(true)}>Восстановить доступ</button>
        <a class="gate-link" href=${APPLY_URL} target="_blank">Оставить заявку ↗</a>
      </div>
    </form>`;
  }

  const calm = a.errorCode === 'beta_waiting';
  return html`<div class="gate">
    <div class="gate-art"><img src="assets/gate.jpg" alt="" /></div>
    <div class="gate-tagline">
      <${Serif} lead="Ask questions." italic="Get answers." size=${40} />
      <${Mono}>Artifact · закрытая бета · веб-версия<//>
    </div>
    <div class="gate-panel">
      <div class="gate-mid">
        <div>
          <h1><${Serif} lead=${heading[0]} italic=${heading[1]} size=${46} style=${{ fontSize: 'clamp(34px, 4.2vw, 50px)' }} /></h1>
          <p class="sub">${subtitle}</p>
        </div>
        ${form}
        ${a.error ? html`<div>
          <div style=${{ fontSize: '13px', color: calm ? 'rgba(255,255,255,.75)' : '#FF9A8F' }}>${a.error}</div>
          ${a.errorCode === 'beta_none' ? html`<a class="gate-link" href=${APPLY_URL} target="_blank" style="display:inline-block;margin-top:10px">Оставить заявку на сайте ↗</a>` : null}
        </div>` : null}
      </div>
    </div>
  </div>`;
}
