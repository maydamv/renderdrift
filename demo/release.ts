/**
 * Switch the demo site's active release: `npm run demo:release v2`.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const release = process.argv[2];

if (release !== 'v1' && release !== 'v2') {
  console.error('Usage: npm run demo:release <v1|v2>');
  process.exit(1);
}

fs.writeFileSync(path.join(__dirname, '.release'), `${release}\n`);
console.log(
  release === 'v2'
    ? '[demo] Shipped release v2 — it contains a few visual regressions. Trigger a run to catch them.'
    : '[demo] Rolled back to release v1 (the approved look).',
);
