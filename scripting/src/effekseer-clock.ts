/** Effekseer times itself, for a number that nobody asks for here. In the Worker there is no clock any more when it runs. */
export const performance = { now: (): number => 0 };
