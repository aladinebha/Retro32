/**
 * While a project is worked on, only what is new is checked (`ProjectRules.recheck`), and the answer has to be the one that the full check
 * gives. Here both are asked after every one of thousands of changes made at random, good ones and bad ones, to every example.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Document, type Json, type JsonObject, type RJson, type RObject, type Transaction } from '@retro32/commands';
import { LIST_LIMITS } from '@retro32/protocol/project-validate';
import { projectRules, validateProject } from './project-validate.ts';

const root = new URL('../../', import.meta.url).pathname;
const examples = readdirSync(`${root}examples`).filter((name) => existsSync(`${root}examples/${name}/project.json`));

let seed = 20261224;
const random = (n: number): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return (seed >> 8) % n;
};
const one = <T>(list: readonly T[]): T => list[random(list.length)] as T;

/** Places of a project, chosen so that lists of thousands of numbers do not take all the turns. */
function place(project: RObject): string {
  let cur: RJson = project;
  let path = '';
  for (let depth = 0; depth < 14; depth++) {
    if (cur === null || typeof cur !== 'object') break;
    const keys = Object.keys(cur);
    if (keys.length === 0) break;
    const key = one(keys);
    path += `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`;
    cur = (cur as RObject)[key] as RJson;
    if (depth > 0 && random(5) === 0) break;
  }
  return path;
}

/** Something else in the place of something: often wrong, sometimes only different. */
function other(v: RJson | undefined, project: RObject): Json {
  const pick = random(8);
  if (typeof v === 'number') return [v + 1, v - 1, -v, v * 1e39, 0.5, 1e9, 1, 0][pick] as number;
  if (typeof v === 'boolean') return pick < 6 ? !v : 'yes';
  if (typeof v === 'string') {
    const ids = ['scenes', 'assets', 'prefabs'].flatMap((k) => ((project[k] ?? []) as readonly { id: string }[]).map((x) => x.id));
    return pick < 5 && ids.length > 0 ? one(ids) : pick < 7 ? `${v}x` : '';
  }
  return pick < 4 ? {} : pick < 6 ? [] : 7;
}

function change(tx: Transaction): void {
  const path = place(tx.project);
  const parent = path.slice(0, path.lastIndexOf('/'));
  const v = tx.get(path);
  const what = random(6);
  if (what === 0) tx.remove(path);
  else if (what === 1 && Array.isArray(tx.get(parent))) tx.insert(path, structuredClone(v) as Json);
  else if (what === 2 && Array.isArray(tx.get(parent)) && tx.get(parent) !== undefined) {
    const items = tx.get(parent) as readonly RJson[];
    tx.set(path, structuredClone(one(items)) as Json);
  } else if (what === 3) tx.set(`${parent}/extra`, 1);
  else tx.set(path, other(v, tx.project));
}

test('the quick check and the full check agree after every change, whatever the change', () => {
  let good = 0;
  let bad = 0;
  for (const name of examples) {
    const rules = projectRules();
    let looks = 0;
    const doc = new Document({
      now: () => 0,
      rules: {
        validate: rules.validate,
        recheck: (project) => {
          const quick = rules.recheck(project);
          assert.deepEqual(quick, validateProject(structuredClone(project)), name);
          looks++;
          if (quick.length > 0) bad++;
          else good++;
          return quick;
        },
      },
    });
    assert.deepEqual(
      doc.load(JSON.parse(readFileSync(`${root}examples/${name}/project.json`, 'utf8')) as JsonObject, scripts(name), { method: 'x', summary: 'x' }).issues,
      [],
    );
    const until = performance.now() + 3000;
    for (let i = 0; i < 250 && performance.now() < until; i++) {
      const tx = doc.begin();
      try {
        for (let n = 1 + random(2); n > 0; n--) change(tx);
        doc.commit(tx, { method: 'x', summary: 'x' });
      } catch {
        doc.abort(tx);
      }
      if (random(10) === 0 && doc.undoDepth > 0) doc.undo(1 + random(3), { method: 'u', summary: 'u' });
    }
    assert.ok(looks > 20, `${name}: ${looks} changes`);
  }
  assert.ok(good > 300 && bad > 300, `${good} good changes, ${bad} bad ones`);
});

/** The scripts of an example, which its assets name. */
function scripts(name: string): Map<string, string> {
  const project = JSON.parse(readFileSync(`${root}examples/${name}/project.json`, 'utf8')) as { assets?: { kind: string; source: string }[] };
  return new Map(
    (project.assets ?? []).flatMap((a) => (a.kind === 'script' || a.source.endsWith('.png') ? [[a.source, a.kind === 'script' ? '' : 'AAAA']] : [])),
  );
}

/** What is said against a change; nothing when it is made. */
function refusal(doc: Document, change: (tx: Transaction) => void): string {
  const tx = doc.begin();
  try {
    change(tx);
    doc.commit(tx, { method: 'x', summary: 'x' });
    return '';
  } catch (e) {
    doc.abort(tx);
    return (e as Error).message;
  }
}

test('a part that was fine is looked at again when what it names has changed', () => {
  const doc = new Document({ now: () => 0, rules: projectRules() });
  const project = JSON.parse(readFileSync(`${root}examples/coin-run/project.json`, 'utf8')) as JsonObject;
  doc.load(project, scripts('coin-run'), { method: 'x', summary: 'x' });
  const refused = (change: (tx: Transaction) => void): string => refusal(doc, change);
  // Nothing about the entities changes here, only the asset they show.
  assert.match(
    refused((tx) => tx.set('/assets/0/id', 'renamed')),
    /asset ".*" does not exist/,
  );
  assert.match(
    refused((tx) => tx.set('/assets/0/kind', 'texture')),
    /is not an atlas|must/,
  );
  assert.equal(
    refused((tx) => tx.set('/name', 'Still fine')),
    '',
  );
});

test('a dialogue that was fine is looked at again when a variable that it uses is gone, has another name or another type', () => {
  const doc = new Document({ now: () => 0, rules: projectRules() });
  const project = JSON.parse(readFileSync(`${root}tests/games/two-endings/project.json`, 'utf8')) as {
    variables: { id: string; type: string; start?: Json }[];
  } & JsonObject;
  doc.load(project, new Map(), { method: 'x', summary: 'x' });
  const told = (change: (tx: Transaction, at: string) => void): string[] =>
    project.variables.map((v, i) => {
      const tx = doc.begin();
      try {
        change(tx, `/variables/${i}`);
        doc.commit(tx, { method: 'x', summary: 'x' });
        return `${v.id} is not missed`;
      } catch (e) {
        doc.abort(tx);
        return (e as Error).message;
      }
    });
  assert.ok(project.variables.length > 0);
  for (const message of [...told((tx, at) => tx.remove(at)), ...told((tx, at) => tx.set(`${at}/id`, 'renamed'))])
    assert.match(message, /\/story\/dialogues\/.* is not declared/);
  for (const message of told((tx, at) => tx.set(at, { id: project.variables[Number(at.split('/')[2])]?.id ?? '', type: 'list' })))
    assert.match(message, /\/story\/dialogues\/.* (does not fit the type|must|is a list)/);
});

test('the lists are as long as the schema allows', () => {
  const schema = JSON.parse(readFileSync(`${root}protocol/project-schema/project.schema.json`, 'utf8')) as {
    properties: Record<string, { maxItems?: number }>;
    $defs: Record<string, { properties: Record<string, { maxItems?: number }> }>;
  };
  assert.deepEqual(
    {
      scenes: schema.properties.scenes?.maxItems,
      entities: schema.$defs.scene?.properties.entities?.maxItems,
      assets: schema.properties.assets?.maxItems,
      prefabs: schema.properties.prefabs?.maxItems,
      characters: schema.$defs.story?.properties.characters?.maxItems,
      dialogues: schema.$defs.story?.properties.dialogues?.maxItems,
      cinematics: schema.properties.cinematics?.maxItems,
      translations: schema.properties.translations?.maxItems,
    },
    LIST_LIMITS,
  );
});

test('an asset that names another one, as effects and textures do, is looked at again when that one goes', () => {
  const doc = new Document({ now: () => 0, rules: projectRules() });
  const project = JSON.parse(readFileSync(`${root}tests/fixtures/valid-projects/effect.json`, 'utf8')) as JsonObject & { assets: JsonObject[] };
  const [picture, effect] = project.assets as [JsonObject, JsonObject];
  project.assets = [
    effect,
    { id: 'wall', kind: 'texture', source: 'builtin:crate', detail: { texture: 'sand', size: 1 } },
    picture,
    { id: 'sand', kind: 'texture', source: 'builtin:checker' },
  ];
  assert.deepEqual(doc.load(project, new Map(), { method: 'x', summary: 'x' }).issues, []);
  // Something else changes first, so that all of them are known to be fine.
  assert.equal(
    refusal(doc, (tx) => tx.set('/name', 'Still fine')),
    '',
  );
  assert.match(
    refusal(doc, (tx) => tx.remove('/assets/2')),
    /\/assets\/0\/effect\/pictures\/.* is not an atlas of the project/,
  );
  assert.match(
    refusal(doc, (tx) => tx.remove('/assets/3')),
    /\/assets\/1\/detail\/texture "sand" is not a texture of the project/,
  );
  assert.match(
    refusal(doc, (tx) => tx.set('/assets/3/id', 'grit')),
    /\/assets\/1\/detail\/texture "sand"/,
  );
});
