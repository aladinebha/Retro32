/** What retro32 gives away comes with the licences of what is in it. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { installed, noticesText, packageFolder, packagesIn } from './notices.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('the folder of the package a file is in, however the packages are nested', () => {
  assert.equal(packageFolder('node_modules/crelt/index.js'), 'node_modules/crelt');
  assert.equal(packageFolder('node_modules/.pnpm/crelt@1.0.7/node_modules/crelt/index.js'), 'node_modules/.pnpm/crelt@1.0.7/node_modules/crelt');
  assert.equal(packageFolder('a/node_modules/@lezer/common/dist/index.js'), 'a/node_modules/@lezer/common');
  assert.equal(packageFolder('editor/src/main.tsx'), undefined);
});

test('the repository has the licences that its packages name', () => {
  assert.equal((JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { license: string }).license, 'MIT OR Apache-2.0');
  assert.match(readFileSync(`${root}LICENSE-MIT`, 'utf8'), /^MIT License\n\nCopyright \(c\) \d+ .+\n\nPermission is hereby granted/);
  assert.match(readFileSync(`${root}LICENSE-APACHE`, 'utf8'), /Apache License\s+Version 2\.0, January 2004[\s\S]*END OF TERMS AND CONDITIONS/);
});

test('a package without a licence that may be shipped, or without its text, stops the build', () => {
  // A package that is there, and is allowed: the text of the licence and its authors are in what is written.
  const [ajv] = packagesIn([], [installed('ajv/dist/2020.js')]);
  assert.equal(ajv?.name, 'ajv');
  assert.match(noticesText(ajv ? [ajv] : []), /ajv 8\.\d+\.\d+\nLicence: MIT\n\n.*\n\nCopyright \(c\) 2015-2021 Evgeny Poberezkin/);
  assert.throws(() => packagesIn([{ inputs: { 'node_modules/does-not-exist/index.js': { bytes: 1, imports: [] } } }]), /ENOENT/);
});

const built = `${root}demo/dist/editor`;
test('the editor that was built comes with the licence of every package that is in it', { skip: !existsSync(`${built}/editor.js`) }, async () => {
  const text = existsSync(`${built}/LICENSES.txt`) ? readFileSync(`${built}/LICENSES.txt`, 'utf8') : '';
  // What is in it is worked out here again, from the entry points alone.
  const { metafile } = await build({
    entryPoints: [`${root}editor/src/main.tsx`, `${root}editor/src/compile-worker.ts`],
    outdir: '/unused',
    write: false,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    metafile: true,
    logLevel: 'silent',
    external: ['virtual:*'],
    loader: { '.wgsl': 'text', '.vert': 'text', '.frag': 'text' },
  });
  const packages = packagesIn([metafile], [installed('typescript'), installed('ajv/dist/2020.js')]);
  const names = packages.map((p) => p.name);
  for (const expected of ['preact', 'typescript', 'ajv', '@codemirror/view', '@lezer/common', 'crelt'])
    assert.ok(names.includes(expected), `${expected} is in the editor`);
  for (const p of packages) {
    assert.ok(text.includes(`${p.name} ${p.version}\nLicence: ${p.license}`), `${p.name} ${p.version} is named in LICENSES.txt`);
    for (const t of p.texts) assert.ok(text.includes(t), `the licence text of ${p.name} is there word for word`);
  }
  assert.match(text, /Copyright \(c\) The Rust Project Contributors\nCopyright \(c\) 2014 Alex Crichton/, 'and what the engine contains');
});

test('the games that were built come with the licences of the engine', { skip: !existsSync(`${root}dist/runtime/run.js`) }, () => {
  for (const dir of ['demo/dist', 'dist/runtime', 'dist/headless']) {
    const file = `${root}${dir}/LICENSES.txt`;
    assert.ok(existsSync(file), `${dir} has a LICENSES.txt`);
    assert.match(readFileSync(file, 'utf8'), /MIT License\n\nCopyright \(c\) 2026 the retro32 authors/);
  }
});
