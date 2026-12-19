/**
 * Project file validation: JSON Schema (draft 2020-12) plus semantic checks
 * the schema cannot express (unique IDs, parent references and cycles,
 * entry scene).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';

const schemaPath = fileURLToPath(new URL('../../protocol/project-schema/project.schema.json', import.meta.url));
const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false });
const validateSchema = ajv.compile(JSON.parse(readFileSync(schemaPath, 'utf8')));

interface Entity {
  id: number;
  parent?: number;
}
interface Project {
  scenes: { id: string; entities: Entity[] }[];
  entryScene: string;
}

export function validateProject(data: unknown): string[] {
  if (!validateSchema(data)) {
    return (validateSchema.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`);
  }
  const p = data as Project;
  const errors: string[] = [];
  const sceneIds = new Set<string>();
  for (const scene of p.scenes) {
    if (sceneIds.has(scene.id)) errors.push(`scene id "${scene.id}" is duplicated`);
    sceneIds.add(scene.id);
    const byId = new Map<number, Entity>();
    for (const e of scene.entities) {
      if (byId.has(e.id)) errors.push(`scene "${scene.id}": entity id ${e.id} is duplicated`);
      byId.set(e.id, e);
    }
    for (const e of scene.entities) {
      if (e.parent === undefined) continue;
      if (!byId.has(e.parent)) {
        errors.push(`scene "${scene.id}": entity ${e.id} has missing parent ${e.parent}`);
        continue;
      }
      const seen = new Set<number>([e.id]);
      let cur = byId.get(e.parent);
      while (cur) {
        if (seen.has(cur.id)) {
          errors.push(`scene "${scene.id}": entity ${e.id} is part of a parent cycle`);
          break;
        }
        seen.add(cur.id);
        cur = cur.parent === undefined ? undefined : byId.get(cur.parent);
      }
    }
  }
  if (!sceneIds.has(p.entryScene)) errors.push(`entryScene "${p.entryScene}" does not exist`);
  return errors;
}
