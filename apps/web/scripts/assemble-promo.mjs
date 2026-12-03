// The GitHub snapshot flow that ships this repo accepts text files only, so
// the landing-page promo video travels as base64 text chunks under
// public/promo/ and is reassembled here at build time (prebuild).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const promoDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'promo');
const out = join(promoDir, 'goldvault-promo.mp4');
const parts = existsSync(promoDir)
  ? readdirSync(promoDir).filter((f) => f.includes('.b64.')).sort()
  : [];
if (parts.length === 0) {
  console.log('assemble-promo: no chunks found, skipping');
} else {
  const b64 = parts.map((f) => readFileSync(join(promoDir, f), 'utf8')).join('');
  writeFileSync(out, Buffer.from(b64, 'base64'));
  console.log(`assemble-promo: wrote ${out} from ${parts.length} chunks`);
}
