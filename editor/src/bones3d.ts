/**
 * The bones of a character as lines in the world: from the joint to the tip, or to the joint of the next bone. They are drawn over the picture, so a bone
 * can be seen and taken hold of although it is inside of the body. Plain functions, tested without a browser.
 */
import type { Limb } from '@retro32/commands';
import { screenDistance, type T3 } from './geometry3d.ts';
import type { Vec3 } from './math.ts';
import { distance, mulElem, qRotate } from './math3d.ts';
import { type Cam, projectPoint } from './view3d.ts';

export interface BoneLine {
  id: number;
  name: string;
  /** Where it turns. */
  joint: Vec3;
  /** Where it ends; undefined for one that is only a joint. */
  end: Vec3 | undefined;
}

const isTriple = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number');

/** A point that is given as seen from an entity, in the world. */
export function pointIn(at: T3, p: Vec3): Vec3 {
  const q = qRotate(at.rotation, mulElem(p, at.scale));
  return [q[0] + at.position[0], q[1] + at.position[1], q[2] + at.position[2]];
}

/** The bones of a character, where they are now. */
export function boneLines(bones: readonly Limb[], world: ReadonlyMap<number, T3>): BoneLine[] {
  return bones.flatMap((b): BoneLine[] => {
    const at = world.get(b.id);
    if (!at) return [];
    const tip = (b.components.Bone as { tip?: unknown } | undefined)?.tip;
    // A bone that does not say where it ends leads to the first one that hangs from it.
    const next = bones.find((o) => o.parent === b.id);
    const end = isTriple(tip) ? pointIn(at, tip) : next && world.get(next.id)?.position;
    return [{ id: b.id, name: b.name, joint: at.position, end: end && distance(end, at.position) > 1e-6 ? end : undefined }];
  });
}

/** The bones within reach of a point of the screen (CSS pixels), the nearest first. A joint counts as a little nearer than a line, because two bones meet there. */
export function bonesAt(lines: readonly BoneLine[], cam: Cam, x: number, y: number, reach: number): number[] {
  const near = lines.flatMap((b) => {
    const joint = projectPoint(cam, b.joint);
    const toJoint = joint.front ? Math.hypot(joint.x - x, joint.y - y) - JOINT_PX : Number.POSITIVE_INFINITY;
    const toLine = b.end ? screenDistance(cam, [[b.joint, b.end]], x, y) : Number.POSITIVE_INFINITY;
    const d = Math.max(0, Math.min(toJoint, toLine));
    return d <= reach ? [{ id: b.id, d }] : [];
  });
  return near.sort((a, b) => a.d - b.d || a.id - b.id).map((n) => n.id);
}

/** The radius of a joint on the screen (CSS pixels). */
export const JOINT_PX = 5;
