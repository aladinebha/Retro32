/** Whether a game, as its project text, has effects: then it needs Effekseer (`effects.ts`). */
export function hasEffects(project: string): boolean {
  return /"kind"\s*:\s*"effect"/.test(project);
}

/** Whether a game, as its project text, has loose things: then it needs Jolt Physics (`bodies.ts`). */
export function hasLooseThings(project: string): boolean {
  return /"Body3D"\s*:/.test(project);
}
