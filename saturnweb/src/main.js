// Точка входа: вход в бету → онбординг → оболочка приложения. Аналог RootView в UI/Gate.swift.
import { useEffect, useState } from '../vendor/preact-htm.js';
import { onUnauthorized, token, upload } from './api.js';
import { access, account, refresh, signOut, useAccount } from './account.js';
import { Gate } from './gate.js';
import { Onboarding } from './onboarding.js';
import { Shell } from './shell.js';
import { db, flushPages, pullChanges, reload, remotePage, requestReload, seed, setting } from './store.js';
import { connectLive } from './live.js';
import { html, Moment, render, SaturnMascot, toast } from './ui.js';
import { loadTabs } from './workspace.js';
import { installTactileMotion } from './motion.js';
import { applyJoined, JoinPage, joinToken } from './invite.js';

// Редактор во фрейме грузит файлы через приложение — у него тот же токен.
window.saturnApp = { upload, token: () => token.get() };

onUnauthorized(() => { signOut(); });
installTactileMotion();

function applyTheme() {
  const t = db.settings['appearance.theme'];
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  document.documentElement.style.removeProperty('--accent');
}

function App() {
  const a = useAccount();
  const [loginPage, setLoginPage] = useState(location.hash === '#/login');
  // Ссылка-приглашение (#/join/<token>) открывается поверх всего: и без входа, и до загрузки данных.
  const [join, setJoin] = useState(joinToken);
  const continueToApp = () => { location.hash = '/'; setLoginPage(false); };
  useEffect(() => {
    const update = () => { setLoginPage(location.hash === '#/login'); setJoin(joinToken()); };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const state = access();
  const [phase, setPhase] = useState('loading'); // loading | onboarding | ready | error
  const [error, setError] = useState('');

  useEffect(() => { if (token.get()) refresh(); }, []);

  useEffect(() => {
    if (state !== 'granted' || loginPage || join) { setPhase('loading'); return; }
    let alive = true;
    (async () => {
      try {
        await reload();
        applyJoined();
        loadTabs(a.me.user.id);
        applyTheme();
        if (!a.me.user.onboarded) { if (alive) setPhase('onboarding'); return; }
        // Аккаунт заполнен (например, в macOS), а в вебе данных ещё нет — создаём стартовые.
        if (!setting('web.seeded') && !db.spaces.length) await seed([]);
        if (alive) setPhase('ready');
      } catch (e) {
        if (alive) { setError(e.message); setPhase('error'); }
      }
    })();
    return () => { alive = false; };
  }, [state, a.me?.user?.id, loginPage, join]);

  // Раз в день — свежий статус беты и подписки, как в macOS.
  useEffect(() => { const t = setInterval(refresh, 6 * 3600_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    // Ушли со вкладки — сохраняем; вернулись — забираем то, что изменили на других устройствах.
    const save = () => { if (document.visibilityState === 'hidden') flushPages(); else if (phase === 'ready') pullChanges(); };
    document.addEventListener('visibilitychange', save);
    return () => document.removeEventListener('visibilitychange', save);
  }, [phase]);
  // Изменения других людей и устройств приходят живыми уведомлениями (src/live.js). Пока поток открыт, база
  // перечитывается только по делу; опрос остаётся запасным — раз в 15 с без потока и раз в 5 мин с ним.
  useEffect(() => {
    if (phase !== 'ready') return;
    let live = false, last = Date.now();
    const pull = () => { last = Date.now(); pullChanges(); };
    const stop = connectLive({
      page: remotePage,
      workspace: () => { last = Date.now(); requestReload(); },
      // Поток (пере)открылся — забираем то, что могли пропустить, пока его не было.
      state: (on) => { if (on && !live) pull(); live = on; },
    });
    const t = setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - last >= (live ? 300_000 : 15_000)) pull();
    }, 5_000);
    return () => { stop(); clearInterval(t); };
  }, [phase]);

  if (join) return html`<${JoinPage} token=${join} onDone=${() => setJoin(null)} />`;
  if (state !== 'granted' || loginPage) return html`<${Gate} onContinue=${continueToApp} />`;
  if (phase === 'onboarding') return html`<${Onboarding} onDone=${() => { applyTheme(); setPhase('ready'); }} />`;
  if (phase === 'error') return html`<${Moment} style="height:100%"><div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center">
    <${SaturnMascot} size=${64} /><div class="serif" style="font-size:30px">Нет связи с <em>Artifact</em></div>
    <div style="color:rgba(255,255,255,.6)">${error}</div><button class="gate-btn" style="width:200px" onClick=${() => location.reload()}>Повторить</button></div><//>`;
  if (phase === 'loading') return html`<${Moment} style="height:100%"><div style="height:100%;display:flex;align-items:center;justify-content:center"><${SaturnMascot} size=${64} /></div><//>`;
  return html`<${Shell} onTheme=${applyTheme} />`;
}

render(html`<${App} />`, document.getElementById('app'));
window.addEventListener('unhandledrejection', (e) => { if (e.reason?.message) toast(e.reason.message, true); });
