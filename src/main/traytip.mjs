// ES-module face of traytip.js (main.js, which is CommonJS, uses that file directly).
import { createRequire } from 'node:module';
const m = createRequire(import.meta.url)('./traytip.js');
export const trayTooltip = m.trayTooltip;
export const stateWord = m.stateWord;
export const TIP_MAX = m.TIP_MAX;
