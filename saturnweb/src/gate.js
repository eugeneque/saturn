// Экран входа в закрытую бету: слева картина с деревом, справа на тёмном фоне за деревом — вход по письму (кнопка или код).
import { useEffect, useState } from '../vendor/preact-htm.js';
import { access, APPLY_URL, changeEmail, refresh, requestLogin, signOut, useAccount, verifyCode } from './account.js';
import { html, Icon, Mono, Serif, Spinner } from './ui.js';

export function Gate() {
  const a = useAccount();
  const state = access();
  const beta = a.me?.beta;
  const [email, setEmail] = useState(a.email || '');
  const [code, setCode] = useState('');
  const [recover, setRecover] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const who = a.me?.user?.email || a.email;

  let heading = ['Вход в', 'Saturn'];
  let subtitle = 'Saturn в закрытой бете. Войдите по почте, которую указали в заявке, — пришлём письмо для входа.';
  if (state === 'denied' && beta === 'waiting') { heading = ['Заявка', 'на проверке']; subtitle = `Мы ещё не открыли доступ для ${who}. Напишем на почту, как только это случится, — Saturn откроется сам.`; }
  else if (state === 'denied' && beta === 'rejected') { heading = ['Пока', 'без доступа']; subtitle = `Мест в бете пока мало. Мы напишем на ${who}, когда они появятся.`; }
  else if (state === 'denied') { heading = ['Нужна', 'заявка']; subtitle = `Для ${who} нет одобренной заявки. Оставьте её на сайте — мы рассмотрим и напишем.`; }
  else if (a.phase === 'sent') { heading = ['Проверьте', 'почту']; subtitle = `Письмо ушло на ${a.email}. Нажмите в нём «Войти» — здесь или на телефоне, — и Saturn откроется сам.`; }
  else if (recover) { heading = ['Восстановить', 'доступ']; subtitle = 'Пароля в Saturn нет — доступ всегда возвращается через почту. Укажите адрес из заявки, и мы пришлём свежее письмо со ссылкой и кодом для входа.'; }

  const digits = (s) => s.replace(/\D/g, '').slice(0, 6);
  const send = (e) => { e?.preventDefault(); if (email.includes('@') && !a.busy) requestLogin(email.trim().toLowerCase()); };
  const verify = (c = code) => { if (digits(c).length === 6 && !a.busy) verifyCode(digits(c)); };
  const left = Math.ceil(60 - (Date.now() - a.sentAt) / 1000);
  const busy = (label) => (a.busy ? html`<${Spinner} />` : label);
  const field = html`<input class="gate-field" type="email" placeholder="you@example.com" autocomplete="email" value=${email} onInput=${(e) => setEmail(e.target.value)} autofocus />`;

  let form;
  if (state === 'denied') {
    form = html`<div class="gate-form">
      ${beta !== 'waiting' && beta !== 'rejected' ? html`<a class="gate-btn" href=${APPLY_URL} target="_blank" style="text-decoration:none">Оставить заявку <${Icon} name="arrow-up-right" /></a>` : null}
      <button class=${'gate-btn' + (beta === 'waiting' || beta === 'rejected' ? '' : ' ghost')} onClick=${refresh} disabled=${a.busy}>${busy('Проверить снова')}</button>
      <div class="gate-links"><button class="gate-link" onClick=${signOut}>Войти с другой почтой</button></div>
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
        <button class="gate-link" onClick=${() => { setCode(''); setRecover(false); changeEmail(); }}>Другая почта</button>
      </div>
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
      <${Mono}>Saturn · закрытая бета · веб-версия<//>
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
