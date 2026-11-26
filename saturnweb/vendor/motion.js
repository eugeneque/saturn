const motion = globalThis.Motion || {};
const noop = () => ({ finished: Promise.resolve(), stop() {} });

export const animate = motion.animate || noop;
export const stagger = motion.stagger || (() => 0);
export const inView = motion.inView || (() => () => {});
export const scroll = motion.scroll || (() => () => {});
export const press = motion.press || (() => () => {});
export const hover = motion.hover || (() => () => {});
