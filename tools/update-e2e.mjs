// Clicks through the app window's update buttons, for the CI update checks.
// The app must run with --remote-debugging-port=<port>, with its window open.
// Opens Settings, presses CHECK FOR UPDATES, expects "Version <version> is
// available.", presses DOWNLOAD AND INSTALL and waits for the outcome.
// Exits 0 when the app says it is installing (it then quits, and the update
// starts it again; the caller checks that).
// With --portable (a copy from the zip, which cannot update itself) it expects
// the check to answer and DOWNLOAD AND INSTALL to be absent or hidden, and
// exits 0 then.
// Usage: node tools/update-e2e.mjs <port> <version> [--portable]
const [port, version] = process.argv.slice(2).filter(a => a !== '--portable');
const portable = process.argv.includes('--portable');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = msg => { console.log(`update-e2e: FAIL ${msg}`); process.exit(1); };
setTimeout(() => fail('timed out'), 10 * 60 * 1000).unref();

let page;
for (let i = 0; i < 90 && !page; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    page = list.find(t => t.type === 'page' && t.url.includes('/src/renderer/app/index.html'));
  } catch { /* not up yet */ }
  if (!page) await sleep(1000);
}
if (!page) fail('no app window on the debugging port');

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('could not connect')); });
let next = 0;
const waiting = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
ws.onclose = () => { for (const done of waiting.values()) done({ closed: true }); };
const send = (method, params) => new Promise(done => { const id = ++next; waiting.set(id, done); ws.send(JSON.stringify({ id, method, params })); });

// Runs in the app window.
async function drive(version, portable) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const button = text => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  const msg = () => document.querySelector('.upd-msg')?.textContent || '';
  location.hash = '#/settings';
  for (let i = 0; i < 100 && !button('CHECK FOR UPDATES'); i++) await wait(100);
  if (!button('CHECK FOR UPDATES')) return 'no CHECK FOR UPDATES button';
  button('CHECK FOR UPDATES').click();
  for (let i = 0; i < 300 && (msg() === '' || msg() === 'Checking...'); i++) await wait(100);
  if (msg() !== `Version ${version} is available.`) return `check said: ${msg()}`;
  const install = button('DOWNLOAD AND INSTALL');
  if (portable) return !install || install.hidden ? 'portable: no install button offered' : 'portable copy offers DOWNLOAD AND INSTALL';
  if (!install || install.hidden) return 'no DOWNLOAD AND INSTALL button';
  install.click();
  // "Downloading the update...", then "Installing the update...", then the answer.
  for (let i = 0; i < 3000 && (msg().startsWith('Downloading') || msg() === 'Installing the update...'); i++) await wait(100);
  return msg().startsWith('Installing. DesktopPet will close') ? `installing: ${msg()}` : `ended: ${msg()}`;
}

const r = await send('Runtime.evaluate', { expression: `(${drive})(${JSON.stringify(version)}, ${portable})`, awaitPromise: true, returnByValue: true });
const said = r.closed ? 'the window closed before answering' : (r.result?.result?.value ?? JSON.stringify(r.result?.exceptionDetails ?? r.error));
console.log(`update-e2e: ${said}`);
process.exit(said.startsWith('installing:') || said.startsWith('portable: no install') ? 0 : 1);
