// Живая активность записи встречи — карточка над пользователем в сайдбаре, как Live Activity на iPhone.
// Запись: волна по настоящей громкости обеих дорожек, REC и таймер, кнопки «микрофон», «стоп», «пауза».
// Расшифровка: этап и прогресс. Готово: длительность и «Открыть». Тёмная в обеих темах — как «остров» поверх интерфейса.
import { useEffect, useRef, useState } from '../vendor/preact-htm.js';
import { cancelRecording, dismissDone, elapsed, level, stopRecording, toggleMute, togglePause, useRecorder } from './meetings.js';
import * as S from './store.js';
import { html, Icon } from './ui.js';
import { open } from './workspace.js';

const pad = (n) => String(n).padStart(2, '0');
const clock = (ms) => { const s = Math.floor(ms / 1000); return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; };
const DONE_FOR = 90_000;

/** Волна: столбики громкости едут влево до красной «головки», справа от неё — пунктир будущего. */
function Wave({ paused }) {
  const ref = useRef(null);
  // История столбиков живёт дольше эффекта: на паузе волна остаётся на месте, приглушённая.
  const history = useRef([]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const bars = history.current;
    let raf = 0, last = 0, acc = 0, n = 0;
    const draw = (t) => {
      raf = requestAnimationFrame(draw);
      const dpr = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      // Новый столбик раз в 70 мс (при reduce motion — реже): среднее громкости за это время.
      const v = level();
      acc += v; n++;
      const step = reduce ? 240 : 70;
      if (t - last < step) return;
      last = t;
      if (!paused) {
        // Чуть живости в тишине, чтобы было видно, что запись идёт.
        const avg = acc / n;
        bars.push(Math.max(0.05 + Math.random() * 0.05, Math.min(1, avg * 1.6)));
      }
      acc = 0; n = 0;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const gap = 3.5, head = Math.round(w * 0.72), max = Math.floor(head / gap);
      while (bars.length > max) bars.shift();
      const mid = h / 2;
      for (let i = 0; i < bars.length; i++) {
        const x = head - (bars.length - i) * gap;
        const bh = Math.max(2, bars[i] * (h - 4));
        ctx.globalAlpha = (paused ? 0.35 : 0.25 + 0.75 * (i / bars.length));
        ctx.fillStyle = '#fff';
        ctx.fillRect(x, mid - bh / 2, 1.6, bh);
      }
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = '#fff';
      for (let x = head + 5; x < w; x += 4) ctx.fillRect(x, mid - 0.5, 1.4, 1);
      ctx.globalAlpha = 1;
      ctx.fillStyle = paused ? 'rgba(255,255,255,.5)' : '#ff453a';
      ctx.fillRect(head, 2, 1.6, h - 4);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [paused]);
  return html`<canvas ref=${ref} class="la-wave" aria-hidden="true"></canvas>`;
}

export function LiveActivity() {
  const r = useRecorder();
  const [, tick] = useState(0);
  // Таймер и «Готово» обновляются раз в секунду.
  useEffect(() => {
    if (r.phase === 'idle' && !r.done) return;
    const t = setInterval(() => {
      if (r.phase === 'idle' && r.done && Date.now() - r.done.at > DONE_FOR) dismissDone();
      tick((x) => x + 1);
    }, 1000);
    return () => clearInterval(t);
  }, [r.phase, !!r.done]);

  if (r.phase === 'recording') {
    const paused = !!r.pausedAt;
    return html`<section class=${'la la-rec' + (paused ? ' paused' : '')} aria-label="Идёт запись встречи">
      <${Wave} paused=${paused} />
      <div class="la-row">
        <div class="la-info">
          <div class="la-tag">${paused ? html`<span class="la-dot off"></span>Пауза` : html`<span class="la-dot"></span>REC`}${r.muted ? html` · <span class="la-muted">без микрофона</span>` : null}</div>
          <div class="la-time" role="timer">${clock(elapsed())}</div>
        </div>
        <button class=${'la-btn' + (r.muted ? ' on' : '')} title=${r.muted ? 'Включить микрофон' : 'Выключить микрофон'} aria-label=${r.muted ? 'Включить микрофон' : 'Выключить микрофон'} aria-pressed=${r.muted} onClick=${toggleMute}>
          <${Icon} name=${r.muted ? 'mic-off' : 'mic'} /></button>
        <button class="la-btn" title="Отменить запись — записанное не сохранится" aria-label="Отменить запись" onClick=${() => cancelRecording()}><${Icon} name="x" /></button>
        <button class="la-btn" title="Остановить и расшифровать" aria-label="Остановить запись" onClick=${stopRecording}><span class="la-stop"></span></button>
        <button class="la-btn la-main" title=${paused ? 'Продолжить' : 'Пауза'} aria-label=${paused ? 'Продолжить запись' : 'Поставить на паузу'} onClick=${togglePause}>
          <${Icon} name=${paused ? 'play' : 'pause'} /></button>
      </div>
    </section>`;
  }

  if (r.phase === 'processing') {
    const pct = r.progress == null ? null : Math.round(r.progress * 100);
    return html`<section class="la la-work" aria-live="polite" aria-label="Расшифровка встречи">
      <div class="la-tag"><${Icon} name="audio-lines" />Расшифровка</div>
      <div class="la-note">${r.note || 'Обрабатываю…'}</div>
      <div class=${'la-bar' + (pct == null ? ' busy' : '')}><i style=${pct == null ? null : { width: pct + '%' }}></i></div>
    </section>`;
  }

  if (r.done && S.page(r.done.pageId)) {
    return html`<section class="la la-done" aria-label="Запись готова">
      <div class="la-tag"><span class="la-dot ok"></span>Готово · ${r.done.minutes} мин</div>
      <div class="la-title ellipsis">${S.title(S.page(r.done.pageId))}</div>
      <div class="la-row la-actions">
        <button class="la-btn la-open" onClick=${() => { open({ type: 'page', id: r.done.pageId }); dismissDone(); }}><${Icon} name="arrow-up-right" />Открыть запись</button>
        <button class="la-btn" title="Скрыть" aria-label="Скрыть" onClick=${dismissDone}><${Icon} name="x" /></button>
      </div>
    </section>`;
  }
  return null;
}
