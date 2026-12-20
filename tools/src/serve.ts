// The development server: `pnpm serve` or `node tools/src/serve.ts`.
//
// Starts the two web origins the games page needs (see site.ts): the shell at
// http://127.0.0.1:8032/play.html and the runtime at http://localhost:8033/.
// `PORT` and `RUNTIME_PORT` choose other ports (0 picks a free one). The pages
// must have been built first (`pnpm build`); the copy of the repository that
// ships with its build output needs only Node.js.
import { fileURLToPath } from 'node:url';
import { serveSite } from './site.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const site = await serveSite({
  shellDir: `${root}demo/dist`,
  runtimeDir: `${root}dist/runtime`,
  shellPort: Number(process.env.PORT ?? 8032),
  runtimePort: Number(process.env.RUNTIME_PORT ?? 8033),
});
console.log(`editor:  ${site.shellOrigin}/editor/`);
console.log(`shell:   ${site.shellOrigin}/play.html   (renderer demo: ${site.shellOrigin}/)`);
console.log(`runtime: ${site.runtimeOrigin}/   (the game runs here, in a sandboxed iframe of the shell)`);
