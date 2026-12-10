// Writes a release feed for the CI update checks, shaped like GitHub's API:
// <feed>/releases/latest lists every file in <feed>/download/v<version>/
// with its size and SHA-256. Serve <feed> on 127.0.0.1 and start the app
// with DP_UPDATE_FEED=<base>.
// Usage: node tools/update-feed.mjs <feed dir> <base url> <version>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [feed, base, version] = process.argv.slice(2);
if (!feed || !base || !version) { console.error('usage: node tools/update-feed.mjs <feed dir> <base url> <version>'); process.exit(2); }
const dir = path.join(feed, 'download', `v${version}`);
const assets = fs.readdirSync(dir).map(name => {
  const data = fs.readFileSync(path.join(dir, name));
  return {
    name, size: data.length,
    digest: 'sha256:' + crypto.createHash('sha256').update(data).digest('hex'),
    browser_download_url: `${base}/download/v${version}/${name}`,
  };
});
fs.mkdirSync(path.join(feed, 'releases'), { recursive: true });
fs.writeFileSync(path.join(feed, 'releases', 'latest'), JSON.stringify({ tag_name: `v${version}`, assets }, null, 1));
console.log(`feed v${version}: ${assets.map(a => `${a.name} (${a.size} bytes)`).join(', ')}`);
