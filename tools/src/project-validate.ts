/**
 * Project file validation in Node: the JSON Schema (draft 2020-12), compiled with Ajv, plus the semantic checks of
 * `@retro32/protocol/project-validate`, which the editor's page runs too (with a validator Ajv generated at build time).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { findDuplicateKey, ProjectRules, type SchemaCheck, validateProjectTextWith, validateProjectWith } from '@retro32/protocol/project-validate';
import { Ajv2020 } from 'ajv/dist/2020.js';

const schemaPath = fileURLToPath(new URL('../../protocol/project-schema/project.schema.json', import.meta.url));
const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false, discriminator: true });
const validateSchema = ajv.compile(JSON.parse(readFileSync(schemaPath, 'utf8')));

const schemaCheck: SchemaCheck = (data) =>
  validateSchema(data) ? undefined : (validateSchema.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`);

export { findDuplicateKey };

/** Validates a project file's text: JSON syntax, duplicate keys, the schema, then the semantic checks. */
export const validateProjectText = (text: string): string[] => validateProjectTextWith(schemaCheck, text);

/** The same rules for a project that is being worked on: `recheck` looks only at what is new. */
export const projectRules = (): ProjectRules => new ProjectRules(schemaCheck);

/** Validates a parsed project: the schema, then the semantic checks. Returns the problems (none when the project is valid). */
export const validateProject = (data: unknown): string[] => validateProjectWith(schemaCheck, data);
