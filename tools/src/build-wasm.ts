// Builds the Rust core for wasm32-unknown-unknown and copies it to dist/wasm:
// retro32_ffi.wasm (what ships: scripted games, no built-in rules) and
// retro32_ffi_reference.wasm (tests only: adds the Rust rules of the Phase 2
// sample games, which the scripts are compared with).
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const built = `${root}core/target/wasm32-unknown-unknown/release/retro32_ffi.wasm`;
mkdirSync(`${root}dist/wasm`, { recursive: true });

function build(features: string[], name: string): void {
  const args = ['build', '--release', '--target', 'wasm32-unknown-unknown', '-p', 'retro32-ffi', ...features];
  execFileSync('cargo', args, { cwd: `${root}core`, stdio: 'inherit' });
  const dest = `${root}dist/wasm/${name}`;
  copyFileSync(built, dest);
  const mod = new WebAssembly.Module(readFileSync(dest));
  const imports = WebAssembly.Module.imports(mod);
  if (imports.length > 0) throw new Error(`core must not import anything, found: ${imports.map((i) => `${i.module}.${i.name}`).join(', ')}`);
  console.log(`wasm: ${dest} (${statSync(dest).size} bytes, ${WebAssembly.Module.exports(mod).length} exports, 0 imports)`);
}

build([], 'retro32_ffi.wasm');
build(['--features', 'reference-rules'], 'retro32_ffi_reference.wasm');
