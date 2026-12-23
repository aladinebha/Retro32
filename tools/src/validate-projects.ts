// Validates every examples/*/project.json, the games that only the tests play and the valid fixtures, and checks that invalid fixtures are rejected.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { INVALID_FIXTURE_REASONS as EXPECTED_REASON } from './fixtures.ts';
import { validateProjectText } from './project-validate.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
let failures = 0;
const games = ['examples', 'tests/games'].flatMap((dir) =>
  readdirSync(`${root}${dir}`, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? [`${dir}/${d.name}/project.json`] : [])),
);
const valid = readdirSync(`${root}tests/fixtures/valid-projects`).map((f) => `tests/fixtures/valid-projects/${f}`);
for (const path of [...games, ...valid]) {
  const errors = validateProjectText(readFileSync(`${root}${path}`, 'utf8'));
  if (errors.length) {
    failures++;
    console.log(`FAIL ${path}\n  ${errors.join('\n  ')}`);
  } else console.log(`ok   ${path}`);
}
const invalidDir = `${root}tests/fixtures/invalid-projects`;
for (const f of readdirSync(invalidDir)) {
  const path = `tests/fixtures/invalid-projects/${f}`;
  const errors = validateProjectText(readFileSync(`${invalidDir}/${f}`, 'utf8'));
  const expected = EXPECTED_REASON[f];
  if (expected === undefined) {
    failures++;
    console.log(`FAIL ${path} has no expected rejection reason in validate-projects.ts`);
  } else if (errors.length === 0) {
    failures++;
    console.log(`FAIL ${path} was accepted`);
  } else if (!errors.some((e) => e.includes(expected))) {
    failures++;
    console.log(`FAIL ${path} was rejected for the wrong reason (expected "${expected}"):\n  ${errors.join('\n  ')}`);
  } else console.log(`ok   ${path} rejected: ${errors.find((e) => e.includes(expected))}`);
}
if (failures) {
  console.error(`${failures} project validation failure(s)`);
  process.exit(1);
}
