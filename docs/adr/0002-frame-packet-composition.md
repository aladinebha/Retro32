# ADR 0002: Frame packet 1.0 composition model

- **Status:** accepted (pending human review with the Phase 1 report)
- **Date:** 2026-12-19

## Context

Section 10 of the master prompt asks for a versioned packet with ordered 2D
and 3D passes and explicit hybrid composition, but leaves the compositing
rules open. 2D (virtual resolution, e.g. 320×224) and 3D (internal
resolution, e.g. 320×240) passes may have different sizes.

## Decision

- Each pass renders into its own offscreen target at the pass's resolution,
  then is upscaled with nearest sampling and composited onto the output with
  premultiplied-alpha "over" blending, strictly in pass order.
- The first pass defines the presentation rectangle (integer vertical scale
  when possible, width from the display aspect). Later passes are stretched
  onto the same rectangle.
- `target` and `viewport` are reserved and must be zero in 1.0.
- Depth does not persist across passes.

## Alternatives considered

| Option | Why not now |
|---|---|
| One shared target for all passes | forces 2D and 3D to the same resolution and format |
| Per-pass viewports in 1.0 | no Phase 1 use case; reserved fields keep the option open |
| Interleaving 2D sprites inside the 3D depth buffer | explicitly disallowed by the master prompt (implicit interleaving) |

## Consequences

- Hybrid scenes with different resolutions are stretched (documented, in the backlog).
- One extra full-screen composite draw per pass.

## Verification

Golden image `hybrid-f120` covers a 3D pass followed by a transparent 2D pass on both backends.
