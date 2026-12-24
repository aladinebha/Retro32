import { Behavior, math, vars, world } from 'retro32';

/** A place on the island. */
type Place = readonly [x: number, z: number];
/** What it does, one after the other: goes to a place, jumps to one, or goes there until so many breezes were found. */
type Task = readonly ['walk', Place] | readonly ['jump', Place] | readonly ['find', Place, found: number];

const BEACH: readonly Task[] = [
  ['walk', [2.2, -3]],
  ['walk', [-2, -2.6]],
  ['find', [-6, -3.8], 1],
  ['walk', [-2, -2.6]],
  ['walk', [4.6, -2.4]],
  ['jump', [6.2, -2.4]],
  ['walk', [7, -2.9]],
  ['jump', [7.7, -4.4]],
  ['find', [8, -5], 2],
  ['walk', [6, -7.6]],
  ['walk', [0, -8.4]],
  ['walk', [0, -11.6]],
];
const MEADOW: readonly Task[] = [
  ['walk', [2.6, -14]],
  ['walk', [3, -21.8]],
  ['find', [6.6, -21.8], 3],
  ['walk', [2.6, -22]],
  ['walk', [-3.4, -18.8]],
  ['jump', [-4.8, -18.8]],
  ['jump', [-6.5, -19.3]],
  ['find', [-7.4, -19.6], 4],
  ['walk', [-4.6, -21.8]],
  ['walk', [0, -25.5]],
];
const POND: readonly Task[] = [
  ['jump', [0, -27.8]],
  ['walk', [0.4, -28.2]],
  ['jump', [1.5, -30.4]],
  ['walk', [2.1, -30.6]],
  ['jump', [4.3, -30.9]],
  ['walk', [4.7, -31]],
  ['jump', [7, -31.4]],
  ['find', [8.4, -31.8], 5],
  ['walk', [6.5, -31.2]],
  ['jump', [4.3, -30.9]],
  ['walk', [3.9, -30.9]],
  ['jump', [1.6, -30.4]],
  ['walk', [1.1, -30.9]],
  ['jump', [-0.4, -32.9]],
  ['walk', [0, -33.5]],
  ['jump', [1, -35.4]],
  ['walk', [1, -35.9]],
  ['jump', [1, -38]],
];
const REST: readonly Task[] = [
  ['walk', [-4, -43]],
  ['walk', [-6.6, -47.6]],
  ['walk', [-7.4, -49.4]],
  ['find', [-9, -49.7], 6],
  ['walk', [-7, -49.2]],
  ['walk', [-4, -53.4]],
  ['jump', [-4.4, -55.6]],
  ['find', [-8.8, -58.8], 7],
  ['walk', [-2, -57]],
  ['walk', [2.6, -53]],
  ['walk', [6.6, -47.6]],
  ['walk', [9.4, -47.2]],
  ['jump', [9.4, -45.9]],
  ['find', [9.4, -45.7], 8],
  ['walk', [6.6, -48]],
];
const HILL: readonly Task[] = [
  ['walk', [0, -53.4]],
  ['jump', [0, -55.4]],
  ['walk', [0, -59.8]],
  ['jump', [0, -61.6]],
  ['walk', [0, -65.8]],
  ['jump', [0, -67.6]],
  ['walk', [0, -69.5]],
];
/** Past everybody, on the shortest way to the hill. */
const STRAIGHT_ON: readonly Task[] = [
  ['walk', [-1, -8]],
  ['walk', [0, -11.6]],
  ['walk', [0, -25.5]],
  ['jump', [0, -27.8]],
  ['walk', [0.4, -28.2]],
  ['jump', [1.5, -30.4]],
  ['walk', [1.1, -30.9]],
  ['jump', [-0.4, -32.9]],
  ['walk', [0, -33.5]],
  ['jump', [1, -35.4]],
  ['walk', [1, -35.9]],
  ['jump', [1, -38]],
];

/** Plays Where the Wind Sleeps. Says in `bot` where the stick is and whether jump is held. */
export default class WalkerBot extends Behavior<{
  /** For how many breezes it looks before it goes up the hill: all of them, the first five, or nobody. */
  finds?: number;
}> {
  tasks: readonly Task[] = [];
  next = 0;
  /** Steps of the task that it is at. */
  steps = 0;
  /** Where the stick is. */
  stick: Place = [0, 0];

  override onStart(): void {
    const finds = this.props.finds ?? 8;
    this.tasks = finds === 0 ? [...STRAIGHT_ON, ...HILL] : [...BEACH, ...MEADOW, ...POND, ...(finds > 5 ? REST : []), ...HILL];
  }

  override onUpdate(): void {
    this.steps++;
    const [hero, talk] = [world.find('Hero'), world.find('Talk')?.dialogue];
    const [at, body] = [hero?.transform3D, hero?.controller3D];
    const task = this.tasks[this.next];
    if (!at || !body || !task || vars.get('state') !== 'play' || talk?.playing) {
      // A person reads. This one presses the button three times a second.
      this.say([0, 0], talk?.playing === true && this.steps % 20 === 0);
      return;
    }

    const [kind, [x, z], found = 0] = task;
    const [dx, dz] = [x - at.x, z - at.z];
    const far = math.sqrt(dx * dx + dz * dz);
    const there = body.grounded && (kind === 'find' ? Number(vars.get('found')) >= found : far < 0.3);
    if (there && (kind !== 'jump' || this.steps > 8)) {
      this.next++;
      this.steps = 0;
      this.say(this.stick, false);
      return;
    }
    // A hand does not move the stick in every moment. Close to the place it goes slowly, and more carefully.
    if (this.steps % (far > 1 ? 12 : 4) === 1) {
      const turn = (Math.round((math.atan2(-dz, dx) / math.TAU) * 32) * math.TAU) / 32;
      const pace = far > 0.6 ? 1 : 0.5;
      this.stick = [math.cos(turn) * pace, math.sin(turn) * pace];
    }
    // Once more a second later, when it was not high enough.
    this.say(this.stick, kind === 'jump' && this.steps % 60 < 30);
  }

  say([x, y]: Place, jump: boolean): void {
    vars.set('bot', [x, y, jump ? 1 : 0]);
  }
}
