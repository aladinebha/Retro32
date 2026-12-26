import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Confirmations } from './confirmations.ts';
import { defineCommand } from './define.ts';
import { type AuditRecord, Dispatcher, makeSession } from './dispatcher.ts';
import { Document } from './document.ts';
import { S } from './dsl.ts';
import { CommandError } from './errors.ts';
import type { JsonObject, RJson, RObject } from './json.ts';
import type { CommandDef } from './types.ts';

const rules = {
  validate(project: RObject): string[] {
    const issues: string[] = [];
    if (typeof project.name !== 'string' || project.name === '') issues.push('/name: must be a non-empty string');
    if (!Array.isArray(project.items)) issues.push('/items: must be an array');
    return issues;
  },
};

interface Rig {
  doc: Document;
  confirmations: Confirmations;
  dispatcher: Dispatcher;
  audit: AuditRecord[];
  prompts: string[];
  side: string[];
  clock: { now: number };
  call(method: string, params?: unknown, session?: ReturnType<typeof makeSession>): Promise<JsonObject>;
  fail(method: string, params?: unknown, session?: ReturnType<typeof makeSession>): Promise<CommandError>;
}

const editor = makeSession('s1', ['edit']);
const reader = makeSession('s2', ['read']);

function rig(extra: CommandDef[] = [], opts: { rate?: { perSecond: number; burst: number }; maxResultChars?: number } = {}): Rig {
  const clock = { now: 1_000_000 };
  const audit: AuditRecord[] = [];
  const prompts: string[] = [];
  const side: string[] = [];
  const doc = new Document({ now: () => clock.now, rules });
  doc.load({ name: 'P', items: [] }, new Map(), { method: 'test', summary: 'start' });
  const confirmations = new Confirmations({ now: () => clock.now, onRequest: (p) => prompts.push(p.summary) });

  const commands: CommandDef[] = [
    defineCommand({
      name: 'test.get',
      title: 'Get',
      description: 'Reads the project name and items.',
      scope: 'read',
      params: S.obj({}, { path: S.str() }),
      result: S.obj({ name: S.str(), items: S.arr(S.any()) }),
      handler: (ctx) => ({ name: ctx.project.name as string, items: [...(ctx.project.items as RJson[])] as never }),
    }),
    defineCommand<{ name: string }>({
      name: 'test.rename',
      title: 'Rename',
      description: 'Renames the project.',
      scope: 'edit',
      transactional: true,
      params: S.obj({ name: S.str() }),
      result: S.obj({ was: S.str() }),
      handler: (ctx, p) => {
        const was = ctx.project.name as string;
        ctx.tx?.set('/name', p.name);
        ctx.describe(`rename to ${p.name}`);
        return { was };
      },
    }),
    defineCommand<{ item: string; failAfter?: boolean }>({
      name: 'test.add',
      title: 'Add an item',
      description: 'Adds an item, optionally failing after the change.',
      scope: 'edit',
      transactional: true,
      params: S.obj({ item: S.str() }, { failAfter: S.bool() }),
      result: S.obj({ index: S.int(0) }),
      handler: (ctx, p) => {
        const index = ctx.tx?.insert('/items/-', p.item) ?? -1;
        if (p.failAfter) throw new CommandError('INVALID_STATE', 'failed on purpose');
        return { index };
      },
    }),
    defineCommand({
      name: 'test.clear',
      title: 'Clear items',
      description: 'Removes every item (needs approval).',
      scope: 'edit',
      transactional: true,
      confirms: true,
      params: S.obj({}),
      result: S.obj({ removed: S.int(0) }),
      handler: (ctx) => {
        const n = (ctx.project.items as RJson[]).length;
        ctx.requireConfirmation(`remove all ${n} items`);
        ctx.tx?.set('/items', []);
        return { removed: n };
      },
    }),
    defineCommand({
      name: 'test.break',
      title: 'Break the name',
      description: 'Makes the project invalid.',
      scope: 'edit',
      transactional: true,
      params: S.obj({}),
      result: S.obj({}),
      handler: (ctx) => {
        ctx.tx?.set('/name', '');
        return {};
      },
    }),
    defineCommand<{ what: string }>({
      name: 'test.wipe',
      title: 'Wipe outside',
      description: 'Does something outside the project that cannot be undone.',
      scope: 'edit',
      mutates: true,
      confirms: true,
      params: S.obj({ what: S.str() }),
      result: S.obj({ done: S.bool() }),
      handler: (ctx, p) => {
        ctx.requireConfirmation(`wipe ${p.what}`);
        side.push(`wiped ${p.what}`);
        return { done: true };
      },
    }),
    defineCommand({
      name: 'test.run',
      title: 'Run something',
      description: 'Needs the run scope.',
      scope: 'run',
      params: S.obj({}),
      result: S.obj({ ran: S.bool() }),
      handler: () => ({ ran: true }),
    }),
    defineCommand({
      name: 'test.big',
      title: 'Big result',
      description: 'Returns a lot.',
      scope: 'read',
      params: S.obj({}),
      result: S.obj({ text: S.str() }),
      handler: () => ({ text: 'x'.repeat(5000) }),
    }),
    defineCommand({
      name: 'test.liar',
      title: 'Wrong result',
      description: 'Returns something that is not what its schema says.',
      scope: 'read',
      params: S.obj({}),
      result: S.obj({ n: S.int(0) }),
      handler: () => ({ n: 'not a number' }),
    }),
    defineCommand({
      name: 'test.crash',
      title: 'Crash',
      description: 'Throws a plain error.',
      scope: 'read',
      params: S.obj({}),
      result: S.obj({}),
      handler: () => {
        throw new Error('boom with /secret/path');
      },
    }),
    defineCommand<{ ms: number; tag: string }>({
      name: 'test.slow',
      title: 'Slow',
      description: 'Waits, then notes that it ran.',
      scope: 'read',
      params: S.obj({ ms: S.int(0, 1000), tag: S.str() }),
      result: S.obj({}),
      handler: async (_ctx, p) => {
        side.push(`start ${p.tag}`);
        await new Promise((r) => setTimeout(r, p.ms));
        side.push(`end ${p.tag}`);
        return {};
      },
    }),
    defineCommand({
      name: 'test.noProject',
      title: 'No project needed',
      description: 'Works without a project.',
      scope: 'read',
      noProject: true,
      params: S.obj({}),
      result: S.obj({ open: S.bool() }),
      handler: (ctx) => ({ open: ctx.doc.isOpen }),
    }),
    ...extra,
  ];
  const dispatcher = new Dispatcher({
    doc,
    confirmations,
    services: { now: () => clock.now },
    commands,
    audit: (r) => audit.push(r),
    validateResults: true,
    ...opts,
  });
  const call = (method: string, params: unknown = {}, session = editor) => dispatcher.execute(method, params, session);
  const fail = async (method: string, params: unknown = {}, session = editor): Promise<CommandError> => {
    try {
      await dispatcher.execute(method, params, session);
    } catch (e) {
      assert.ok(e instanceof CommandError, `expected a CommandError, got ${String(e)}`);
      return e;
    }
    assert.fail(`${method} should have failed`);
  };
  return { doc, confirmations, dispatcher, audit, prompts, side, clock, call, fail };
}

test('a read returns its result with the revision; unknown commands and parameters are refused with a pointer to the fix', async () => {
  const r = rig();
  const res = await r.call('test.get');
  assert.deepEqual(res, { name: 'P', items: [], revision: r.doc.revision });
  const unknown = await r.fail('test.nothing');
  assert.equal(unknown.code, 'METHOD_NOT_FOUND');
  assert.match(unknown.message, /api\.describe/);
  const extra = await r.fail('test.get', { path: 'x', bogus: 1 });
  assert.equal(extra.code, 'INVALID_PARAMS');
  assert.match(extra.message, /bogus/);
  assert.match(extra.message, /api\.describe/);
  const wrong = await r.fail('test.rename', { name: 5 });
  assert.equal(wrong.code, 'INVALID_PARAMS');
  assert.deepEqual(((wrong.data as { issues: { path: string }[] }).issues[0] as { path: string }).path, '/name');
  assert.equal((await r.fail('test.noProject', [])).code, 'INVALID_PARAMS');
});

test('scopes are checked first: read cannot edit, edit includes read, run is its own scope', async () => {
  const r = rig();
  const denied = await r.fail('test.rename', { name: 'X' }, reader);
  assert.equal(denied.code, 'PERMISSION_DENIED');
  assert.deepEqual(denied.data, { required: 'edit', granted: ['read'] });
  assert.equal(r.doc.project.name, 'P');
  await r.call('test.get', {}, editor);
  assert.equal((await r.fail('test.run', {}, editor)).code, 'PERMISSION_DENIED');
  await r.call('test.run', {}, makeSession('s3', ['run']));
  assert.equal((await r.fail('test.get', {}, makeSession('none', []))).code, 'PERMISSION_DENIED');
  assert.equal(r.audit.at(-1)?.code, 'PERMISSION_DENIED');
});

test('a change makes one revision, reports changed, and ifRevision protects against stale writers', async () => {
  const r = rig();
  const rev = r.doc.revision;
  const res = await r.call('test.rename', { name: 'Q', ifRevision: rev });
  assert.equal(res.changed, true);
  assert.equal(res.was, 'P');
  assert.equal(res.revision, r.doc.revision);
  assert.ok((res.revision as number) > rev);
  const conflict = await r.fail('test.rename', { name: 'R', ifRevision: rev });
  assert.equal(conflict.code, 'REVISION_CONFLICT');
  assert.equal((conflict.data as { revision: number }).revision, r.doc.revision);
  assert.equal(r.doc.project.name, 'Q');
  const same = await r.call('test.rename', { name: 'Q' });
  assert.equal(same.changed, false, 'setting what is already there is not a change');
  assert.equal(same.revision, res.revision);
  assert.equal((await r.fail('test.rename', { name: 'R', ifRevision: -1 })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('test.rename', { name: 'R', ifRevision: '3' })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('test.get', { ifRevision: 1 })).code, 'INVALID_PARAMS', 'reads take no ifRevision');
});

test('a command that fails halfway, or leaves the project invalid, changes nothing', async () => {
  const r = rig();
  const rev = r.doc.revision;
  const half = await r.fail('test.add', { item: 'a', failAfter: true });
  assert.equal(half.code, 'INVALID_STATE');
  assert.deepEqual(r.doc.project.items, []);
  assert.equal(r.doc.revision, rev);
  const invalid = await r.fail('test.break');
  assert.equal(invalid.code, 'VALIDATION_FAILED');
  assert.equal(r.doc.project.name, 'P');
  assert.equal(r.doc.revision, rev);
  await r.call('test.add', { item: 'ok' });
  assert.deepEqual(r.doc.project.items, ['ok']);
});

test('dryRun says what would happen and changes nothing', async () => {
  const r = rig();
  const rev = r.doc.revision;
  const ok = await r.call('test.add', { item: 'a', dryRun: true });
  assert.equal(ok.dryRun, true);
  assert.equal(ok.wouldChange, true);
  assert.equal(ok.changed, false);
  assert.equal(ok.index, 0);
  assert.deepEqual(ok.changes, [{ place: 'items', path: '/items', before: '[]', after: '["a"]' }], 'what is there, and what would be there');
  assert.equal(r.doc.revision, rev);
  const bad = await r.call('test.break', { dryRun: true });
  assert.deepEqual(bad.issues, ['/name: must be a non-empty string']);
  assert.equal(bad.wouldChange, true);
  const nothing = await r.call('test.rename', { name: 'P', dryRun: true });
  assert.equal(nothing.wouldChange, false);
  const clear = await r.call('test.clear', { dryRun: true });
  assert.deepEqual(clear.needsConfirmation, ['remove all 0 items']);
  assert.deepEqual(r.prompts, [], 'a dry run does not bother a person');
});

test('what needs a person is held back until one approves exactly this call', async () => {
  const r = rig();
  await r.call('test.add', { item: 'a' });
  await r.call('test.add', { item: 'b' });
  const first = await r.fail('test.clear');
  assert.equal(first.code, 'CONFIRMATION_REQUIRED');
  assert.deepEqual(r.doc.project.items, ['a', 'b'], 'nothing happened yet');
  const conf = (first.data as { confirmation: { id: string; summary: string } }).confirmation;
  assert.equal(conf.summary, 'remove all 2 items');
  assert.deepEqual(r.prompts, ['remove all 2 items']);
  assert.match(first.message, new RegExp(conf.id));

  // asking again does not make a second prompt
  const again = await r.fail('test.clear');
  assert.equal((again.data as { confirmation: { id: string } }).confirmation.id, conf.id);
  assert.equal(r.prompts.length, 1);

  // repeating the call with the id before a person approved is not enough
  const early = await r.fail('test.clear', { confirmation: conf.id });
  assert.equal(early.code, 'CONFIRMATION_REQUIRED');
  assert.match(early.message, /not approved yet/);
  assert.deepEqual(r.doc.project.items, ['a', 'b']);

  assert.equal(r.confirmations.decide(conf.id, true), true);

  // another session, other parameters, or another revision cannot use it
  assert.equal((await r.fail('test.clear', { confirmation: conf.id }, makeSession('other', ['edit']))).code, 'CONFIRMATION_REQUIRED');
  assert.match((await r.fail('test.clear', { confirmation: conf.id, dryRun: false }, makeSession('other', ['edit']))).message, /for a different call/);
  await r.call('test.add', { item: 'c' }); // the project changed, so this is not the call that was approved
  const stale = await r.fail('test.clear', { confirmation: conf.id });
  assert.match(stale.message, /for a different call/);
  assert.deepEqual(r.doc.project.items, ['a', 'b', 'c']);

  // a fresh request for the new state, approved, goes through once
  const second = await r.fail('test.clear');
  const id2 = (second.data as { confirmation: { id: string } }).confirmation.id;
  assert.notEqual(id2, conf.id);
  r.confirmations.decide(id2, true);
  const done = await r.call('test.clear', { confirmation: id2 });
  assert.equal(done.removed, 3);
  assert.deepEqual(r.doc.project.items, []);
  await r.call('test.add', { item: 'z' });
  const reuse = await r.fail('test.clear', { confirmation: id2 });
  assert.match(reuse.message, /different call|used/);
  assert.deepEqual(r.doc.project.items, ['z']);
});

test('a refused or expired confirmation does not run the call', async () => {
  const r = rig();
  await r.call('test.add', { item: 'a' });
  const e1 = await r.fail('test.clear');
  const id1 = (e1.data as { confirmation: { id: string } }).confirmation.id;
  r.confirmations.decide(id1, false);
  const denied = await r.fail('test.clear', { confirmation: id1 });
  assert.match(denied.message, /denied/);
  assert.deepEqual(r.doc.project.items, ['a']);
  // asking again for the same thing is not a second question to the person: it hears the answer it already gave
  const prompts = r.prompts.length;
  const again = await r.fail('test.clear');
  assert.equal((again.data as { confirmation: { id: string; state: string } }).confirmation.id, id1);
  assert.equal((again.data as { confirmation: { state: string } }).confirmation.state, 'denied');
  assert.match(again.message, /a person denied this request.*Do not ask again/);
  assert.equal(r.prompts.length, prompts);
  r.clock.now += 61_000;

  const e2 = await r.fail('test.clear');
  const id2 = (e2.data as { confirmation: { id: string } }).confirmation.id;
  assert.notEqual(id2, id1, 'after the denial has run out a new request can be made');
  r.confirmations.decide(id2, true);
  const unnamed = await r.fail('test.clear');
  assert.match(unnamed.message, /approved this \(c-[0-9a-f]+\) but the call did not name it/);
  r.clock.now += 61_000;
  const expired = await r.fail('test.clear', { confirmation: id2 });
  assert.match(expired.message, /expired/);
  assert.deepEqual(r.doc.project.items, ['a']);
  assert.equal(r.confirmations.decide(id2, true), false, 'an expired request cannot be approved late');
});

test('a command with effects outside the project does nothing before approval', async () => {
  const r = rig();
  const e = await r.fail('test.wipe', { what: 'disk' });
  assert.equal(e.code, 'CONFIRMATION_REQUIRED');
  assert.deepEqual(r.side, []);
  const id = (e.data as { confirmation: { id: string } }).confirmation.id;
  r.confirmations.decide(id, true);
  const bad = await r.fail('test.wipe', { what: 'other', confirmation: id });
  assert.match(bad.message, /different call/);
  assert.deepEqual(r.side, []);
  const ok = await r.call('test.wipe', { what: 'disk', confirmation: id });
  assert.equal(ok.done, true);
  assert.deepEqual(r.side, ['wiped disk']);
  assert.equal((await r.fail('test.wipe', { what: 'disk', confirmation: id })).code, 'CONFIRMATION_REQUIRED');
  assert.deepEqual(r.side, ['wiped disk'], 'an approval is used once');
});

test('a batch is one change: applied together, undone together, validated once', async () => {
  const r = rig();
  const rev = r.doc.revision;
  const res = await r.call('commands.batch', {
    commands: [
      { method: 'test.add', params: { item: 'a' } },
      { method: 'test.add', params: { item: 'b' } },
      { method: 'test.get' },
      { method: 'test.rename', params: { name: 'Batch' } },
    ],
  });
  assert.equal(res.count, 4);
  assert.equal(res.changed, true);
  const results = res.results as JsonObject[];
  assert.deepEqual(results[2], { name: 'P', items: ['a', 'b'] }, 'a command in a batch sees the ones before it');
  assert.equal(res.revision, r.doc.revision);
  assert.equal(r.doc.revision, rev + 1, 'one revision for the whole batch');
  assert.equal(r.doc.undoDepth, 1);
  r.doc.undo(1, { method: 'u', summary: 'u' });
  assert.deepEqual(r.doc.project, { name: 'P', items: [] });
});

test('a batch that fails anywhere applies nothing and says which command failed', async () => {
  const r = rig();
  const rev = r.doc.revision;
  const e = await r.fail('commands.batch', {
    commands: [
      { method: 'test.add', params: { item: 'a' } },
      { method: 'test.add', params: { item: 'b', failAfter: true } },
      { method: 'test.add', params: { item: 'c' } },
    ],
  });
  assert.equal(e.code, 'INVALID_STATE');
  assert.equal((e.data as { index: number }).index, 1);
  assert.match(e.message, /command 2 of 3 \(test\.add\) failed, so none of the batch was applied/);
  assert.deepEqual(r.doc.project.items, []);
  assert.equal(r.doc.revision, rev);

  const invalidEnd = await r.fail('commands.batch', { commands: [{ method: 'test.add', params: { item: 'a' } }, { method: 'test.break' }] });
  assert.equal(invalidEnd.code, 'VALIDATION_FAILED');
  assert.deepEqual(r.doc.project.items, []);

  // a command can be invalid in the middle of a batch as long as the end is valid
  await r.call('commands.batch', { commands: [{ method: 'test.break' }, { method: 'test.rename', params: { name: 'Mended' } }] });
  assert.equal(r.doc.project.name, 'Mended');
});

test("what a batch may hold: no batch, nothing outside the project, no ifRevision or confirmation of its own, and the caller's scopes still apply", async () => {
  const r = rig();
  const cases: [unknown, RegExp][] = [
    [{ commands: [{ method: 'commands.batch', params: { commands: [{ method: 'test.get' }] } }] }, /cannot contain a batch/],
    [{ commands: [{ method: 'test.wipe', params: { what: 'x' } }] }, /cannot be part of a batch/],
    [{ commands: [{ method: 'test.run' }] }, /cannot be part of a batch/],
    [{ commands: [{ method: 'test.add', params: { item: 'a', ifRevision: 1 } }] }, /belongs on the batch/],
    [{ commands: [{ method: 'test.add', params: { item: 'a', dryRun: true } }] }, /belongs on the batch/],
    [{ commands: [{ method: 'test.nothing' }] }, /no command/],
  ];
  const power = makeSession('p', ['edit', 'run']);
  for (const [params, pattern] of cases) assert.match((await r.fail('commands.batch', params, power)).message, pattern);
  assert.match(
    (await r.fail('commands.batch', { commands: [{ method: 'test.run' }] })).message,
    /may not use test\.run/,
    'the scope of every command inside counts',
  );
  assert.equal((await r.fail('commands.batch', { commands: [] })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('commands.batch', { commands: Array.from({ length: 201 }, () => ({ method: 'test.get' })) })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('commands.batch', { commands: [{ method: 'test.add', params: { item: 'a' } }] }, reader)).code, 'PERMISSION_DENIED');
  // dry run and ifRevision of the batch itself
  const dry = await r.call('commands.batch', { commands: [{ method: 'test.add', params: { item: 'a' } }], dryRun: true });
  assert.equal(dry.wouldChange, true);
  assert.deepEqual(r.doc.project.items, []);
  assert.equal((await r.fail('commands.batch', { commands: [{ method: 'test.get' }], ifRevision: 0 })).code, 'REVISION_CONFLICT');
});

test('a batch with several things that need approval shows all of them to the person, once', async () => {
  const r = rig();
  await r.call('test.add', { item: 'a' });
  const batch = { commands: [{ method: 'test.clear' }, { method: 'test.add', params: { item: 'b' } }, { method: 'test.clear' }] };
  const e = await r.fail('commands.batch', batch);
  assert.equal(e.code, 'CONFIRMATION_REQUIRED');
  const conf = (e.data as { confirmation: { id: string; summary: string } }).confirmation;
  assert.equal(conf.summary, 'remove all 1 items; remove all 1 items');
  assert.deepEqual(r.doc.project.items, ['a']);
  r.confirmations.decide(conf.id, true);
  // a different batch cannot ride on the approval
  const other = await r.fail('commands.batch', { commands: [{ method: 'test.clear' }, { method: 'test.add', params: { item: 'c' } }], confirmation: conf.id });
  assert.match(other.message, /different call/);
  const ok = await r.call('commands.batch', { ...batch, confirmation: conf.id });
  assert.equal(ok.changed, true);
  assert.deepEqual(r.doc.project.items, [], 'cleared, "b" added, cleared again');
});

test('commands run one at a time, in the order they arrive', async () => {
  const r = rig();
  const slow = r.call('test.slow', { ms: 40, tag: 'one' });
  const quick = r.call('test.slow', { ms: 0, tag: 'two' });
  const rename = r.call('test.rename', { name: 'After' });
  await Promise.all([slow, quick, rename]);
  assert.deepEqual(r.side, ['start one', 'end one', 'start two', 'end two']);
  assert.equal(r.doc.project.name, 'After');
});

test('a command that needs a project says so when there is none, and the others still work', async () => {
  const r = rig();
  const empty = new Document({ now: () => 1, rules });
  const d = new Dispatcher({
    doc: empty,
    confirmations: r.confirmations,
    services: { now: () => 1 },
    commands: [...r.dispatcher.catalog.values()].filter((c) => c.name !== 'commands.batch'),
  });
  assert.equal((await d.execute('test.noProject', {}, editor)).open, false);
  await assert.rejects(d.execute('test.get', {}, editor), (e: CommandError) => e.code === 'INVALID_STATE' && /project\.open/.test(e.message));
});

test('results: always an object with the revision; too large a read is refused; a result that breaks its schema is a bug that is reported', async () => {
  const r = rig([], { maxResultChars: 1000 });
  const big = await r.fail('test.big');
  assert.equal(big.code, 'LIMIT_EXCEEDED');
  assert.match(big.message, /ask for less/);
  const liar = await r.fail('test.liar');
  assert.equal(liar.code, 'INTERNAL');
  assert.match(liar.message, /does not match its schema/);
  const crash = await r.fail('test.crash');
  assert.equal(crash.code, 'INTERNAL');
  assert.match(crash.message, /boom/);
});

test('a command that takes a file takes a large one, alone and in a batch; every other text stays short', async () => {
  const takes = defineCommand({
    name: 'test.file',
    title: 'Take a file',
    description: 'Takes a file as text.',
    scope: 'edit',
    transactional: true,
    params: S.obj({ data: S.str({ max: 3_000_000 }) }, { note: S.str() }),
    result: S.obj({ size: S.int() }),
    handler: (ctx, p) => {
      ctx.describe('Take a file');
      return { size: (p.data as string).length };
    },
  });
  const r = rig([takes]);
  const data = 'A'.repeat(2_900_000);
  assert.equal((await r.call('test.file', { data })).size, data.length);
  const batch = await r.call('commands.batch', { commands: [{ method: 'test.file', params: { data } }] });
  assert.equal((batch.results as { size: number }[]).length, 1);
  assert.match((await r.fail('test.file', { data: `${data}${'A'.repeat(100_001)}` })).message, /more than 3000000 characters/);
  // What is no file is as short as ever, also when it is wrapped in a batch.
  const long = 'A'.repeat(1_100_000);
  assert.match((await r.fail('test.rename', { name: long })).message, /more than 1048576 characters/);
  assert.match((await r.fail('commands.batch', { commands: [{ method: 'test.rename', params: { name: long } }] })).message, /more than 1048576 characters/);
});

test('a result too large for a change that was made says the change was made', async () => {
  const wide = defineCommand({
    name: 'test.wide',
    title: 'Wide change',
    description: 'Changes something and returns a lot.',
    scope: 'edit',
    transactional: true,
    params: S.obj({}),
    result: S.obj({ text: S.str() }),
    handler: (ctx) => {
      ctx.tx?.set('/name', 'Wide');
      return { text: 'x'.repeat(5000) };
    },
  });
  const r = rig([wide], { maxResultChars: 1000 });
  const res = await r.call('test.wide');
  assert.equal(res.resultOmitted, true);
  assert.equal(res.changed, true);
  assert.equal(r.doc.project.name, 'Wide');
});

test('the audit log has one record per call, with hashes and no content', async () => {
  const r = rig();
  await r.call('test.rename', { name: 'A secret title' });
  await r.fail('test.rename', { name: 'x' }, reader);
  await r.fail('test.add', { item: 'hello', failAfter: true });
  assert.equal(r.audit.length, 3);
  const [ok, denied, failed] = r.audit as [AuditRecord, AuditRecord, AuditRecord];
  assert.equal(ok.ok, true);
  assert.equal(ok.mutates, true);
  assert.equal(ok.revisionAfter, ok.revisionBefore + 1);
  assert.equal(ok.session, 's1');
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'PERMISSION_DENIED');
  assert.equal(failed.code, 'INVALID_STATE');
  assert.equal(failed.revisionAfter, failed.revisionBefore);
  for (const rec of r.audit) {
    assert.match(rec.paramsHash, /^[0-9a-f]{16}$/);
    assert.doesNotMatch(JSON.stringify(rec), /secret|hello/);
  }
  assert.notEqual(ok.paramsHash, denied.paramsHash);
});

test('a session that sends too much is slowed down, others are not', async () => {
  const r = rig([], { rate: { perSecond: 10, burst: 5 } });
  const many = await Promise.allSettled(Array.from({ length: 8 }, () => r.call('test.get')));
  const refused = many.filter((m) => m.status === 'rejected');
  assert.equal(refused.length, 3);
  const err = (refused[0] as PromiseRejectedResult).reason as CommandError;
  assert.equal(err.code, 'LIMIT_EXCEEDED');
  assert.ok((err.data as { retryAfterMs: number }).retryAfterMs > 0);
  await r.call('test.get', {}, reader);
  r.clock.now += 1000;
  await r.call('test.get');
});

test('JSON-RPC: results, errors with the code in data, notifications that are not run, and malformed requests', async () => {
  const r = rig();
  const ok = await r.dispatcher.handle({ jsonrpc: '2.0', id: 7, method: 'test.rename', params: { name: 'Rpc' } }, editor);
  assert.ok(ok && 'result' in ok);
  assert.equal(ok.id, 7);
  assert.equal(ok.result.changed, true);
  const bad = await r.dispatcher.handle({ jsonrpc: '2.0', id: 'a', method: 'test.rename', params: { name: 'x' } }, reader);
  assert.ok(bad && 'error' in bad);
  assert.equal(bad.error.code, -32001);
  assert.equal(bad.error.data?.code, 'PERMISSION_DENIED');
  assert.equal(await r.dispatcher.handle({ jsonrpc: '2.0', method: 'test.rename', params: { name: 'Quiet' } }, editor), undefined);
  assert.equal(r.doc.project.name, 'Rpc', 'a notification is not run');
  const noParams = await r.dispatcher.handle({ jsonrpc: '2.0', id: 1, method: 'test.get' }, editor);
  assert.ok(noParams && 'result' in noParams);
  const cases: [unknown, number][] = [
    [[{ jsonrpc: '2.0', id: 1, method: 'test.get' }], -32600],
    [{ id: 1, method: 'test.get' }, -32600],
    [{ jsonrpc: '2.0', id: 1 }, -32600],
    [{ jsonrpc: '2.0', id: { a: 1 }, method: 'test.get' }, -32600],
    [{ jsonrpc: '2.0', id: 1.5, method: 'test.get' }, -32600],
    [{ jsonrpc: '2.0', id: 'x'.repeat(200), method: 'test.get' }, -32600],
    [{ jsonrpc: '2.0', id: 1, method: 'test.get', params: [1] }, -32602],
    [{ jsonrpc: '2.0', id: 1, method: 'nope' }, -32601],
    [{ jsonrpc: '2.0', id: 1, method: 'test.rename', params: { name: 'x', ifRevision: 0 } }, -32003],
    ['text', -32600],
    [null, -32600],
  ];
  for (const [msg, code] of cases) {
    const res = await r.dispatcher.handle(msg, editor);
    assert.ok(res && 'error' in res, JSON.stringify(msg));
    assert.equal(res.error.code, code, JSON.stringify(msg));
  }
});

test('hostile parameters never reach a handler', async () => {
  const r = rig();
  const text = '{"name":"x","__proto__":{"polluted":true}}';
  assert.equal((await r.fail('test.rename', JSON.parse(text))).code, 'INVALID_PARAMS');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal((await r.fail('test.rename', JSON.parse('{"name":"x","constructor":{"prototype":{"p":1}}}'))).code, 'INVALID_PARAMS');
  const deep: Record<string, unknown> = {};
  let cur = deep;
  for (let i = 0; i < 100; i++) {
    const next: Record<string, unknown> = {};
    cur.a = next;
    cur = next;
  }
  assert.equal((await r.fail('commands.batch', { commands: [{ method: 'test.get', params: deep }] })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('test.rename', { name: 'x'.repeat(3_000_000) })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('test.rename', { name: Number.NaN })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('test.rename', { name: undefined })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('test.rename', { name: () => 1 })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('test.rename', Object.create({ name: 'inherited' }))).code, 'INVALID_PARAMS');
  assert.equal(r.doc.project.name, 'P');
});

test('one session cannot bury the person in requests: three wait at a time, the rest are denied at once and never shown', async () => {
  const r = rig();
  for (const what of ['a', 'b', 'c']) assert.equal((await r.fail('test.wipe', { what })).code, 'CONFIRMATION_REQUIRED');
  assert.deepEqual(r.prompts, ['wipe a', 'wipe b', 'wipe c']);

  const fourth = await r.fail('test.wipe', { what: 'd' });
  assert.equal(fourth.code, 'CONFIRMATION_REQUIRED');
  assert.match(fourth.message, /already has 3 requests waiting for a person; this one was not shown/);
  assert.equal((fourth.data as { limited?: boolean }).limited, true);
  assert.equal(r.prompts.length, 3, 'the fourth was never shown');
  assert.deepEqual(r.side, [], 'and nothing happened');

  // asking for one of the three again is the same request, not a new one
  const same = await r.fail('test.wipe', { what: 'a' });
  assert.match(same.message, /a person has to approve this first/);
  assert.equal(r.prompts.length, 3);

  // another session has its own allowance
  const other = makeSession('other', ['edit']);
  assert.match((await r.fail('test.wipe', { what: 'e' }, other)).message, /a person has to approve this first/);
  assert.equal(r.prompts.length, 4);

  // an answered request frees a place
  const first = (same.data as { confirmation: { id: string } }).confirmation.id;
  r.confirmations.decide(first, false);
  assert.match((await r.fail('test.wipe', { what: 'd' })).message, /a person has to approve this first/);
  assert.equal(r.prompts.length, 5);
});

test('a request the person withdrew can be asked again, and one they denied cannot', async () => {
  const r = rig();
  const first = await r.fail('test.wipe', { what: 'z' });
  const id1 = (first.data as { confirmation: { id: string } }).confirmation.id;
  assert.equal(r.confirmations.withdraw(id1), true);
  const again = await r.fail('test.wipe', { what: 'z' });
  assert.match(again.message, /a person has to approve this first/, 'a withdrawn request is asked again');
  const id2 = (again.data as { confirmation: { id: string } }).confirmation.id;
  assert.notEqual(id2, id1);
  assert.equal(r.prompts.length, 2, 'and the person is shown the new one');
  r.confirmations.decide(id2, false);
  assert.match((await r.fail('test.wipe', { what: 'z' })).message, /a person denied this request/, 'a denial stands until it expires');
  assert.equal(r.confirmations.withdraw('c-unknown'), false);
});
test('a request that was denied without asking a person says why, and cancelling a session denies what it had waiting', async () => {
  const r = rig();
  const e = await r.fail('test.wipe', { what: 'x' });
  const id = (e.data as { confirmation: { id: string } }).confirmation.id;
  assert.equal(r.confirmations.decide(id, false, 'this host has no terminal to ask a person on'), true);
  const denied = await r.fail('test.wipe', { what: 'x' });
  assert.match(denied.message, /denied without asking a person: this host has no terminal to ask a person on/);

  const other = makeSession('gone', ['edit']);
  const waiting = await r.fail('test.wipe', { what: 'y' }, other);
  const wid = (waiting.data as { confirmation: { id: string } }).confirmation.id;
  assert.deepEqual(r.confirmations.cancelSession('gone', 'the session ended'), [wid]);
  assert.equal(r.confirmations.decide(wid, true), false, 'a cancelled request cannot be approved any more');
  assert.match((await r.fail('test.wipe', { what: 'y' }, other)).message, /denied without asking a person: the session ended/);
});

test('an approval holds only for what the person saw: if the description of the call changes, the old approval is refused and a new request is made', async () => {
  let what = 'one file';
  const r = rig([
    defineCommand({
      name: 'test.overwrite',
      title: 'Overwrite',
      description: 'Asks about whatever is outside the project right now.',
      scope: 'edit',
      mutates: true,
      confirms: true,
      params: S.obj({}),
      result: S.obj({ done: S.bool() }),
      handler: (ctx) => {
        ctx.requireConfirmation(`overwrite ${what}`);
        return { done: true };
      },
    }),
  ]);
  const first = await r.fail('test.overwrite');
  const id = (first.data as { confirmation: { id: string } }).confirmation.id;
  assert.equal(r.confirmations.decide(id, true), true);

  what = 'one file and another that appeared meanwhile';
  const again = await r.fail('test.overwrite', { confirmation: id });
  assert.equal(again.code, 'CONFIRMATION_REQUIRED');
  assert.match(again.message, /changed since it was approved/);
  assert.deepEqual(r.prompts, ['overwrite one file', 'overwrite one file and another that appeared meanwhile']);
  const id2 = (again.data as { confirmation: { id: string } }).confirmation.id;
  assert.notEqual(id2, id);

  r.confirmations.decide(id2, true);
  assert.equal((await r.call('test.overwrite', { confirmation: id2 })).done, true);
});

test('a session that has ended takes its queued calls with it, and a batch that is running stops with nothing committed', async () => {
  const r = rig();
  const end = new AbortController();
  const doomed = makeSession('doomed', ['edit'], { signal: end.signal });
  const slow = r.call('test.slow', { ms: 60, tag: 'slow' });
  const queued = r.fail('test.add', { item: 'x' }, doomed);
  end.abort();
  await slow;
  const refused = await queued;
  assert.equal(refused.code, 'PERMISSION_DENIED');
  assert.match(refused.message, /has ended/);
  assert.deepEqual(r.doc.project.items, [], 'what it queued did not run');

  const revision = r.doc.revision;
  const stopBatch = new AbortController();
  const batcher = makeSession('batcher', ['edit'], { signal: stopBatch.signal });
  const batch = r.fail(
    'commands.batch',
    {
      commands: [
        { method: 'test.add', params: { item: 'a' } },
        { method: 'test.slow', params: { ms: 60, tag: 'b' } },
        { method: 'test.add', params: { item: 'c' } },
      ],
    },
    batcher,
  );
  setTimeout(() => stopBatch.abort(), 20);
  const stopped = await batch;
  assert.equal(stopped.code, 'PERMISSION_DENIED');
  assert.match(stopped.message, /none of the batch was applied/);
  assert.deepEqual(r.doc.project.items, []);
  assert.equal(r.doc.revision, revision);

  // a session that was not ended works as before
  await r.call('test.add', { item: 'ok' });
  assert.deepEqual(r.doc.project.items, ['ok']);
});

test('a long batch gives the process a turn between commands, so a timer set meanwhile fires before the batch ends', async () => {
  const r = rig([
    defineCommand({
      name: 'test.spin',
      title: 'Spin',
      description: 'Uses the processor for a few milliseconds.',
      scope: 'read',
      params: S.obj({}),
      result: S.obj({}),
      handler: () => {
        const end = performance.now() + 8;
        while (performance.now() < end) {
          // busy on purpose
        }
        return {};
      },
    }),
  ]);
  let fired = 0;
  const timer = setInterval(() => fired++, 1);
  const done = await r.call('commands.batch', { commands: Array.from({ length: 30 }, () => ({ method: 'test.spin' })) });
  clearInterval(timer);
  assert.equal(done.count, 30);
  assert.ok(fired >= 3, `the timer fired ${fired} times during a 240 ms batch: the batch did not let go`);
});
