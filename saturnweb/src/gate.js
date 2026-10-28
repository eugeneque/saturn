// Экран входа в закрытую бету — как UI/Gate.swift: космос, Saturn, письмо с кнопкой или код.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { access, account, APPLY_URL, changeEmail, refresh, requestLogin, signOut, useAccount, verifyCode } from './account.js';
import { html, Icon, Mono, Moment, SaturnMascot, Serif, Spinner } from './ui.js';

export function Gate() {
  const a = useAccount();
  const state = access();
  const beta = a.me?.beta;
  const [email, setEmail] = useState(a.email || '');
  const [code, setCode] = useState('');
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const who = a.me?.user?.email || a.email;

  let heading = ['Вход в', 'Saturn'];
  let subtitle = 'Saturn в закрытой бете. Войдите по почте, которую указали в заявке, — пришлём письмо для входа.';
  if (state === 'denied' && beta === 'waiting') { heading = ['Заявка', 'на проверке']; subtitle = `Мы ещё не открыли доступ для ${who}. Напишем на почту, как только это случится, — Saturn откроется сам.`; }
  else if (state === 'denied' && beta === 'rejected') { heading = ['Пока', 'без доступа']; subtitle = `Мест в бете пока мало. Мы напишем на ${who}, когда они появятся.`; }
  else if (state === 'denied') { heading = ['Нужна', 'заявка']; subtitle = `Для ${who} нет одобренной заявки. Оставьте её на сайте — мы рассмотрим и напишем.`; }
  else if (a.phase === 'sent') { heading = ['Проверьте', 'почту']; subtitle = `Письмо ушло на ${a.email}. Нажмите в нём «Войти» — здесь или на телефоне, — и Saturn откроется сам.`; }

  const digits = (s) => s.replace(/\D/g, '').slice(0, 6);
  const send = (e) => { e?.preventDefault(); if (email.includes('@') && !a.busy) requestLogin(email.trim().toLowerCase()); };
  const verify = (c = code) => { if (digits(c).length === 6 && !a.busy) verifyCode(digits(c)); };
  const left = Math.ceil(60 - (Date.now() - a.sentAt) / 1000);
  const busy = (label) => (a.busy ? html`<${Spinner} />` : label);

  let form;
  if (state === 'denied') {
    form = html`<div class="gate-form">
      ${beta !== 'waiting' && beta !== 'rejected' ? html`<a class="gate-btn" href=${APPLY_URL} target="_blank" style="text-decoration:none">Оставить заявку <${Icon} name="arrow-up-right" /></a>` : null}
      <button class=${'gate-btn' + (beta === 'waiting' || beta === 'rejected' ? '' : ' ghost')} onClick=${refresh} disabled=${a.busy}>${busy('Проверить снова')}</button>
      <button class="gate-link" onClick=${signOut}>Войти с другой почтой</button>
    </div>`;
  } else if (a.phase === 'sent') {
    form = html`<div class="gate-form">
      <div class="row" style="justify-content:center;height:40px;color:rgba(255,255,255,.75)"><${Spinner} /> Ждём, когда вы нажмёте «Войти» в письме</div>
      <${Mono} style=${{ color: 'rgba(255,255,255,.35)', textAlign: 'center', marginTop: '6px' }}>или введите код из письма<//>
      <input class="gate-field" placeholder="6 цифр" inputmode="numeric" autocomplete="one-time-code" value=${code}
        onInput=${(e) => { const v = digits(e.target.value); setCode(v); if (v.length === 6) verify(v); }} onKeyDown=${(e) => e.key === 'Enter' && verify()} />
      <button class="gate-btn ghost" onClick=${() => verify()} disabled=${a.busy || digits(code).length !== 6}>${busy('Войти по коду')}</button>
      <div class="row" style="justify-content:space-between">
        <button class="gate-link" disabled=${left > 0 || a.busy} onClick=${() => { setCode(''); requestLogin(a.email); }}>${left > 0 ? `Ещё раз через ${left} с` : 'Отправить ещё раз'}</button>
        <button class="gate-link" onClick=${() => { setCode(''); changeEmail(); }}>Другая почта</button>
      </div>
    </div>`;
  } else {
    form = html`<form class="gate-form" onSubmit=${send}>
      <input class="gate-field" type="email" placeholder="you@example.com" autocomplete="email" value=${email} onInput=${(e) => setEmail(e.target.value)} autofocus />
      <button class="gate-btn" disabled=${a.busy || !email.includes('@')}>${busy('Продолжить')}</button>
    </form>`;
  }

  const calm = a.errorCode === 'beta_waiting';
  return html`<${Moment} class="gate" style="height:100%">
    <div class="gate-bar"><${Mono}>Saturn · закрытая бета<//><${Mono}>веб-версия<//></div>
    <div class="gate-mid">
      <${SaturnMascot} size=${78} />
      <div>
        <h1><${Serif} lead=${heading[0]} italic=${heading[1]} size=${46} /></h1>
        <p class="sub">${subtitle}</p>
      </div>
      ${form}
      ${a.error ? html`<div style="max-width:420px">
        <div style=${{ fontSize: '13px', color: calm ? 'rgba(255,255,255,.75)' : '#FF9A8F' }}>${a.error}</div>
        ${a.errorCode === 'beta_none' ? html`<a class="gate-link" href=${APPLY_URL} target="_blank" style="display:inline-block;margin-top:10px">Оставить заявку на сайте ↗</a>` : null}
      </div>` : null}
    </div>
    <div class="gate-bar"><${Mono} style=${{ color: 'rgba(255,255,255,.35)' }}>Ask questions.<//><${Mono} style=${{ color: 'rgba(255,255,255,.35)' }}>Get answers.<//></div>
  <//>`;
}
