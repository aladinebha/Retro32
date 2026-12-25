import { Behavior, type Entity, math, progress, type Tilemap2DAccess, vars, world } from 'retro32';

/** A tile of the map. */
type Spot = readonly [column: number, row: number];

/** What it does, one after the other: goes somewhere; turns to a side there and presses the button; walks onto something; or fights until nothing with a tag is left. */
type Task =
  | readonly ['walk', Spot]
  | readonly ['press', Spot, side: Spot]
  | readonly ['take', string]
  | readonly ['clear', string]
  | readonly ['king']
  | readonly ['moon'];

const LEFT: Spot = [-1, 0];
const RIGHT: Spot = [1, 0];
const UP: Spot = [0, -1];

const PLANS: Readonly<Record<string, readonly Task[]>> = {
  main: [
    ['press', [18, 29], LEFT],
    ['take', 'Needle'],
    ['press', [18, 23], UP],
    ['press', [14, 12], LEFT],
    ['press', [6, 12], LEFT],
    ['press', [27, 20], RIGHT],
    ['clear', 'slime'],
    ['take', 'Key'],
    ['press', [18, 29], LEFT],
    ['press', [23, 10], UP],
    ['press', [21, 6], UP],
    ['walk', [21, 4]],
  ],
  cave: [
    ['press', [15, 19], UP],
    ['press', [26, 30], RIGHT],
    ['press', [26, 20], RIGHT],
    ['press', [5, 20], LEFT],
    ['press', [5, 30], LEFT],
    ['walk', [15, 14]],
    ['king'],
    ['moon'],
  ],
  // For the ending in which the toad sings: the slimes of the cave, then out again to those of the meadow, and once more to the toad.
  'cave, first': [
    ['clear', 'slime'],
    ['walk', [15, 31]],
    ['walk', [15, 33]],
  ],
  'main, again': [
    ['press', [27, 20], RIGHT],
    ['clear', 'slime'],
    ['press', [18, 29], LEFT],
    ['walk', [21, 4]],
  ],
};

/** What one can walk on, by the name of the map: everything else stops the mouse. */
const FREE: Readonly<Record<string, (tile: number) => boolean>> = {
  Island: (tile) => tile < 24 || tile === 62 || tile === 70 || tile === 71,
  Cave: (tile) => tile < 8 || tile > 25,
};
/** Things that stand in the way, and how many tiles to the left, to the right and up they cover. */
const THINGS: readonly (readonly [name: string, left: number, right: number, up: number])[] = [
  ['Toad', 0, 0, 0],
  ['House', 1, 1, 1],
  ['Signpost 1', 0, 0, 0],
  ['Signpost 2', 0, 0, 0],
  ['Chest', 0, 0, 0],
  ['Door', 1, 0, 1],
  ['Stone', 1, 0, 1],
  ...[1, 2, 3, 4].flatMap((n): [string, number, number, number][] => [
    [`lantern ${n}`, 0, 0, 0],
    [`brazier ${n}`, 0, 0, 0],
  ]),
];

/** Plays Moon Under the Hill. Says in `bot` where the stick is and whether the button is held. */
export default class MouseBot extends Behavior<{ sings?: boolean }> {
  next = 0;
  /** Steps of the task, and since the last press. */
  steps = 0;
  since = 0;
  /** How many steps it is from each tile to where it goes. */
  far = new Map<string, number>();
  goal = '';

  override onUpdate(): void {
    this.steps++;
    this.since++;
    const talk = world.find('Talk')?.dialogue;
    if (talk?.playing) {
      // It reads everything, and takes the first answer.
      const done = talk.moment === 'choice' || (talk.moment === 'line' && this.since > 45);
      this.say(0, 0, done && this.since > 20);
      return;
    }
    const task = PLANS[this.plan]?.[this.next];
    if (!task || vars.get('state') !== 'play' || !this.me()) {
      this.say(0, 0, false);
      return;
    }
    // Whoever comes too near is fought first.
    const near = vars.get('needle') === true && task[0] !== 'clear' ? this.nearest('slime', task[0] === 'king' ? 40 : 46) : undefined;
    if (near) this.fight(near);
    else if (this.does(task)) {
      this.next++;
      this.steps = 0;
    }
  }

  plan = '';
  override onStart(): void {
    const quiet = progress.isDone('quiet-nights') || this.props.sings !== true;
    this.plan = world.scene;
    if (!quiet && world.scene === 'cave') this.plan = 'cave, first';
    if (vars.get('hill_open') === true && world.scene === 'main') this.plan = 'main, again';
  }

  say(x: number, y: number, press: boolean): void {
    if (press) this.since = 0;
    // Only as many directions as a keyboard has, and a slow way for the last steps: that keeps the recording short.
    const some = (part: number): number => (Math.abs(part) < 0.3 ? 0 : Math.sign(part) * (Math.abs(part) < 0.6 ? 0.4 : 1));
    vars.set('bot', [some(x), some(y), press ? 1 : 0]);
  }

  me(): { x: number; y: number } | undefined {
    const at = world.find('Mouse')?.transform2D;
    return at ? { x: at.x, y: at.y } : undefined;
  }

  map(): Tilemap2DAccess | undefined {
    return world.find(world.scene === 'main' ? 'Island' : 'Cave')?.tilemap2D;
  }

  nearest(tag: string, within: number): Entity | undefined {
    const at = this.me();
    let [found, best]: [Entity | undefined, number] = [undefined, within];
    for (const one of world.withTag(tag)) {
      const its = one.transform2D;
      if (!at || !its) continue;
      const far = math.sqrt((its.x - at.x) * (its.x - at.x) + (its.y - at.y) * (its.y - at.y));
      if (far < best) [found, best] = [one, far];
    }
    return found;
  }

  /** Does a task, and says whether it is done. */
  does(task: Task): boolean {
    if (task[0] === 'walk') return this.goTo(task[1]);
    if (task[0] === 'press') {
      const [, spot, [x, y]] = task;
      if (this.steps < 2 || !this.goTo(spot)) return false;
      // Two steps to turn, and then the button.
      this.waits++;
      if (this.waits < 6) this.say(0, 0, false);
      else if (this.waits < 8) this.say(x, -y, false);
      else if (this.waits < 14) this.say(0, 0, false);
      else if (this.waits < 16) this.say(0, 0, true);
      else if (this.waits < 40) this.say(0, 0, false);
      else {
        this.waits = 0;
        return true;
      }
      return false;
    }
    if (task[0] === 'take') {
      const its = world.find(task[1])?.transform2D;
      if (!its) return this.steps > 60;
      this.goNear(its.x, its.y);
      return false;
    }
    if (task[0] === 'clear') {
      const foe = this.nearest(task[1], 1e6);
      if (foe) this.fight(foe);
      return !foe;
    }
    if (task[0] === 'king') {
      const king = world.find('King');
      if (!king || vars.get('free') === true) return true;
      this.fightTheKing(king);
      return false;
    }
    const moon = world.find('Moon')?.transform2D;
    if (moon) this.goNear(moon.x, moon.y + 40);
    else this.say(0, 0, false);
    return false;
  }
  waits = 0;

  goTo([column, row]: Spot): boolean {
    const at = this.me();
    const [x, y] = [column * 16 + 8, row * 16 + 12];
    if (this.waits > 0 && at && Math.abs(at.x - x) < 8 && Math.abs(at.y - y) < 8) return true;
    return this.goNear(x, y);
  }

  /** Walks around what is in the way. Says whether it is there. */
  goNear(x: number, y: number): boolean {
    const [at, map] = [this.me(), this.map()];
    if (!at || !map) return false;
    const [here, there] = [map.cellAt(at.x, at.y - 4), map.cellAt(x, y - 4)];
    if (Math.abs(at.x - x) < 1.5 && Math.abs(at.y - y) < 1.5) {
      this.say(0, 0, false);
      return true;
    }
    this.look(map, there.column, there.row);
    let [tx, ty] = [x, y];
    if (here.column !== there.column || here.row !== there.row) {
      const best = (
        [
          [0, -1],
          [0, 1],
          [-1, 0],
          [1, 0],
        ] as const
      )
        .map(([c, r]) => ({ c: here.column + c, r: here.row + r }))
        .sort((a, b) => (this.far.get(`${a.c},${a.r}`) ?? 1e9) - (this.far.get(`${b.c},${b.r}`) ?? 1e9))[0];
      if (best) [tx, ty] = [best.c * 16 + 8, best.r * 16 + 12];
    }
    // Along one side after the other, so that it does not touch the corners.
    const [dx, dy] = [tx - at.x, ty - at.y];
    const step = (d: number): number => (Math.abs(d) < 1 ? 0 : Math.sign(d) * (Math.abs(d) < 5 ? 0.4 : 1));
    this.say(step(dx), -step(dy), false);
    return false;
  }

  /** How far everything is from a tile. */
  look(map: Tilemap2DAccess, column: number, row: number): void {
    const goal = `${world.scene} ${column},${row}`;
    if (goal === this.goal && this.steps % 30 !== 0) return;
    this.goal = goal;
    const taken = new Set<string>();
    for (const [name, left, right, up] of THINGS) {
      const its = world.find(name)?.transform2D;
      if (!its) continue;
      const cell = map.cellAt(its.x, its.y - 4);
      for (let c = -left; c <= right; c++) for (let r = 0; r <= up; r++) taken.add(`${cell.column + c},${cell.row - r}`);
    }
    const free = FREE[world.scene === 'main' ? 'Island' : 'Cave'];
    this.far = new Map([[`${column},${row}`, 0]]);
    const queue: [number, number, number][] = [[column, row, 0]];
    for (let i = 0; i < queue.length; i++) {
      const [c, r, n] = queue[i] as [number, number, number];
      for (const [dc, dr] of [
        [0, -1],
        [0, 1],
        [-1, 0],
        [1, 0],
      ] as const) {
        const key = `${c + dc},${r + dr}`;
        if (this.far.has(key) || c + dc < 0 || r + dr < 0 || c + dc > 60 || r + dr > 60) continue;
        if (taken.has(key) || !free?.(map.get(c + dc, r + dr))) continue;
        this.far.set(key, n + 1);
        queue.push([c + dc, r + dr, n + 1]);
      }
    }
  }

  /** Goes to a slime until the needle reaches it, looks at it, and swings. */
  fight(foe: Entity): void {
    const [at, its] = [this.me(), foe.transform2D];
    if (!at || !its) return;
    const [dx, dy] = [its.x - at.x, its.y - at.y];
    const far = math.sqrt(dx * dx + dy * dy);
    const [side, off] = Math.abs(dx) > Math.abs(dy) ? [Math.abs(dx), Math.abs(dy)] : [Math.abs(dy), Math.abs(dx)];
    if (far > 60) this.goNear(its.x, its.y);
    else if (this.since < 20 && far < 34) this.say(-dx / far, dy / far, false);
    else if (side < 31 && off < 11) {
      // A short push to its side turns the head, then the needle.
      this.aims++;
      if (this.aims < 3) this.say(Math.abs(dx) > Math.abs(dy) ? Math.sign(dx) * 0.4 : 0, Math.abs(dx) > Math.abs(dy) ? 0 : -Math.sign(dy) * 0.4, false);
      else {
        this.say(0, 0, true);
        this.aims = 0;
      }
      return;
    } else this.say(dx / far, -dy / far, false);
    this.aims = 0;
  }
  aims = 0;

  /** In which of eight directions it runs away from the king, or -1; and what the king looked like before. */
  way = -1;
  was = 0;

  /**
   * It thinks ahead: for each direction, where the king will come down if the mouse runs there. The king is thrown to a side for `hurt` steps, makes
   * itself flat for `flat` steps, and then jumps to where the mouse is, for 33 steps.
   */
  safest(king: { x: number; y: number }, hurt: number, flat: number, push: number): number {
    const at = this.me() ?? { x: 0, y: 0 };
    let [best, most] = [0, -1];
    for (let i = 0; i < 8; i++) {
      let { x, y } = at;
      let [kx, ky, jx, jy, least] = [king.x, king.y, 0, 0, 1e9];
      for (let step = 0; step < hurt + flat + 40; step++) {
        x = math.clamp(x + math.cos((i * math.PI) / 4) * 1.41, 118, 394);
        y = math.clamp(y + math.sin((i * math.PI) / 4) * 1.41, 98, 236);
        if (step < hurt) kx += push;
        if (step === hurt + flat) {
          const far = Math.max(math.sqrt((x - kx) * (x - kx) + (y - ky) * (y - ky)), 1);
          [jx, jy] = [((x - kx) / far) * 2.17, ((y - ky) / far) * 2.17];
        }
        if (step >= hurt + flat && step < hurt + flat + 33) [kx, ky] = [kx + jx, ky + jy];
        least = Math.min(least, math.sqrt((x - kx) * (x - kx) + (y - ky) * (y - ky) * 2.5));
      }
      if (least > most) [best, most] = [i, least];
    }
    return best;
  }

  /** It keeps out of the way of the king while the king is in the air, and hits it when it sits. */
  fightTheKing(king: Entity): void {
    const [at, its, frame] = [this.me(), king.transform2D, king.sprite?.frame ?? 0];
    if (!at || !its) return;
    const [dx, dy] = [its.x - at.x, its.y - at.y];
    const far = Math.max(math.sqrt(dx * dx + dy * dy), 1);
    if (frame === 5 && this.was !== 5) this.way = this.safest(its, 20, 24, its.x < at.x ? -1.17 : 1.17);
    if (frame === 2 && this.way < 0 && far < 125) this.way = this.safest(its, 0, 16, 0);
    if ([0, 4, 6].includes(frame)) this.way = -1;
    this.was = frame;
    if (this.way >= 0) {
      this.say(math.cos((this.way * math.PI) / 4), -math.sin((this.way * math.PI) / 4), false);
      this.aims = 0;
      return;
    }
    // The nearest side of it on which there is room.
    const sides = (
      [
        [0, 24, 0, 1],
        [0, -32, 0, -1],
        [-37, 2, 1, 0],
        [37, 2, -1, 0],
      ] as const
    )
      .map(([ox, oy, lx, ly]) => ({ x: its.x + ox, y: its.y + oy, lx, ly, wide: ox === 0 ? 16 : 5, high: ox === 0 ? 5 : 9 }))
      .filter(({ x, y }) => x > 118 && x < 394 && y > 96 && y < 256)
      .map((side) => ({ ...side, far: math.sqrt((side.x - at.x) * (side.x - at.x) + (side.y - at.y) * (side.y - at.y)) }))
      .sort((a, b) => a.far - b.far);
    const side = sides[0];
    if (!side) return;
    if (Math.abs(at.x - side.x) < side.wide && Math.abs(at.y - side.y) < side.high) {
      this.aims++;
      if (this.aims < 3) this.say(side.lx * 0.4, side.ly * 0.4, false);
      else if (this.since > 22) {
        this.say(0, 0, true);
        this.aims = 0;
      } else this.say(0, 0, false);
      return;
    }
    this.aims = 0;
    this.say((side.x - at.x) / Math.max(side.far, 1), (at.y - side.y) / Math.max(side.far, 1), false);
  }
}
