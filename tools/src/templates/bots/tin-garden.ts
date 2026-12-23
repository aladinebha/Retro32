import { Behavior, type Controller2DAccess, type Tilemap2DAccess, type Transform2DAccess, vars, world } from 'retro32';

/** A place to stand on, as a column and a row of tiles; and the column to jump from, if one does not get there by walking. */
type Place = readonly [column: number, row: number, jumpFrom?: number];

/** From flower to flower, and the places between them that need a jump which one would not see from the ground. */
const ROUTES: Readonly<Record<string, readonly Place[]>> = {
  main: [
    [9, 11],
    [17, 9],
    [31, 11],
    [35, 8, 31.6],
    [38, 11],
    [46, 11],
    [50, 10],
    [58, 11],
    [53, 4],
    [58, 11],
    [64, 4],
    [69, 9],
    [74, 11],
    [84, 9],
    [89, 7, 85.4],
    [93, 11],
    [88, 11, 92.4],
    [93, 11, 89.5],
    [104, 8],
    [109, 7, 105.4],
    [114, 8, 110.4],
    [123, 11],
    [130, 9],
    [136, 11],
    [140, 11],
  ],
  glasshouse: [
    [14, 8, 9.4],
    [20, 11],
    [38, 4],
    [48, 11, 40.6],
    [53, 10, 50.8],
    [59, 3],
    [66, 11, 60.6],
    [69, 6],
    [74, 11],
    [80, 8, 76.3],
    [86, 6, 81.6],
    [93, 7, 86.6],
    [98, 11, 94.4],
    [102, 11],
    [108, 11, 106.6],
    [114, 4],
    [119, 11],
    [123, 11],
  ],
};

const SOLID = (tile: number): boolean => (tile >= 0 && tile < 16) || (tile >= 32 && tile < 38);

/** Plays Tin Garden: goes from place to place, and jumps over what is in its way. Says in `bot` where the stick is and whether jump is held. */
export default class RobotBot extends Behavior {
  next = 0;
  jumping = false;

  override onUpdate(): void {
    const robot = world.find('Robot');
    const [at, body, map] = [robot?.transform2D, robot?.controller2D, world.find('Garden')?.tilemap2D];
    const place = ROUTES[world.scene]?.[this.next];
    if (!at || !body || !map || !place || vars.get('state') !== 'play') {
      vars.set('bot', [0, 0]);
      return;
    }
    const [x, y] = [place[0] * 16 + 8, (place[1] + 1) * 16];
    const stands = body.grounded && Math.abs(at.x - x) < 5 && Math.abs(at.y - y) < 4;
    // It never stands on a mushroom, but is thrown up from it.
    const thrown = vars.get('thrown') === true && Math.abs(at.x - x) < 16 && Math.abs(at.y - y) < 24;
    if (stands || thrown) this.next++;
    const way = Math.abs(at.x - x) < 3 ? 0 : at.x < x ? 1 : -1;

    if (body.grounded) this.jumping = this.jumps(at, body, map, place, way);
    else if (body.velocityY >= 0) this.jumping = false;
    vars.set('bot', [way, this.jumping ? 1 : 0]);
  }

  jumps(at: Transform2DAccess, body: Controller2DAccess, map: Tilemap2DAccess, [, row, from]: Place, way: number): boolean {
    // The button has to be let go before it can be pressed again.
    if (this.jumping || way === 0 || !body.grounded) return false;
    if (from !== undefined && Math.abs(at.x - from * 16) < 3) return true;
    const tile = (ahead: number, up: number): number => {
      const cell = map.cellAt(at.x + way * ahead, at.y + up);
      return map.get(cell.column, cell.row);
    };
    if (SOLID(tile(13, -4)) || tile(20, -4) === 38) return true;
    // Nothing to stand on in front of it, and it does not want to go down there.
    if (!SOLID(tile(8, 4)) && (row + 1) * 16 <= at.y + 4) return true;
    return world.withTag('beetle').some((beetle) => {
      const b = beetle.transform2D;
      const ahead = b ? (b.x - at.x) * way : -1;
      return b !== undefined && Math.abs(b.y - at.y) < 12 && ahead > 0 && ahead < 42;
    });
  }
}
