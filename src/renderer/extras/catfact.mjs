// The cat-fact speech bubble, drawn: an overlay extra (see extras/index.mjs). It reads frame.fact = { text, left, bottom, tailX, owner, leaving }
// and shows one opaque DOM bubble above the cats (z-index 4). It never takes a click (pointer-events none, aria-hidden, no hit path) and the
// text is always set with textContent, never as markup.
import { bubbleMetrics } from '../logic/catfacts.mjs';

export const COLOURS = Object.freeze({ bg: '#fffdf4', ink: '#25202b' });
const PIXEL_FONT = 'ui-monospace, Consolas, "Courier New", monospace';
const SMOOTH_FONT = '"Segoe UI", system-ui, sans-serif';

// Sets the text and the look and size styles of the bubble root `el` (children: the text div, then the tail).
export function renderBubble(el, { text, look, size }) {
  const m = bubbleMetrics(size), pixel = look === 'pixel', st = el.style;
  const [body, tail] = el.children;
  body.textContent = text;
  body.style.maxHeight = 4 * m.line + 'px';   // a fallback font that wraps to a fifth line is clipped, not allowed to grow past the room reserved
  body.style.overflow = 'hidden';               // on the text div, not the root: the tail sits outside the root's box
  st.width = m.width + 'px';
  st.padding = m.pad + 'px';
  st.fontSize = m.font + 'px';
  st.lineHeight = m.line + 'px';
  st.fontWeight = pixel ? '700' : '600';
  st.fontFamily = pixel ? PIXEL_FONT : SMOOTH_FONT;
  st.letterSpacing = pixel ? '-0.02em' : '0';   // a 0.6 em monospace (Courier New) puts 26 characters at 187.2 px, a hair over the 187 px line: a touch tighter keeps the 26-character line
  st.whiteSpace = 'normal';
  st.overflowWrap = 'anywhere';
  st.border = `${m.border}px solid ${COLOURS.ink}`;
  st.backgroundColor = COLOURS.bg;
  st.color = COLOURS.ink;
  st.borderRadius = pixel ? '0px' : '12px';
  st.boxShadow = pixel ? '3px 3px 0 rgba(0,0,0,.35)' : '0 3px 10px rgba(0,0,0,.28)';
  tail.style.backgroundColor = COLOURS.bg;
  tail.style.border = `${m.border}px solid ${COLOURS.ink}`;
  tail.style.borderTop = 'none'; tail.style.borderLeft = 'none';   // only the two outer edges of the rotated square show
  tail.style.borderRadius = '0px';
}

export function create({ stage, setStyle }) {
  const root = document.createElement('div'), body = document.createElement('div'), tail = document.createElement('div');
  root.className = 'fact-bubble';
  Object.assign(root.style, { position: 'absolute', left: '0', top: '0', zIndex: '4', pointerEvents: 'none', willChange: 'transform', display: 'none',
    boxSizing: 'border-box', transition: 'opacity .3s linear', transformOrigin: '50% 100%' });
  root.setAttribute('aria-hidden', 'true');
  body.style.pointerEvents = 'none';
  Object.assign(tail.style, { position: 'absolute', bottom: '-6px', width: '10px', height: '10px', boxSizing: 'border-box', transform: 'rotate(45deg)', pointerEvents: 'none' });
  root.append(body, tail);
  stage.append(root);
  let key = '';

  return {
    draw(frame, { origin, settings }) {
      const f = frame.fact;
      if (!f || !f.owner || f.owner.x !== origin.x || f.owner.y !== origin.y) return setStyle(root, 'display', 'none');
      const look = settings.look, size = settings.size, k = `${look}|${size}|${f.text}`;
      if (k !== key) { key = k; renderBubble(root, { text: f.text, look, size }); }
      setStyle(root, 'display', '');
      setStyle(root, 'transform', `translate(${Math.round(f.left - origin.x)}px,${Math.round(f.bottom - origin.y)}px) translateY(-100%)`);
      setStyle(tail, 'left', `${f.tailX - 5}px`);
      setStyle(root, 'opacity', f.leaving ? '0' : '1');
    },
    dispose() { root.remove(); },
  };
}
