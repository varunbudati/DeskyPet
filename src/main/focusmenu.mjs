// ES-module face of focusmenu.js (the tray, which is CommonJS, uses that file directly).
import { createRequire } from 'node:module';
const m = createRequire(import.meta.url)('./focusmenu.js');
export const focusMenuItems = m.focusMenuItems;
export const focusMenuEntry = m.focusMenuEntry;
export const focusTooltip = m.focusTooltip;
