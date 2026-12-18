// Builders for cat-file tests: small valid pictures and .deskycat files that can be made wrong on purpose.
import zlib from 'node:zlib';

const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const chunk = (type, data) => Buffer.concat([u32(data.length), Buffer.from(type, 'latin1'), data, u32(zlib.crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])))]);

// A 2x2 PNG; withMeta adds text, EXIF and time chunks.
export function png({ withMeta = false, width = 2, height = 2 } = {}) {
  const ihdr = Buffer.concat([u32(width), u32(height), Buffer.from([8, 6, 0, 0, 0])]);
  const idat = zlib.deflateSync(Buffer.alloc(2 * (1 + 8), 7));
  const meta = withMeta ? [chunk('tEXt', Buffer.from('Author\0Secret Person, 12 Private Lane')), chunk('eXIf', Buffer.from('GPS 51.5N 0.1W')), chunk('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<x/>')), chunk('tIME', Buffer.alloc(7))] : [];
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...meta, chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// A 2x2 PNG with an sRGB chunk plus empty-ish chunks of the given types (for example 'iCCP', 'pHYs', 'sBIT'), each with a valid CRC.
export function pngWithChunks(types) {
  const base = png();
  const at = 8 + 12 + 13;   // right after IHDR
  const extra = [chunk('sRGB', Buffer.from([0])), ...types.map(t => chunk(t, Buffer.alloc(9, 1)))];
  return Buffer.concat([base.subarray(0, at), ...extra, base.subarray(at)]);
}

const seg = (m, data) => Buffer.concat([Buffer.from([0xff, m, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);

// The payload of a real TIFF EXIF APP1 ('Exif\0\0' + header + IFD0 + data). IFD0 holds Make "SecretCam", an Orientation
// tag (omitted when orientation is null) and, with gps, a pointer to a GPS IFD with latitude bytes. type/count/ifdOffset
// make the Orientation entry or the IFD pointer wrong on purpose.
export function exifPayload({ orientation = 1, endian = 'II', gps = false, type = 3, count = 1, ifdOffset = 8 } = {}) {
  const le = endian === 'II';
  const w16 = n => { const b = Buffer.alloc(2); le ? b.writeUInt16LE(n) : b.writeUInt16BE(n); return b; };
  const w32 = n => { const b = Buffer.alloc(4); le ? b.writeUInt32LE(n) : b.writeUInt32BE(n); return b; };
  const entries = 1 + (orientation === null ? 0 : 1) + (gps ? 1 : 0);
  const dataAt = 8 + 2 + entries * 12 + 4;                     // the Make string, then the GPS IFD
  const make = Buffer.from('SecretCam\0', 'latin1');
  const e = [Buffer.concat([w16(0x010f), w16(2), w32(make.length), w32(dataAt)])];
  if (orientation !== null) e.push(Buffer.concat([w16(0x0112), w16(type), w32(count), type === 3 ? Buffer.concat([w16(orientation), w16(0)]) : w32(orientation)]));
  if (gps) e.push(Buffer.concat([w16(0x8825), w16(4), w32(1), w32(dataAt + make.length)]));
  const gpsIfd = gps ? Buffer.concat([w16(1), w16(0x0002), w16(2), w32(4), Buffer.from('LAT\0', 'latin1'), w32(0)]) : Buffer.alloc(0);
  return Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from(le ? 'II' : 'MM'), w16(42), w32(ifdOffset), w16(entries), ...e, w32(0), make, gpsIfd]);
}

// withMeta adds EXIF/XMP/comment segments. orientation (a number, or null for none) adds a real EXIF APP1 (see exifPayload);
// cut: n returns only the first n bytes. Without these options the bytes are exactly what they always were.
export function jpeg({ withMeta = false, orientation, endian = 'II', gps = false, cut } = {}) {
  const out = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')),
    ...(orientation !== undefined ? [seg(0xe1, exifPayload({ orientation, endian, gps }))] : []),
    ...(withMeta ? [seg(0xe1, Buffer.from('Exif\0\0GPS 51.5N')), seg(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x/>')), seg(0xfe, Buffer.from('secret comment'))] : []),
    seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0xd9])]);
  return cut === undefined ? out : out.subarray(0, cut);
}

export function webp({ withMeta = false } = {}) {
  const c = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32LE(d.length); return Buffer.concat([Buffer.from(t, 'latin1'), len, d, d.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]); };
  const vp8x = Buffer.alloc(10); if (withMeta) vp8x[0] = 0x08 | 0x04;
  const body = Buffer.concat([Buffer.from('WEBP'), c('VP8X', vp8x), c('VP8L', Buffer.from([0x2f, 0, 0, 0, 0])), ...(withMeta ? [c('EXIF', Buffer.from('GPS 51.5N')), c('XMP ', Buffer.from('<x/>'))] : [])]);
  const len = Buffer.alloc(4); len.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from('RIFF'), len, body]);
}

export const catObject = (over = {}) => ({
  schemaVersion: 1, name: 'Pumpkin',
  pixel: { pattern: 'tabby', coat: '#d9893a' },
  photos: {
    poses: { sit: { file: 'photos/sit.png', h: 100, facing: 0 }, lie: { file: 'photos/lie.jpg', h: 60, facing: 1 } },
    states: { sit: 'sit', loaf: 'lie' },
  }, ...over,
});

const b64 = b => b.toString('base64');

// A .deskycat file (a Buffer of JSON). Every part can be replaced: `top` overrides the top-level keys,
// `cat` the cat, `files` is { 'photos/x.png': Buffer } (the default is the two pictures the default cat names).
export function pack({ top = {}, cat = catObject(), files } = {}) {
  const f = files ?? { 'photos/sit.png': png(), 'photos/lie.jpg': jpeg() };
  const body = { format: 'desktoppet-cat', version: 1, app: '1.10.0', cat, files: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, Buffer.isBuffer(v) ? b64(v) : v])), ...top };
  return Buffer.from(JSON.stringify(body));
}
