import { html } from './ui.js';

const TILE_COLORS = ['#8F80FF', '#E06BA8', '#2FA87A', '#D9921B', '#4D8DFF', '#E5764A', '#1F9AA8'];
/** Цвет проекта — стабильный по id: одна и та же буква на одном и том же цвете в вебе и macOS. */
export function tileColor(id) {
  let h = 0;
  for (const c of String(id || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length];
}
export const ProjectTile = ({ p, size = 22 }) => html`<span class="proj-tile" style=${{ '--tc': tileColor(p.id), width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.5) + 'px' }}>${/^data:image\/svg\+xml;base64,/.test(p.iconImage || '') ? html`<img src=${p.iconImage} alt="" />` : p.icon || (p.name || '?').trim()[0]?.toUpperCase() || '?'}</span>`;
