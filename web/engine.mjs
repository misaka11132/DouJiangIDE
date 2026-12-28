import { readFileSync, readdirSync } from 'node:fs';
const root = new URL('../toolchain/', import.meta.url);
function bundle(dir, encoding) {
  return Object.fromEntries(
    readdirSync(new URL(dir, root))
      .sort()
      .filter((x) => /\.(lib|h)$/.test(x))
      .map((x) => [x, readFileSync(new URL(dir + '/' + x, root), encoding)]),
  );
}
export function engine() {
  const tools = ['sdcpp', 'sdcc', 'sdas8051', 'sdld'].map((x) =>
    readFileSync(new URL('bin/' + x + '.js', root), 'utf8'),
  );
  return (
    tools.join('\n;\n') +
    '\nconst SDK=' +
    JSON.stringify({ headers: bundle('include', 'utf8'), libs: bundle('lib', 'base64') }) +
    ';\n' +
    readFileSync(new URL('soft-isp.js', import.meta.url), 'utf8') +
    '\n' +
    readFileSync(new URL('compiler.js', import.meta.url), 'utf8')
  );
}
