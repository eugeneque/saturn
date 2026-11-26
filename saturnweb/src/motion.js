import { animate, stagger } from '../vendor/motion.js';

export const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };
export const reducedMotion = () => typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
export const MOTION = {
  fast: 0.12,
  base: 0.2,
  slow: 0.32,
  ease: [0.22, 1, 0.36, 1],
  spring: { type: 'spring', stiffness: 480, damping: 34, mass: 0.7 },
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
    : { opacity: [0, 1], transform: ['translateY(-5px) scale(.985)', 'translateY(0) scale(1)'] };
  return motion(el, frames, { duration: kind === 'fade' ? MOTION.fast : MOTION.base, delay });
}

export async function exit(el, kind = 'pop') {
  if (!el) return;
  const frames = kind === 'fade' ? { opacity: 0 } : { opacity: 0, transform: 'translateY(-3px) scale(.985)' };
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
  const selector = '.btn, .icon-btn, .side-row, .tab, .seg button, .chip, .top-search, .crumb.link';
  let pressed = null;
  const release = () => {
    if (!pressed) return;
    const el = pressed;
    pressed = null;
    motion(el, { transform: 'scale(1)' }, MOTION.spring);
  };
  document.addEventListener('pointerdown', (event) => {
    if (reducedMotion() || event.button !== 0) return;
    const el = event.target.closest?.(selector);
    if (!el || el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') return;
    pressed = el;
    motion(el, { transform: 'scale(.975)' }, { duration: 0.08, ease: 'easeOut' });
  }, true);
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  document.addEventListener('dragstart', release, true);
}
