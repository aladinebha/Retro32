/** The JSON Schemas the inspector builds its fields from, asked of the command layer (`project.schema`) when a project opens. */
import type { EditorHost } from './host.ts';
import { COMPONENT_GROUP } from './presets.ts';
import type { JSchema } from './schema-form.tsx';

export interface SchemaSet {
  components: ReadonlyMap<string, JSchema>;
  settings: JSchema;
  environment: JSchema;
  /** What a scene sounds like. */
  sound: JSchema;
}

async function part(host: EditorHost, name: string): Promise<JSchema> {
  const r = await host.call('project.schema', { part: name });
  if (typeof r.schema !== 'object' || r.schema === null) throw new Error(`the command layer returned no schema for ${name}`);
  return r.schema as unknown as JSchema;
}

export async function loadSchemas(host: EditorHost): Promise<SchemaSet> {
  const names = Object.keys(COMPONENT_GROUP);
  const [settings, scene, ...components] = await Promise.all([part(host, 'settings'), part(host, 'scene'), ...names.map((n) => part(host, n))]);
  const { environment = {}, sound = {} } = scene.properties ?? {};
  return { settings, environment, sound, components: new Map(names.map((n, i) => [n, components[i] as JSchema])) };
}
