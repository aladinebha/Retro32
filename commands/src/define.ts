/** Builds a command from its specification: settles the flags and completes the schemas. */
import { CONFIRMATION_PARAM, MUTATION_PARAMS, S } from './dsl.ts';
import { isObject, type Json, type JsonObject } from './json.ts';
import { assertSupported, type Schema } from './schema.ts';
import type { CommandDef, CommandSpec } from './types.ts';

const NAME = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,2}$/;

function objectSchema(schema: Schema, what: string): { properties: Record<string, Json>; required: string[] } {
  if (schema.type !== 'object') throw new Error(`${what}: the schema must be an object schema`);
  const properties = isObject(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
  return { properties, required };
}

/** Checks a specification and returns the command the dispatcher runs. Throws on a mistake in the definition itself. */
export function defineCommand<P = JsonObject>(spec: CommandSpec<P>): CommandDef {
  if (!NAME.test(spec.name)) throw new Error(`"${spec.name}" is not a command name (group.action, lower camel case)`);
  const transactional = spec.transactional ?? false;
  const mutates = spec.mutates ?? transactional;
  if (transactional && !mutates) throw new Error(`${spec.name}: a transactional command mutates`);
  if (transactional && spec.scope !== 'edit') throw new Error(`${spec.name}: a transactional command needs the edit scope`);
  if (mutates && spec.scope === 'read') throw new Error(`${spec.name}: a command that mutates needs more than the read scope`);
  if (spec.params.additionalProperties !== undefined && spec.params.additionalProperties !== false) {
    throw new Error(`${spec.name}: parameters do not take additional properties`);
  }

  const p = objectSchema(spec.params, `${spec.name} params`);
  const extra: Record<string, Schema> = {
    ...(mutates ? { ifRevision: MUTATION_PARAMS.ifRevision as Schema } : {}),
    ...(transactional ? { dryRun: MUTATION_PARAMS.dryRun as Schema } : {}),
    ...(spec.confirms ? CONFIRMATION_PARAM : {}),
  };
  for (const k of Object.keys(extra)) if (k in p.properties) throw new Error(`${spec.name}: "${k}" is added by the dispatcher`);
  const params: Schema = {
    ...spec.params,
    type: 'object',
    properties: { ...p.properties, ...extra } as Json,
    ...(p.required.length > 0 ? { required: p.required } : {}),
    additionalProperties: false,
  };

  const r = objectSchema(spec.result, `${spec.name} result`);
  const added: Record<string, Json> = { revision: S.int(0, Number.MAX_SAFE_INTEGER, 'The revision of the project when the command finished.') };
  if (mutates) added.changed = S.bool('True if the command made a new revision; false if it changed nothing.');
  if (transactional) {
    added.dryRun = S.bool('Present and true when the call was a dry run: nothing was changed and the other fields tell what would happen.');
    added.wouldChange = S.bool('Dry run only: true if a real call would make a new revision.');
    added.changes = S.arr(S.obj({ place: S.str(), path: S.str() }, { before: S.str(), after: S.str() }), {
      description:
        'Dry run only: every place that would be different, with what is there now (`before`, left out for something new) and what would be there (`after`, left out for something removed). ' +
        '`place` is for people, `path` is a JSON Pointer or the path of a file; values are JSON text, long ones are cut and say by how much.',
    });
    added.moreChanges = S.int(1, undefined, 'Dry run only: how many more places would be different than the ones listed.');
    added.issues = S.arr(S.str(), {
      description: 'Dry run only: the problems the project would have; when there are any, a real call fails with VALIDATION_FAILED.',
    });
    added.needsConfirmation = S.arr(S.str(), { description: 'Dry run only: what a person would have to approve before a real call.' });
  }
  for (const k of Object.keys(added)) if (k in r.properties) throw new Error(`${spec.name}: "${k}" is added to every result`);
  const result: Schema = {
    ...spec.result,
    type: 'object',
    properties: { ...r.properties, ...added } as Json,
    required: [...r.required, 'revision', ...(mutates ? ['changed'] : [])],
  };
  assertSupported(params, `${spec.name}.params`);
  assertSupported(result, `${spec.name}.result`);

  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    scope: spec.scope,
    mutates,
    transactional,
    confirms: spec.confirms ?? false,
    noProject: spec.noProject ?? false,
    params,
    result,
    examples: spec.examples ?? [],
    handler: spec.handler as CommandDef['handler'],
  };
}
