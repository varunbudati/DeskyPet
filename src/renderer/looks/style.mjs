// Style writes only when a value really changes: every write costs the GPU
// process a recomposite of the transparent overlay.
export function setStyle(el, prop, value) {
  const cache = el._dp || (el._dp = {});
  if (cache[prop] === value) return;
  cache[prop] = value;
  el.style[prop] = value;
}
