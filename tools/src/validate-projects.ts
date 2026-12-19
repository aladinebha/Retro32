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
/** Each invalid fixture must be rejected for its own defect, not for an unrelated one. */
const EXPECTED_REASON: Record<string, string> = {
  'bad-project-id.json': '/id must match pattern',
  'both-transforms.json': '/scenes/0/entities/0/components must NOT be valid',
  'duplicate-entity-id.json': 'entity id 1 is duplicated',
  'future-version.json': '/schemaVersion must be equal to constant',
  'missing-engine-version.json': "must have required property 'engineVersion'",
  'missing-parent.json': 'has missing parent 9',
  'missing-render2d.json': "must have required property 'render2d'",
  'parent-cycle.json': 'is part of a parent cycle',
  'unknown-component.json': '/scenes/0/entities/0/components must NOT have additional properties',
  'unknown-start-scene.json': 'entryScene "other" does not exist',
};
const invalidDir = `${root}tests/fixtures/invalid-projects`;
for (const f of readdirSync(invalidDir)) {
  const path = `tests/fixtures/invalid-projects/${f}`;
  const errors = validateProject(JSON.parse(readFileSync(`${invalidDir}/${f}`, 'utf8')));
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
