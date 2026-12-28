// Grader entrypoint: copy PREDICTED.json byte-for-byte to the output dir.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const srcDir = process.env.MAKEFUN_BOT_DIR || '.';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const data = readFileSync(join(srcDir, 'PREDICTED.json'));
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'PREDICTED.json'), data);
console.log('wrote PREDICTED.json (' + data.length + ' bytes) to ' + outDir);
