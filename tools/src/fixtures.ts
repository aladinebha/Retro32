/**
 * Expected rejection reasons for tests/fixtures/invalid-projects. Shared by
 * `pnpm validate:projects` and the unit tests so the two cannot drift.
 */
/** Each invalid fixture must be rejected for its own defect, not for an unrelated one (substring of a validator message). */
export const INVALID_FIXTURE_REASONS: Readonly<Record<string, string>> = {
  'bad-project-id.json': '/id must match pattern',
  'both-transforms.json': '/scenes/0/entities/0/components must NOT be valid',
  'duplicate-entity-id.json': 'entity id 1 is duplicated',
  'future-version.json': '/schemaVersion must be equal to constant',
  'missing-engine-version.json': "must have required property 'engineVersion'",
  'missing-parent.json': 'has missing parent 9',
  'missing-render2d.json': "must have required property 'render2d'",
  'parent-cycle.json': 'is part of a parent cycle',
  'unknown-component.json': '/scenes/0/entities/0/components must NOT have additional properties',
  'unknown-start-scene.json': 'entryScene "other" does not exist',
  'unknown-asset.json': 'asset "missing" does not exist',
  'wrong-asset-kind.json': 'asset "hero" is not a mesh',
  'frame-out-of-range.json': '/SpriteRenderer/frame must be between 0 and 3',
  'missing-clip.json': 'clip "run" does not exist',
  'controller-without-collider.json': 'CharacterController2D needs a non-trigger rect Collider2D',
  'sprite-without-transform.json': 'SpriteRenderer needs Transform2D',
  'follow-missing-target.json': 'Camera2D.follow needs an entity with Transform2D',
  'atlas-without-grid.json': "/assets/0 must have required property 'grid'",
  'bad-key-times.json': 'key times must increase',
  'fog-order.json': 'fogFar must be greater than fogNear',
  'circle-with-size.json': '/scenes/0/entities/0/components/Collider2D must NOT be valid',
  'grid-too-large.json': 'grid extends beyond 4096x4096 pixels',
  'parent-transform-mismatch.json': 'must use the same transform kind',
  'huge-number.json': '/Transform2D/position/0 must fit a 32-bit float',
  'zero-quaternion.json': 'must be a non-zero quaternion',
  'duplicate-key.json': 'duplicate key',
  'event-frame-out-of-range.json': "event frame must index the clip's frames",
  'event-after-clip-end.json': 'event time must be within the clip duration',
};
