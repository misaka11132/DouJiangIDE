import { build } from 'esbuild';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { engine } from './engine.mjs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
process.chdir(dirname(fileURLToPath(import.meta.url)));
const raw = '../entry/src/main/resources/rawfile/';
const get = (f) => readFileSync(f, 'utf8');
function licenseFiles() {
  const used = Object.keys(JSON.parse(get('package-lock.json')).packages)
    .filter((x) => x && !x.includes('esbuild'))
    .sort();
  return used
    .map((d) => {
      const meta = JSON.parse(get(d + '/package.json'));
      const doc = readdirSync(d).find((n) => /^licen[sc]e(\.(md|txt))?$/i.test(n));
      if (!doc) throw new Error('License missing: ' + d);
      return [meta.name + ' ' + meta.version, get(d + '/' + doc)].join('\n');
    })
    .join('\n\n');
}
const { versionName } = JSON.parse(get('../AppScope/app.json5')).app;
const lintBundle = await build({
  absWorkingDir: process.cwd(),
  entryPoints: ['lint-worker.js'],
  bundle: true,
  minify: true,
  write: false,
  target: 'chrome99',
  platform: 'browser',
  format: 'iife',
});
const legal = [
  get('../THIRD_PARTY.txt'),
  licenseFiles(),
  get('../LICENSE'),
  ...readdirSync('../licenses')
    .sort()
    .map((n) => get('../licenses/' + n)),
].join('\n\n');
writeFileSync(raw + 'THIRD_PARTY.txt', legal);
const output = await build({
  absWorkingDir: process.cwd(),
  entryPoints: ['app.js'],
  bundle: true,
  minify: true,
  define: {
    __APP_VERSION__: JSON.stringify(versionName),
    __LINT_WORKER__: JSON.stringify(lintBundle.outputFiles[0].text),
  },
  legalComments: 'inline',
  write: false,
  target: 'chrome99',
  platform: 'browser',
  format: 'iife',
});
const pack = (s) => gzipSync(s, { level: 9 }).toString('base64');
const html = get('index.html')
  .replace('@@LOGO@@', () => get('../AppScope/resources/base/media/chip.svg'))
  .replace('/*theme*/', () => get('style.css'))
  .replace('@@ENGINE@@', () => pack(engine()))
  .replace('@@LICENSES@@', () => pack(legal))
  .replace('/*app*/', () => output.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'));
writeFileSync(raw + 'index.html', html);
console.log('Offline IDE built:', Buffer.byteLength(html), 'bytes');
