// Draws the NOVA75 layout. Key centres come from the official driver's layout (via nova75),
// on a grid 16 key-units wide and 6.25 rows tall.

import { KEYS } from './layout.js';

const BOARD_W = 16;
const ROW_TOP = [0, 1.25, 2.25, 3.25, 4.25, 5.25];
const BOARD_H = 6.25;

const luminance = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const css = ([r, g, b]) => `rgb(${r} ${g} ${b})`;

/**
 * @param {HTMLElement} el container
 * @param {(key) => ({color?: number[], title?: string, marked?: boolean})} paint per-key appearance
 */
export function renderKeyboard(el, paint) {
  const board = document.createElement('div');
  board.className = 'kb';
  board.style.aspectRatio = `${BOARD_W} / ${BOARD_H}`;
  for (const k of KEYS) {
    const look = paint(k) ?? {};
    const key = document.createElement('div');
    key.className = 'kb-key';
    const left = k.x * 15 + 0.5 - k.w / 2;
    key.style.left = `${(left / BOARD_W) * 100}%`;
    key.style.top = `${(ROW_TOP[k.row] / BOARD_H) * 100}%`;
    key.style.width = `${(k.w / BOARD_W) * 100}%`;
    key.style.height = `${(1 / BOARD_H) * 100}%`;
    const cap = document.createElement('span');
    cap.textContent = k.label === '}}' ? '}]' : k.label.replace(/_[LR]$/, ''); // the vendor file has a typo
    key.append(cap);
    if (look.color) {
      key.style.setProperty('--key-bg', css(look.color));
      key.dataset.lit = luminance(look.color) > 0.55 ? 'light' : 'dark';
    } else {
      key.dataset.lit = 'off';
    }
    if (look.marked) key.dataset.marked = '';
    key.title = look.title ?? k.label;
    board.append(key);
  }
  el.replaceChildren(board);
}
