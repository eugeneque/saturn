// Капсула над приветствием «Обзора», как у Lovable: круглые значки внахлёст едут по кругу, рядом — подпись.
// Пока свежую версию не смотрели — капсула только про обновление. Потом она листается сама: почта (по слайду на ящик:
// непрочитанные, последние письма бегущей строкой, адрес ящика) → приложения и интеграции → снова почта.
import { useEffect, useLayoutEffect, useRef, useState } from '../vendor/preact-htm.js';
import { latest, SEEN_KEY } from './changelog.js';
import { MAIL_PROVIDERS, useMail } from './mail.js';
import * as S from './store.js';
import { ConnectorLogo, html, Icon } from './ui.js';
import { open } from './workspace.js';

const STEP = 1700;      // шаг карусели значков и бегущей строки писем
const SLIDE = 8500;     // сколько держится слайд интеграций

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Тикер: растёт на 1 каждые `ms`, пока не на паузе. */
function useTick(ms, paused) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (paused || reduced()) return;
    const t = setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms, paused]);
  return n;
}

// MARK: - Значки внахлёст

const APPS = ['claude', 'gmail', 'yandex', 'openai', 'googlecalendar', 'notion', 'obsidian', 'icloud', 'telegram', 'github', 'mailru', 'googledrive'];

/** Три видимых значка; на каждом шаге левый уезжает, справа въезжает следующий. Ключ — номер в последовательности. */
function Orbs({ items, render, tick }) {
  const n = items.length, k = n > 3 ? tick : 0;
  const shown = [];
  for (let i = -1; i <= 3; i++) {
    const seq = k + i;
    if (n <= 3 && (i < 0 || i >= n)) continue;
    shown.push(html`<span key=${seq} class=${'cap-orb' + (i < 0 ? ' out' : i > 2 ? ' next' : '')} style=${{ '--i': Math.max(-1, Math.min(i, 3)), zIndex: 10 - i }}>
      ${render(items[((seq % n) + n) % n])}</span>`);
  }
  return html`<span class="cap-orbs" style=${{ width: 28 + 16 * (Math.min(n, 3) - 1) + 'px' }}>${shown}</span>`;
}

// MARK: - Слайды

function UpdateSlide({ tick }) {
  const items = latest.highlights.slice(0, 6);
  return html`<span class="cap-row">
    <${Orbs} items=${items} tick=${tick} render=${(h) => html`<span class="cap-orb-in" style=${{ background: h.tint, color: '#fff' }}><${Icon} name=${h.icon} /></span>`} />
    <span class="cap-text ellipsis"><b>Что нового</b><span class="cap-sep">·</span>${latest.title}</span>
    <${Icon} name="arrow-right" class="cap-arrow" /></span>`;
}

function MailSlide({ acc, msgs, unread, tick }) {
  const m = msgs.length ? msgs[tick % msgs.length] : null;
  const logo = MAIL_PROVIDERS[acc.provider]?.logo;
  return html`<span class="cap-row">
    <span class="cap-orb solo"><span class="cap-orb-in">${logo ? html`<${ConnectorLogo} name=${logo} size=${15} />` : html`<${Icon} name="mail" />`}</span>
      ${unread ? html`<span class="cap-badge">${unread > 99 ? '99+' : unread}</span>` : null}</span>
    <span class="cap-text cap-ticker">${m ? html`<span key=${m.id} class=${'cap-msg ellipsis' + (m.seen ? '' : ' unread')}><b>${m.fromName || m.fromAddr}</b><span class="cap-sep">·</span>${m.subject || 'Без темы'}</span>`
      : html`<span class="cap-msg">Новых писем нет</span>`}</span>
    <span class="cap-box ellipsis">${acc.name || acc.email}</span>
    <${Icon} name="arrow-right" class="cap-arrow" /></span>`;
}

function AppsSlide({ tick }) {
  return html`<span class="cap-row">
    <${Orbs} items=${APPS} tick=${tick} render=${(l) => html`<span class="cap-orb-in"><${ConnectorLogo} name=${l} size=${15} /></span>`} />
    <span class="cap-text ellipsis"><b>Интеграции</b><span class="cap-sep">·</span>почта, календари и ИИ</span>
    <${Icon} name="arrow-right" class="cap-arrow" /></span>`;
}

// MARK: - Капсула

export function OverviewCapsule() {
  S.useData();
  const mail = useMail();
  const [hover, setHover] = useState(false);
  const tick = useTick(STEP, hover);
  const fresh = S.setting(SEEN_KEY) !== latest.version;

  // Слайды: обновление — пока не видели; иначе ящики (до трёх, с письмами во «Входящих») и интеграции.
  const slides = [];
  if (fresh) slides.push({ id: 'update', go: () => open({ type: 'whatsNew' }), view: (t) => html`<${UpdateSlide} tick=${t} />` });
  else {
    for (const acc of S.db.mailAccounts.slice(0, 3)) {
      const inbox = mail.messages.filter((x) => x.accountId === acc.id && !x.folderId);
      const unread = inbox.filter((x) => !x.seen).length;
      // Сначала непрочитанные, если их нет — просто последние три.
      const msgs = (unread ? inbox.filter((x) => !x.seen) : inbox).slice(0, 3);
      slides.push({ id: 'mail-' + acc.id, steps: Math.max(msgs.length, 2) + 1, go: () => open({ type: 'mail' }),
        view: (t) => html`<${MailSlide} acc=${acc} msgs=${msgs} unread=${unread} tick=${t} />` });
    }
    slides.push({ id: 'apps', steps: Math.round(SLIDE / STEP), go: () => open({ type: 'apps' }), view: (t) => html`<${AppsSlide} tick=${t} />` });
  }

  // Номер слайда — от общего тикера: у каждого слайда своё число шагов.
  const [pos, setPos] = useState({ i: 0, from: 0 });
  useEffect(() => {
    const s = slides[pos.i % slides.length];
    if (slides.length > 1 && tick - pos.from >= (s?.steps || 5)) setPos({ i: (pos.i + 1) % slides.length, from: tick, prev: s?.id });
  }, [tick, slides.length]);
  const cur = slides[pos.i % slides.length] || slides[0];
  const local = tick - pos.from;

  // Ширина капсулы плавно подстраивается под слайд.
  const inner = useRef(null);
  const [w, setW] = useState(null);
  const measure = () => { const el = inner.current; if (el?.offsetWidth) setW(el.offsetWidth + 2); }; // + рамка
  useLayoutEffect(measure);
  // Шрифты и раскладка могут догрузиться позже первого кадра (и без смены слайда).
  useEffect(() => {
    const el = inner.current; if (!el || typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, [cur.id, pos.i]);

  return html`<button class="cap" style=${{ width: w ? w + 'px' : undefined }} onClick=${cur.go}
      onMouseEnter=${() => setHover(true)} onMouseLeave=${() => setHover(false)} aria-live="polite">
    <span key=${cur.id + ':' + pos.i} ref=${inner} class=${'cap-slide' + (pos.prev ? ' enter' : '')}>${cur.view(local)}</span>
  </button>`;
}
