// Prints a human-readable dump of a frame packet file: pnpm dump <file.bin>
import { readFileSync } from 'node:fs';
import { dumpPacket } from '@retro32/protocol';

const file = process.argv[2];
if (!file) {
  console.error('usage: pnpm dump <packet.bin>');
  process.exit(2);
}
const raw = readFileSync(file);
const bytes = new Uint8Array(new ArrayBuffer(raw.byteLength));
bytes.set(raw);
process.stdout.write(dumpPacket(bytes));
