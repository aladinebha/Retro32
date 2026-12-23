import { Behavior, type Tilemap2DAccess, vars, world } from 'retro32';

/** The first tile that is not ground, and how many rows a map has. */
const FIRST_THING = 8;
const ROWS = 12;

/** Plays Fox Dash: looks at the tiles in front of the fox, and says in the variable `bot` whether to press in the next step. */
export default class FoxBot extends Behavior {
  /** Steps for which the press goes on. */
  hold = 0;

  override onUpdate(): void {
    vars.set('bot', this.press());
  }

  press(): boolean {
    const fox = world.find('Fox');
    const [at, body, map] = [fox?.transform2D, fox?.controller2D, world.find('Ground')?.tilemap2D];
    if (!at || !body || !map) return false;
    if (vars.get('state') !== 'run') return world.scene !== '' && Number(vars.get('metres')) === 0 && this.once();
    if (this.hold > 0) return --this.hold > 0;

    const speed = Number(vars.get('speed'));
    const front = at.x + 10;
    const next = this.next(map, map.cellAt(front, 0).column, Math.floor((at.y + 1) / 16));
    const flight = speed * ((2 * body.jumpSpeed) / body.gravity);
    let jump = false;
    if (body.grounded) {
      if (next) jump = next.from - front < speed * (next.gap ? 0.05 : 0.1) + 3;
      for (const crow of world.withTag('crow')) {
        const c = crow.transform2D;
        if (!c) continue;
        const meets = (c.x - 9 - front) / (speed + 45);
        if (c.y > at.y - 20 && meets > 0 && meets < 0.16) jump = true;
      }
    } else if (body.velocityY > 0 && next) {
      // On the way down: would it land in front of what it jumped over?
      const ground = next.gap ? at.y : at.y;
      const lands = front + speed * Math.max((next.top - ground) / 260, 0);
      jump = lands < next.to + 14 && at.y > next.top - 34 && next.from < front + speed * 0.25;
    }
    if (jump) this.hold = flight > 0 ? 22 : 0;
    return jump;
  }

  /** The next thing that needs a jump: where it begins and ends, and the height of the ground there. */
  next(map: Tilemap2DAccess, column: number, row: number): { from: number; to: number; top: number; gap: boolean } | undefined {
    const ground = (c: number): number | undefined => {
      for (let r = 0; r < ROWS; r++) if (map.get(c, r) >= 0 && map.get(c, r) < FIRST_THING) return r;
      return undefined;
    };
    let was = ground(column) ?? row;
    for (let c = column; c < column + 14; c++) {
      const now = ground(c);
      const thing = now !== undefined && [8, 9, 10, 11].includes(map.get(c, now - 1));
      if (now === undefined || thing) {
        let end = c;
        while (now === undefined ? ground(end) === undefined : [8, 9, 10, 11].includes(map.get(end, (ground(end) ?? 1) - 1))) end++;
        return { from: c * 16, to: end * 16, top: (now ?? was) * 16, gap: now === undefined };
      }
      if (now < was) return { from: c * 16, to: c * 16 + 8, top: was * 16, gap: false };
      was = now;
    }
    return undefined;
  }

  pressed = 0;
  once(): boolean {
    this.pressed++;
    return this.pressed % 60 > 50;
  }
}
