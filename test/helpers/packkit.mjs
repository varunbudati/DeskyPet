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

const seg = (m, data) => Buffer.concat([Buffer.from([0xff, m, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
export function jpeg({ withMeta = false } = {}) {
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')),
    ...(withMeta ? [seg(0xe1, Buffer.from('Exif\0\0GPS 51.5N')), seg(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x/>')), seg(0xfe, Buffer.from('secret comment'))] : []),
    seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0xd9])]);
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
