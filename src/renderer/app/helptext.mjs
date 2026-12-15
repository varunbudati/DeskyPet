// The words of the Help box that are not just labels. Pure, so node tests load them.

// Mirrors RESET_DETAIL in src/main/help.js (a test keeps the two the same).
export const resetDetail = (login = 'Start with Windows') => `This puts every setting back to its default, shows all your cats again and brings them back if they were paused. Your cats and photos are not touched. This PC's ${login} and screen choice are kept as they are.`;
export const RESET_DETAIL = resetDetail();
export const DIAG_NOTE = "This is exactly what COPY puts on your clipboard. Home folder, your user name and your cats' names are replaced. Read it before you send it.";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// "Saved 2 cats; 1 cat left out because it has a problem; 3 files left out." from help:export's answer.
export function savedMessage(r) {
  const out = Array.isArray(r?.leftOut) ? r.leftOut.length : 0, files = Number(r?.skipped) || 0, cats = Number(r?.cats) || 0;
  const parts = [`Saved ${plural(cats, 'cat')}`];
  if (out) parts.push(`${plural(out, 'cat')} left out because ${out === 1 ? 'it has a problem' : 'they have problems'}`);
  if (files) parts.push(`${plural(files, 'file')} left out`);
  return `${parts.join('; ')}.`;
}
export const restoredMessage = r => `Restored your settings and ${plural(Number(r?.cats) || 0, 'cat')}.`;
