// Validates every examples/*/project.json and checks that invalid fixtures are rejected.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateProject } from './project-validate.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
let failures = 0;
for (const dir of readdirSync(`${root}examples`, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const path = `examples/${dir.name}/project.json`;
  const errors = validateProject(JSON.parse(readFileSync(`${root}${path}`, 'utf8')));
  if (errors.length) {
    failures++;
    console.log(`FAIL ${path}\n  ${errors.join('\n  ')}`);
  } else console.log(`ok   ${path}`);
}
const invalidDir = `${root}tests/fixtures/invalid-projects`;
for (const f of readdirSync(invalidDir)) {
  const errors = validateProject(JSON.parse(readFileSync(`${invalidDir}/${f}`, 'utf8')));
  if (errors.length === 0) {
    failures++;
    console.log(`FAIL tests/fixtures/invalid-projects/${f} was accepted`);
  } else console.log(`ok   tests/fixtures/invalid-projects/${f} rejected: ${errors[0]}`);
}
if (failures) {
  console.error(`${failures} project validation failure(s)`);
  process.exit(1);
}
