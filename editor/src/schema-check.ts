/** The project rules as the page checks them: the schema validator Ajv generated at build time, in the shape the command layer's rules want. */

import validate from 'virtual:project-schema-validator';
import type { SchemaCheck } from '@retro32/protocol/project-validate';

export const schemaCheck: SchemaCheck = (data) =>
  validate(data) ? undefined : (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`);
