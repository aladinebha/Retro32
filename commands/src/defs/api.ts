/** Discovery: what commands exist and how to call them. */
import { defineCommand } from '../define.ts';
import { S } from '../dsl.ts';
import { CommandError, RPC_CODES, SCOPES } from '../errors.ts';
import type { Json, JsonObject } from '../json.ts';
import type { CommandDef } from '../types.ts';

export const PROTOCOL = 'retro32-commands/1';

export const CONVENTIONS: readonly string[] = [
  'Every call is a JSON-RPC 2.0 request whose method is the command name and whose params are named. Every result is an object that carries "revision".',
  'A command that changes the project also returns "changed". All changes are all-or-nothing: the whole project is validated, and if it would be invalid nothing happens (VALIDATION_FAILED).',
  'Pass "ifRevision" to a changing command to make it fail with REVISION_CONFLICT if the project is no longer at that revision. Pass "dryRun": true to see what would happen.',
  'Group changes that belong together with commands.batch: one revision, one undo step, validated once at the end.',
  'Entities are identified by scene id and entity id. Entity ids start at 1 within each scene. The number of a deleted entity is not given out again while the project stays loaded; after the project is saved and opened again, the numbers above the highest one that is left can be used again.',
  'Some commands need a person to approve them (CONFIRMATION_REQUIRED). Nothing has happened yet. Tell the person, wait for them to approve in the retro32 host, then repeat the exact call with the "confirmation" id from the error.',
  'Errors name what went wrong and what to do next. The symbolic code is in error.data.code.',
  'Reads are cheap. The project is small enough to read part by part (project.outline, scene.get, entity.get, component.get).',
  'A command that is not in the list does not exist in this version: there is no asset.import (pictures come in with sprite.import, sounds with sound.import), project.export, scene.snapshot or render.* yet. Build the same result with the listed commands (for example entity.get, then entity.create with the same components).',
];

const SUMMARY = S.obj({ name: S.str(), title: S.str(), scope: S.enums(SCOPES), mutates: S.bool(), summary: S.str() });

function summaryOf(d: CommandDef): { [key: string]: Json } {
  const first = d.description.split(/(?<=[.!?])\s/)[0] ?? d.description;
  return { name: d.name, title: d.title, scope: d.scope, mutates: d.mutates, summary: first.slice(0, 200) };
}

export const apiDescribe = defineCommand<{ method?: string; group?: string; full?: boolean }>({
  name: 'api.describe',
  title: 'Describe the commands',
  description:
    'Without parameters: the list of commands you may call (name, scope, one-line summary) with the conventions that apply to all of them. With `method`: the full description of one command, ' +
    'with the JSON Schema of its parameters and result and examples. With `group` (the part before the dot, for example "entity"): the full descriptions of that group. ' +
    'With `full: true`: the full descriptions of every command you may call, in one result (the MCP tool list is built from it).',
  scope: 'read',
  noProject: true,
  params: S.obj({}, { method: S.str({ max: 64 }), group: S.str({ max: 32 }), full: S.bool() }),
  result: S.obj(
    { protocol: S.str() },
    {
      engineVersion: S.str(),
      scopes: S.arr(S.str(), { description: 'The scopes of this session.' }),
      errorCodes: S.free('Symbolic error codes and their JSON-RPC numbers.'),
      conventions: S.arr(S.str()),
      commands: S.arr(SUMMARY),
      command: S.free('One command in full.'),
      commandsInGroup: S.arr(S.free()),
      commandsInFull: S.arr(S.free(), { description: 'With `full`: every command this session may call, in full.' }),
    },
  ),
  handler: (ctx, p): JsonObject => {
    const all = [...ctx.catalog.values()].filter((d) => ctx.session.scopes.has(d.scope));
    const full = (d: CommandDef): { [key: string]: Json } => ({
      name: d.name,
      title: d.title,
      description: d.description,
      scope: d.scope,
      mutates: d.mutates,
      transactional: d.transactional,
      needsApproval: d.confirms,
      worksWithoutProject: d.noProject,
      params: d.params,
      result: d.result,
      examples: d.examples as unknown as Json[],
    });
    if (p.method !== undefined) {
      const d = ctx.catalog.get(p.method);
      if (!d) throw new CommandError('METHOD_NOT_FOUND', `there is no command "${p.method}"; call api.describe without parameters for the list`);
      if (!ctx.session.scopes.has(d.scope))
        throw new CommandError('PERMISSION_DENIED', `this session may not use ${d.name} (it needs the "${d.scope}" scope)`, { required: d.scope });
      return { protocol: PROTOCOL, command: full(d) };
    }
    if (p.group !== undefined) {
      const group = all.filter((d) => d.name.split('.')[0] === p.group);
      if (group.length === 0)
        throw new CommandError(
          'NOT_FOUND',
          `there is no command group "${p.group}"; the groups are: ${[...new Set(all.map((d) => d.name.split('.')[0]))].join(', ')}`,
        );
      return { protocol: PROTOCOL, commandsInGroup: group.map(full) };
    }
    if (p.full === true) return { protocol: PROTOCOL, commandsInFull: all.map(full) };
    return {
      protocol: PROTOCOL,
      ...(ctx.services.engineVersion ? { engineVersion: ctx.services.engineVersion } : {}),
      scopes: [...ctx.session.scopes],
      errorCodes: Object.fromEntries(Object.entries(RPC_CODES)),
      conventions: [...CONVENTIONS],
      commands: all.map(summaryOf),
    };
  },
});
