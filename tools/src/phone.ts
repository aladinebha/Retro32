/**
 * Shows a folder of web pages to the other devices of the same home network, so that a published game can be tried on a phone before it goes anywhere:
 *
 *   node tools/src/phone.ts <folder>
 *
 * Whoever is in the same network can open what is in this folder while this runs, and nothing else. It answers questions for files and takes nothing.
 */
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { staticHandler } from './static-server.ts';

const folder = resolve(process.argv[2] ?? '.');
if (!existsSync(`${folder}/index.html`)) {
  console.error(`There is no index.html in ${folder}. Give the folder of an unpacked game: node tools/src/phone.ts <folder>`);
  process.exit(2);
}
const port = Number(process.env.PORT ?? 8040);
const addresses = Object.values(networkInterfaces()).flatMap((all) => (all ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address));
const server = createServer(staticHandler(folder, () => ({ 'x-content-type-options': 'nosniff' })));
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Is this running already? Else set PORT to another number.` : e.message);
  process.exit(1);
});
server.listen(port, () => {
  console.log(`On this computer:  http://127.0.0.1:${port}/`);
  for (const a of addresses) console.log(`On a phone in the same Wi-Fi:  http://${a}:${port}/`);
  console.log('If the phone finds nothing: let Node.js through the firewall for private networks when Windows asks. Close this window to stop.');
});
