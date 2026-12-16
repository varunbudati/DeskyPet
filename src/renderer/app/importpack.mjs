// Adding a cat from a .deskycat file: from the Add page's button, or a file dropped on the window. Only the cheap checks
// are here (the name, the size), so a wrong or huge file is never even read; the real ones are main's (catpack.mjs), and
// main never gets a path, only the bytes.
import { errorText } from './catinfo.mjs';

export const MAX_PACK = 25 * 1024 * 1024;
export const isPackFile = f => /\.deskycat$/i.test(f?.name || '');
export const NOT_OUT = 'Added, but not out: six cats are already out, so she starts hidden. Hide one on the Cats page, then show her here.';

let busy = false;

// -> { ok: true, id, name, out } or { ok: false, message }. On success the cat list is taken, her page opens, and when
// main kept her hidden (six already out) her page says why.
export async function importFile(app, file) {
  if (busy) return { ok: false, message: 'another cat file is still being added.' };
  if (!isPackFile(file)) return { ok: false, message: 'that is not a .deskycat file.' };
  if (file.size > MAX_PACK) return { ok: false, message: 'that file is bigger than 25 MB.' };
  busy = true;
  try {
    const r = await app.api.importPack(await file.arrayBuffer());
    if (r?.status !== 'added') return { ok: false, message: r?.why || "it couldn't be added." };
    if (!app.state.cats.some(c => c.id === r.id)) app.setCats(await app.api.getCats());
    const name = app.state.cats.find(c => c.id === r.id)?.name ?? 'the cat';
    app.state.packNotice = r.out ? null : { id: r.id, text: NOT_OUT };
    app.say(r.out ? `Added ${name}.` : `Added ${name}, but not out. Six cats are already out.`, r.out ? 4000 : 8000);
    location.hash = `#/cat/${r.id}`;
    return { ok: true, id: r.id, name, out: !!r.out };
  } catch (err) {
    console.error(err);
    return { ok: false, message: errorText(err) };
  } finally {
    busy = false;
  }
}
