// Builds the Rust core for wasm32-unknown-unknown and copies it to dist/wasm.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '-p', 'retro32-ffi'], { cwd: `${root}core`, stdio: 'inherit' });
const src = `${root}core/target/wasm32-unknown-unknown/release/retro32_ffi.wasm`;
mkdirSync(`${root}dist/wasm`, { recursive: true });
const dest = `${root}dist/wasm/retro32_ffi.wasm`;
copyFileSync(src, dest);
const bytes = await import('node:fs/promises').then((fs) => fs.readFile(dest));
const mod = new WebAssembly.Module(bytes);
const imports = WebAssembly.Module.imports(mod);
if (imports.length > 0) throw new Error(`core must not import anything, found: ${imports.map((i) => `${i.module}.${i.name}`).join(', ')}`);
console.log(`wasm: ${dest} (${statSync(dest).size} bytes, ${WebAssembly.Module.exports(mod).length} exports, 0 imports)`);
