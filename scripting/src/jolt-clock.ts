/** Jolt Physics reads a clock and does nothing with it here. In the Worker there is none any more when it runs, and a step must not depend on one. */
export const performance = { now: (): number => 0 };
