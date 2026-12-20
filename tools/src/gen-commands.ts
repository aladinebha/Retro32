/** `pnpm gen:commands`: writes the published command description (protocol/commands/*.json, docs/commands.md) from the definitions. */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generatedFiles } from './commands-docs.ts';
import { createHost } from './headless/host.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const files = generatedFiles([...createHost().dispatcher.catalog.values()]);

for (const [rel, text] of files) {
  mkdirSync(dirname(`${root}${rel}`), { recursive: true });
  writeFileSync(`${root}${rel}`, text);
}
// A command that no longer exists must not leave its description behind.
const dir = `${root}protocol/commands`;
for (const name of readdirSync(dir)) if (name.endsWith('.json') && !files.has(`protocol/commands/${name}`)) rmSync(`${dir}/${name}`);
console.log(`wrote ${files.size} files (${files.size - 2} commands)`);
