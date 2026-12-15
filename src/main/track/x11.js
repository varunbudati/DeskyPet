// The Linux (X11) tracker: the same answers as win32.js, read from the X
// server through libxcb via koffi. The window list comes from the window
// manager (_NET_CLIENT_LIST_STACKING, EWMH), so one must be running; the
// rules for which windows count are in ewmh.js. Each poll sends all of its
// requests before reading any reply, so it costs one or two round trips.
// libxcb reports a failed request (a window that just closed) as an error
// reply, never through a process-wide handler as Xlib does.
'use strict';
const koffi = require('koffi');
const { ATOM_NAMES, visibleFrame, appWindow, focusWindow } = require('./ewmh');

const xcb = koffi.load('libxcb.so.1');

koffi.opaque('DP_xcb_conn');
koffi.struct('DP_xcb_cookie', { sequence: 'uint32' });
koffi.struct('DP_xcb_screen_iter', { data: 'void *', rem: 'int', index: 'int' });
// Reply layouts from xproto.h (only the fields read here).
const AtomReply = koffi.struct('DP_xcb_atom_reply', { response_type: 'uint8', pad0: 'uint8', sequence: 'uint16', length: 'uint32', atom: 'uint32' });
const PropReply = koffi.struct('DP_xcb_prop_reply', { response_type: 'uint8', format: 'uint8', sequence: 'uint16', length: 'uint32', type: 'uint32', bytes_after: 'uint32', value_len: 'uint32' });
const AttrReply = koffi.struct('DP_xcb_attr_reply', {
  response_type: 'uint8', backing_store: 'uint8', sequence: 'uint16', length: 'uint32', visual: 'uint32', class: 'uint16',
  bit_gravity: 'uint8', win_gravity: 'uint8', backing_planes: 'uint32', backing_pixel: 'uint32',
  save_under: 'uint8', map_is_installed: 'uint8', map_state: 'uint8', override_redirect: 'uint8',
});
const GeomReply = koffi.struct('DP_xcb_geom_reply', { response_type: 'uint8', depth: 'uint8', sequence: 'uint16', length: 'uint32', root: 'uint32', x: 'int16', y: 'int16', width: 'uint16', height: 'uint16', border_width: 'uint16' });
const TransReply = koffi.struct('DP_xcb_trans_reply', { response_type: 'uint8', same_screen: 'uint8', sequence: 'uint16', length: 'uint32', child: 'uint32', dst_x: 'int16', dst_y: 'int16' });
const PointerReply = koffi.struct('DP_xcb_pointer_reply', { response_type: 'uint8', same_screen: 'uint8', sequence: 'uint16', length: 'uint32', root: 'uint32', child: 'uint32', root_x: 'int16', root_y: 'int16', win_x: 'int16', win_y: 'int16', mask: 'uint16' });
const KeymapReply = koffi.struct('DP_xcb_keymap_reply', { response_type: 'uint8', pad0: 'uint8', sequence: 'uint16', length: 'uint32', keys: koffi.array('uint8', 32) });
const MappingReply = koffi.struct('DP_xcb_mapping_reply', { response_type: 'uint8', per: 'uint8', sequence: 'uint16', length: 'uint32' });
const OwnerReply = koffi.struct('DP_xcb_owner_reply', { response_type: 'uint8', pad0: 'uint8', sequence: 'uint16', length: 'uint32', owner: 'uint32' });

const xcbConnect = xcb.func('DP_xcb_conn *xcb_connect(const char *name, _Out_ int *screen)');
const hasError = xcb.func('int xcb_connection_has_error(DP_xcb_conn *c)');
const xcbDisconnect = xcb.func('void xcb_disconnect(DP_xcb_conn *c)');
const getSetup = xcb.func('void *xcb_get_setup(DP_xcb_conn *c)');
const rootsIterator = xcb.func('DP_xcb_screen_iter xcb_setup_roots_iterator(void *setup)');
const screenNext = xcb.func('void xcb_screen_next(_Inout_ DP_xcb_screen_iter *it)');
const internAtom = xcb.func('DP_xcb_cookie xcb_intern_atom(DP_xcb_conn *c, uint8_t only_if_exists, uint16_t len, const char *name)');
const internAtomReply = xcb.func('void *xcb_intern_atom_reply(DP_xcb_conn *c, DP_xcb_cookie cookie, _Out_ void **e)');
const getProperty = xcb.func('DP_xcb_cookie xcb_get_property(DP_xcb_conn *c, uint8_t del, uint32_t window, uint32_t property, uint32_t type, uint32_t offset, uint32_t length)');
const getPropertyReply = xcb.func('void *xcb_get_property_reply(DP_xcb_conn *c, DP_xcb_cookie cookie, _Out_ void **e)');
const propertyValue = xcb.func('void *xcb_get_property_value(void *reply)');
const getAttributes = xcb.func('DP_xcb_cookie xcb_get_window_attributes(DP_xcb_conn *c, uint32_t window)');
const getAttributesReply = xcb.func('void *xcb_get_window_attributes_reply(DP_xcb_conn *c, DP_xcb_cookie cookie, _Out_ void **e)');
const getGeometry = xcb.func('DP_xcb_cookie xcb_get_geometry(DP_xcb_conn *c, uint32_t drawable)');
const getGeometryReply = xcb.func('void *xcb_get_geometry_reply(DP_xcb_conn *c, DP_xcb_cookie cookie, _Out_ void **e)');
const translate = xcb.func('DP_xcb_cookie xcb_translate_coordinates(DP_xcb_conn *c, uint32_t src, uint32_t dst, int16_t x, int16_t y)');
const translateReply = xcb.func('void *xcb_translate_coordinates_reply(DP_xcb_conn *c, DP_xcb_cookie cookie, _Out_ void **e)');
const queryPointer = xcb.func('DP_xcb_cookie xcb_query_pointer(DP_xcb_conn *c, uint32_t window)');
const queryPointerReply = xcb.func('void *xcb_query_pointer_reply(DP_xcb_conn *c, DP_xcb_cookie cookie, _Out_ void **e)');
const selectionOwner = xcb.func('DP_xcb_cookie xcb_get_selection_owner(DP_xcb_conn *c, uint32_t selection)');
const selectionOwnerReply = xcb.func('void *xcb_get_selection_owner_reply(DP_xcb_conn *c, DP_xcb_cookie cookie, _Out_ void **e)');
const queryKeymap = xcb.func('DP_xcb_cookie xcb_query_keymap(DP_xcb_conn *c)');
const queryKeymapReply = xcb.func('void *xcb_query_keymap_reply(DP_xcb_conn *c, DP_xcb_cookie cookie, _Out_ void **e)');
const keyboardMapping = xcb.func('DP_xcb_cookie xcb_get_keyboard_mapping(DP_xcb_conn *c, uint8_t first, uint8_t count)');
const keyboardMappingReply = xcb.func('void *xcb_get_keyboard_mapping_reply(DP_xcb_conn *c, DP_xcb_cookie cookie, _Out_ void **e)');
const keyboardMappingKeysyms = xcb.func('void *xcb_get_keyboard_mapping_keysyms(void *reply)');
// Replies are malloc'd by libxcb. Electron replaces malloc and free for the
// whole process, so they must go back through the same free libxcb's malloc
// pairs with: koffi.free, not libc's own free (which aborts on them).
const free = ptr => koffi.free(ptr);

const ANY = 0;               // XCB_GET_PROPERTY_TYPE_ANY
const MAP_VIEWABLE = 2;      // XCB_MAP_STATE_VIEWABLE
const BUTTON1_MASK = 0x100;  // the server already swaps buttons for a left-handed mouse
const RETRY_MS = 5000;
// The steering keys by the brain's names, as X keysyms (letters in both cases).
const KEY_SYMS = {
  left: [0xff51], right: [0xff53], up: [0xff52], down: [0xff54], shift: [0xffe1, 0xffe2], space: [0x20], esc: [0xff1b],
  s: [0x73, 0x53], l: [0x6c, 0x4c], z: [0x7a, 0x5a],
};

let conn = null, root = 0, screenNo = 0, atoms = {}, retryAt = 0, keycodes = null;

// Every cookie's reply must be read (and freed), even when it is not needed.
function reply(fn, cookie) {
  const err = [null];
  const r = fn(conn, cookie, err);
  if (err[0]) free(err[0]);
  return r;   // null when the request failed, e.g. the window has closed
}

function struct(fn, cookie, type) {
  const r = reply(fn, cookie);
  if (!r) return null;
  try { return koffi.decode(r, type); } finally { free(r); }
}

// A format-32 property as an array ([] when unset, null when the window has gone).
function cardinals(cookie) {
  const r = reply(getPropertyReply, cookie);
  if (!r) return null;
  try {
    const h = koffi.decode(r, PropReply);
    if (h.format !== 32 || h.value_len === 0) return [];
    return Array.from(koffi.decode(propertyValue(r), 'uint32', h.value_len));
  } finally { free(r); }
}

// Does the property hold anything (a non-empty title)?
function nonEmpty(cookie) {
  const r = reply(getPropertyReply, cookie);
  if (!r) return false;
  try { return koffi.decode(r, PropReply).value_len > 0; } finally { free(r); }
}

const ask = (w, atom, longs = 32) => getProperty(conn, 0, w, atom, ANY, 0, longs);

// Opens the connection on first use, and again after the X server goes away
// (at most every few seconds). False while there is none.
function connect() {
  if (conn && !hasError(conn)) return true;
  if (conn) { xcbDisconnect(conn); conn = null; retryAt = Date.now() + RETRY_MS; }
  if (Date.now() < retryAt) return false;
  const scr = [0];
  const c = xcbConnect(null, scr);
  if (hasError(c)) { xcbDisconnect(c); retryAt = Date.now() + RETRY_MS; return false; }
  conn = c;
  keycodes = null;   // rebuilt from this server's keyboard map
  screenNo = scr[0];
  const it = rootsIterator(getSetup(c));
  for (let i = 0; i < screenNo && it.rem > 1; i++) screenNext(it);
  root = koffi.decode(it.data, 'uint32');   // xcb_screen_t starts with its root window
  const names = [...ATOM_NAMES, `_NET_WM_CM_S${screenNo}`];
  const cookies = names.map(n => internAtom(conn, 0, Buffer.byteLength(n), n));
  atoms = {};
  names.forEach((n, i) => { const a = struct(internAtomReply, cookies[i], AtomReply); atoms[n] = a ? a.atom : 0; });
  return true;
}

// Ask everything about one window now; read the answers later with collect().
function request(w) {
  return {
    w,
    attr: getAttributes(conn, w),
    geom: getGeometry(conn, w),
    pos: translate(conn, w, root, 0, 0),
    state: ask(w, atoms._NET_WM_STATE),
    type: ask(w, atoms._NET_WM_WINDOW_TYPE),
    desktop: ask(w, atoms._NET_WM_DESKTOP, 1),
    pid: ask(w, atoms._NET_WM_PID, 1),
    frame: ask(w, atoms._NET_FRAME_EXTENTS, 4),
    csd: ask(w, atoms._GTK_FRAME_EXTENTS, 4),
    name: ask(w, atoms._NET_WM_NAME, 1),
    wmName: ask(w, atoms.WM_NAME, 1),
  };
}

function collect(q) {
  const attr = struct(getAttributesReply, q.attr, AttrReply);
  const geom = struct(getGeometryReply, q.geom, GeomReply);
  const pos = struct(translateReply, q.pos, TransReply);
  const info = {
    w: q.w,
    state: cardinals(q.state), type: cardinals(q.type), desktop: cardinals(q.desktop), pid: cardinals(q.pid),
    frame: cardinals(q.frame), csd: cardinals(q.csd),
  };
  const named = nonEmpty(q.name), wmNamed = nonEmpty(q.wmName);   // read both: every reply must be taken
  info.titled = named || wmNamed;
  info.mapped = !!attr && attr.map_state === MAP_VIEWABLE;
  info.rect = geom && pos ? visibleFrame(pos.dst_x, pos.dst_y, geom.width, geom.height, info.frame, info.csd) : null;
  return info;
}

// Real, visible app windows only, top of the z-order first.
function listWindows(ownPid = process.pid) {
  if (!connect()) return [];
  const stackingQ = ask(root, atoms._NET_CLIENT_LIST_STACKING, 4096);
  const clientQ = ask(root, atoms._NET_CLIENT_LIST, 4096);
  const desktopQ = ask(root, atoms._NET_CURRENT_DESKTOP, 1);
  const stacking = cardinals(stackingQ) || [];
  const clients = cardinals(clientQ) || [];
  const desktop = (cardinals(desktopQ) || [])[0];
  // Bottom to top. A window manager without the stacking list (some tiling
  // ones) gives its client list instead, in mapping order.
  const ids = stacking.length ? stacking : clients;
  const queries = ids.map(request);
  const out = [];
  for (const q of queries) {
    const info = collect(q);
    if (appWindow(info, { ownPid, desktop, atoms })) out.push({ id: info.w, rectPhys: info.rect });
  }
  return out.reverse();
}

function foreground(ownPid = process.pid) {
  if (!connect()) return null;
  const active = (cardinals(ask(root, atoms._NET_ACTIVE_WINDOW, 1)) || [])[0];
  if (!active) return null;
  const info = collect(request(active));
  return focusWindow(info, { ownPid, atoms }) ? { id: active, rectPhys: info.rect } : null;
}

function primaryButtonDown() {
  if (!connect()) return null;
  const p = struct(queryPointerReply, queryPointer(conn, root), PointerReply);
  return p ? (p.mask & BUTTON1_MASK) !== 0 : null;
}

// Keycodes per steering key name, read from the server's keyboard map once.
function keyMap() {
  if (keycodes) return keycodes;
  const setup = getSetup(conn);
  const min = koffi.decode(setup, 34, 'uint8'), max = koffi.decode(setup, 35, 'uint8');   // xcb_setup_t min/max_keycode
  const count = max - min + 1;
  const r = reply(keyboardMappingReply, keyboardMapping(conn, min, count));
  const map = {};
  for (const name of Object.keys(KEY_SYMS)) map[name] = [];
  if (r) {
    try {
      const per = koffi.decode(r, MappingReply).per;
      const syms = koffi.decode(keyboardMappingKeysyms(r), 'uint32', count * per);
      for (const [name, wanted] of Object.entries(KEY_SYMS)) {
        for (let i = 0; i < syms.length; i++) if (wanted.includes(syms[i])) map[name].push(min + Math.floor(i / per));
      }
    } finally { free(r); }
  }
  keycodes = map;
  return map;
}

// The steering keys held right now, by the brain's key names (see steer.js); null when the server can't say.
function keysDown() {
  if (!connect()) return null;
  const map = keyMap();
  const k = struct(queryKeymapReply, queryKeymap(conn), KeymapReply);
  if (!k) return null;
  const out = new Set();
  for (const [name, codes] of Object.entries(map)) if (codes.some(c => (k.keys[c >> 3] >> (c & 7)) & 1)) out.add(name);
  return out;
}

// Is a compositing manager running? See-through windows need one on X11.
function compositing() {
  if (!connect()) return null;
  const o = struct(selectionOwnerReply, selectionOwner(conn, atoms[`_NET_WM_CM_S${screenNo}`]), OwnerReply);
  return o ? o.owner !== 0 : null;
}

module.exports = { kind: 'x11', cursorKnown: true, connect, listWindows, foreground, primaryButtonDown, keysDown, compositing };
