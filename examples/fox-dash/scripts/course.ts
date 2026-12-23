import { Behavior, type Entity, rng, type Tilemap2DAccess, vars, world } from 'retro32';

// The tiles that this script builds with: their numbers in the sheet "forest" (open it under Assets to see them).
const NOTHING = -1;
const GRASS = [0, 1];
const EARTH = [4, 5];
/** Grass and earth beside a gap: where the ground begins, and where it ends. */
const BEGIN = [2, 6] as const;
const END = [3, 7] as const;
/** Tiles before this one are ground, the others stand on it. */
const FIRST_THING = 8;
/** What lies in the way: a rock, a stump, a log of two tiles. */
const THINGS = [[8], [11], [9, 10]];
const PLANTS = [12, 12, 13, 14, 15, 19];

/** The size of a tile, and how many rows of them the picture has. */
const TILE = 16;
const ROWS = 12;
/** The ground is never higher than the first row and never lower than the second. */
const HIGHEST = 7;
const LOWEST = 9;
/** After so many columns the whole forest is moved back to where it began. */
const LAP = 512;

/**
 * Builds the forest in front of the fox, piece by piece, and takes it away behind it. What is painted in the scene is how every run
 * begins: paint something else there, and this script goes on after the last column.
 *
 * To change the course, select "Ground" and look at its settings in the Inspector. For a new kind of piece, write a method such as
 * `gap` and add it to `pieces`.
 */
export default class Course extends Behavior<{
  /** How often there is a gap. The numbers of all pieces are compared: 4 comes twice as often as 2. @min 0 @max 10 */
  gaps?: number;
  /** How often a rock, a stump or a log is in the way. @min 0 @max 10 */
  rocks?: number;
  /** How often the ground goes up or down. @min 0 @max 10 */
  steps?: number;
  /** How often a crow comes. @min 0 @max 10 */
  crows?: number;
  /** How many of ten pieces have berries. @min 0 @max 10 */
  berries?: number;
  /** Seconds between two pieces, to land and to look: more is easier. @min 0.3 @max 3 */
  rest?: number;
}> {
  /** The next column to build, and the row of the grass in it. */
  column = 0;
  row = 8;
  /** The first column that is still there. */
  oldest = -8;
  laps = 0;
  startsAt = 0;

  /** The fox's jump: how many seconds it takes. And how fast the fox is now. */
  airTime = 0.6;
  speed = 100;

  onStart(): void {
    const map = this.entity.tilemap2D;
    const fox = world.find('Fox');
    if (!map || !fox) return;
    this.startsAt = fox.transform2D?.x ?? 0;
    if (fox.controller2D) this.airTime = (2 * fox.controller2D.jumpSpeed) / fox.controller2D.gravity;
    // What was painted ends at the first column without ground.
    for (;;) {
      const grass = this.grassIn(map, this.column);
      if (grass === undefined) break;
      this.row = Math.min(Math.max(grass, HIGHEST), LOWEST);
      this.column++;
    }
  }

  onUpdate(): void {
    const [map, fox] = [this.entity.tilemap2D, world.find('Fox')];
    if (!map || !fox?.transform2D) return;
    this.speed = Number(vars.get('speed'));

    // From a little behind the picture to a good deal in front of it.
    const here = map.cellAt(fox.transform2D.x, 0).column;
    while (this.column < here + 28) this.build(map, fox);
    for (; this.oldest < here - 8; this.oldest++) this.clear(map, this.oldest);
    for (const thing of world.withTag('passing')) if ((thing.transform2D?.x ?? 0) < (here - 8) * TILE) thing.destroy();

    vars.set('metres', Math.floor((fox.transform2D.x - this.startsAt) / TILE) + this.laps * LAP);
    if (here > LAP) this.startOver(map, here - 8, fox);
  }

  /** The next piece, and flat ground after it. */
  build(map: Tilemap2DAccess, fox: Entity): void {
    const often = this.props;
    const pieces: [number, () => void][] = [
      [often.gaps ?? 3, () => this.gap(map)],
      [often.rocks ?? 4, () => this.thing(map)],
      [often.steps ?? 2, () => this.step(map)],
      [often.crows ?? 2, () => this.crow(map, fox)],
    ];
    let pick = rng.float() * pieces.reduce((sum, [number]) => sum + number, 0);
    for (const [number, make] of pieces) {
      pick -= number;
      if (pick >= 0) continue;
      make();
      break;
    }
    this.flat(map, Math.ceil((this.speed * (this.props.rest ?? 0.7)) / TILE) + rng.int(3));
  }

  // -- the pieces ----------------------------------------------------------------------------------

  flat(map: Tilemap2DAccess, columns: number, withBerries = true): void {
    const berries = withBerries && columns > 4 && rng.chance((this.props.berries ?? 5) / 20);
    for (let i = 0; i < columns; i++) {
      this.ground(map);
      if (berries && i > 0 && i < 5) this.berry(this.column - 1, 12);
      else if (rng.chance(0.3)) map.set(this.column - 1, this.row - 1, rng.pick(PLANTS));
    }
  }

  /** Never wider than what the fox can jump at its speed. */
  gap(map: Tilemap2DAccess): void {
    const canJump = (this.speed * this.airTime) / TILE;
    const wide = 2 + rng.int(Math.max(1, Math.floor(canJump * 0.6) - 1));
    this.edge(map, this.column - 1, END);
    this.arc(this.column + wide / 2);
    this.column += wide;
    this.ground(map);
    this.edge(map, this.column - 1, BEGIN);
  }

  thing(map: Tilemap2DAccess): void {
    // The faster the fox, the longer it flies: then two things can stand side by side.
    const count = this.speed > 170 && rng.chance(0.4) ? 2 : 1;
    this.arc(this.column + count);
    for (let i = 0; i < count; i++)
      for (const tile of rng.pick(THINGS)) {
        this.ground(map);
        map.set(this.column - 1, this.row - 1, tile);
      }
  }

  step(map: Tilemap2DAccess): void {
    const up = this.row === LOWEST || (this.row > HIGHEST && rng.chance(0.5));
    if (up) {
      this.row--;
      this.ground(map);
      map.set(this.column - 1, this.row, BEGIN[0]);
    } else {
      map.set(this.column - 1, this.row, END[0]);
      map.set(this.column - 1, this.row - 1, NOTHING);
      this.row++;
      this.ground(map);
    }
  }

  /** A crow flies towards the fox: a low one is jumped over, a high one is run under. It starts so that they meet over flat ground. */
  crow(map: Tilemap2DAccess, fox: Entity): void {
    const long = Math.ceil((this.speed * 0.9) / TILE);
    const meet = (this.column + long / 2) * TILE;
    const away = (meet - (fox.transform2D?.x ?? 0)) / this.speed;
    const crow = world.spawn('crow', { x: meet, y: this.row * TILE - (rng.chance(0.6) ? 2 : 38) });
    if (crow?.transform2D) crow.teleport(meet + away * 45, crow.transform2D.y);
    this.flat(map, long, false);
  }

  // -- the parts of a piece ------------------------------------------------------------------------

  /** One column of ground. */
  ground(map: Tilemap2DAccess): void {
    map.set(this.column, this.row, rng.pick(GRASS));
    for (let row = this.row + 1; row < ROWS; row++) map.set(this.column, row, rng.pick(EARTH));
    this.column++;
  }

  /** Gives a column a side that can be seen, because there is nothing beside it. */
  edge(map: Tilemap2DAccess, column: number, [grass, earth]: readonly [number, number]): void {
    map.set(column, this.row - 1, NOTHING);
    map.set(column, this.row, grass);
    for (let row = this.row + 1; row < ROWS; row++) map.set(column, row, earth);
  }

  /** Berries on the way of a jump. They show how it is done. */
  arc(column: number): void {
    if (!rng.chance((this.props.berries ?? 5) / 10)) return;
    for (const i of [-2, -1, 0, 1, 2]) this.berry(column + i * 1.2, 48 - i * i * 5);
  }

  berry(column: number, height: number): void {
    world.spawn('berry', { x: (column + 0.5) * TILE, y: this.row * TILE - height });
  }

  grassIn(map: Tilemap2DAccess, column: number): number | undefined {
    for (let row = 0; row < ROWS; row++) {
      const tile = map.get(column, row);
      if (tile !== NOTHING && tile < FIRST_THING) return row;
    }
    return undefined;
  }

  clear(map: Tilemap2DAccess, column: number): void {
    for (let row = 0; row < ROWS; row++) map.set(column, row, NOTHING);
  }

  /**
   * A map has an end, and a run should not. So after a lap, everything that is in the picture goes back to where the first lap began,
   * all at once. The backgrounds repeat, so nobody sees it.
   */
  startOver(map: Tilemap2DAccess, from: number, fox: Entity): void {
    for (let column = from; column < this.column; column++) {
      for (let row = 0; row < ROWS; row++) map.set(column - LAP, row, map.get(column, row));
      this.clear(map, column);
    }
    this.oldest = from - LAP;
    this.column -= LAP;
    this.laps++;
    for (const thing of [fox, world.find('Camera'), ...world.withTag('passing')])
      if (thing?.transform2D) thing.teleport(thing.transform2D.x - LAP * TILE, thing.transform2D.y);
  }
}
