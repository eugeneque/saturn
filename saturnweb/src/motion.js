import { animate, stagger } from '../vendor/motion.js';

export const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };
export const reducedMotion = () => typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Те же значения, что --dur-1/2/3, --ease-out и --spring в editor/tokens.css. */
export const MOTION = {
  fast: 0.12,
  base: 0.2,
  slow: 0.32,
  ease: [0.22, 1, 0.36, 1],
  spring: { type: 'spring', stiffness: 480, damping: 34, mass: 0.7 },
  /** Появление плавающих слоёв — пружина с лёгким «дыханием», как у меню и поповеров macOS. */
  pop: { type: 'spring', stiffness: 520, damping: 32, mass: 0.6 },
};

const running = new WeakMap();
const finalFrame = (frames) => {
  const list = Array.isArray(frames) ? frames : [frames];
  const out = {};
  for (const frame of list) for (const [key, value] of Object.entries(frame)) {
    out[key] = Array.isArray(value) ? value[value.length - 1] : value;
  }
  return out;
};

export function motion(target, frames, options = {}) {
  const elements = typeof target === 'string' ? [...document.querySelectorAll(target)] : target instanceof Element ? [target] : [...(target || [])];
  if (!elements.length) return { finished: Promise.resolve(), stop() {} };
  if (reducedMotion()) {
    for (const el of elements) Object.assign(el.style, finalFrame(frames));
    return { finished: Promise.resolve(), stop() {} };
  }
  running.get(elements[0])?.stop();
  const controls = animate(elements.length === 1 ? elements[0] : elements, frames, { duration: MOTION.base, ease: MOTION.ease, ...options });
  running.set(elements[0], controls);
  controls.finished.finally(() => { if (running.get(elements[0]) === controls) running.delete(elements[0]); }).catch(() => {});
  return controls;
}

export function enter(el, kind = 'pop', delay = 0) {
  const frames = kind === 'fade' ? { opacity: [0, 1] }
    : kind === 'rise' ? { opacity: [0, 1], transform: ['translateY(10px)', 'translateY(0)'] }
    : kind === 'scale' ? { opacity: [0, 1], transform: ['scale(.96)', 'scale(1)'] }
    : kind === 'sheet' ? { opacity: [0, 1], transform: ['translateX(28px)', 'translateX(0)'] }
    : { opacity: [0, 1], transform: ['translateY(-4px) scale(.96)', 'translateY(0) scale(1)'] };
  if (kind === 'fade') return motion(el, frames, { duration: MOTION.fast, delay });
  // Прозрачность — коротким затуханием, форма — пружиной: слой «выдыхается» из точки вызова и не мигает.
  return motion(el, frames, { duration: MOTION.base, delay, opacity: { duration: MOTION.fast, ease: MOTION.ease }, transform: { ...MOTION.pop } });
}

export async function exit(el, kind = 'pop') {
  if (!el) return;
  const frames = kind === 'fade' ? { opacity: 0 } : kind === 'sheet' ? { opacity: 0, transform: 'translateX(24px)' }
    : kind === 'rise' ? { opacity: 0, transform: 'translateY(12px)' } : { opacity: 0, transform: 'translateY(-3px) scale(.985)' };
  const controls = motion(el, frames, { duration: reducedMotion() ? 0 : MOTION.fast, ease: 'easeIn' });
  await controls.finished.catch(() => {});
}

export function reveal(elements, options = {}) {
  const list = [...(elements || [])].filter(Boolean);
  if (!list.length) return;
  for (const el of list) el.style.opacity = '0';
  return motion(list, { opacity: [0, 1], transform: ['translateY(8px)', 'translateY(0)'] }, {
    duration: MOTION.slow,
    delay: reducedMotion() ? 0 : stagger(options.step || 0.035, { start: options.delay || 0 }),
  });
}

export function installTactileMotion() {
  if (installTactileMotion.done) return;
  installTactileMotion.done = true;
  // Нажимаются кнопки. Строки списков, пункты меню, вкладки и поля — нет: широкая строка, которая «проседает», выглядит как рывок.
  const selector = 'button, [role="button"], .btn';
  const skip = 'input, textarea, select, [contenteditable], .no-press, .resizer, [draggable="true"], .side-row, .tree-row, .mi, [role="menuitem"], [role="tab"], .tab, .setp-item, .crumb, .seg button, .seg-btn';
  // Пружины Motion: вниз — плотная и быстрая, вверх — мягкая, с едва заметным отскоком. Обе прерываемы с текущей точки.
  const DOWN = { type: 'spring', stiffness: 900, damping: 46, mass: 0.6 };
  const UP = { type: 'spring', stiffness: 520, damping: 26, mass: 0.7 };
  const active = new WeakMap();
  let pressed = null;
  const play = (el, scale, spring, done) => {
    active.get(el)?.stop();
    const controls = animate(el, { scale }, spring);
    active.set(el, controls);
    controls.finished.then(() => { if (active.get(el) === controls) { active.delete(el); done?.(); } }).catch(() => {});
  };
  const release = () => {
    if (!pressed) return;
    const el = pressed;
    pressed = null;
    // По окончании убираем свой масштаб, чтобы не мешать собственным трансформациям элемента (подъём карточки и т.п.).
    play(el, 1, UP, () => requestAnimationFrame(() => {
      if (pressed !== el && /^(none|scale\(1\))?$/.test(el.style.transform)) el.style.removeProperty('transform');
    }));
  };
  document.addEventListener('pointerdown', (event) => {
    if (reducedMotion() || event.button !== 0) return;
    const el = event.target.closest?.(selector);
    if (!el || el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true' || event.target.closest(skip) || el.matches(skip)) return;
    // Глубина нажатия — около 2px по ширине: маленькая кнопка заметно сжимается, широкая — едва.
    const width = el.getBoundingClientRect().width || 1;
    const scale = Math.max(0.95, Math.min(0.985, 1 - 4 / width));
    pressed = el;
    play(el, scale, DOWN);
  }, true);
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  document.addEventListener('dragstart', release, true);
}
