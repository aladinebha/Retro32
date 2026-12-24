import { audio, Behavior, type Controller2DAccess, type Entity, input, math, rng, time, vars, world } from 'retro32';

/** The numbers of two tiles of the island: a bush, and what is left of it. */
const BUSH = 61;
const CUT = 62;
/** Seconds in which the mouse stands still when it swings the needle. */
const SWING = 0.2;

/**
 * The mouse. The stick or the arrow keys make it walk, and one button does everything else: it talks to whoever stands in front of the mouse,
 * opens what can be opened, and swings the needle when there is nothing of that kind.
 *
 * To change how it plays, select "Mouse" and look at the Inspector. How fast it walks is in "Character controller 2D".
 */
export default class Mouse extends Behavior<{
  /** How many hearts it has when a new game begins. @min 1 @max 8 */
  hearts?: number;
  /** Seconds in which nothing can hurt it after something did. @min 0 @max 5 */
  safe?: number;
  /** Seconds from one swing of the needle to the next. @min 0.2 @max 3 */
  again?: number;
  /** How far away a chest or a signpost may be, in pixels. @min 8 @max 64 */
  reach?: number;
  /** How often there is a heart in a bush: 0 for never, 1 for always. @min 0 @max 1 */
  luck?: number;
}> {
  /** Where it looks: one of the four sides, as a step of one pixel. */
  lookX = 0;
  lookY = 1;
  /** Seconds that are left: of the swing, until the next one, of being thrown back, of nothing being able to hurt it, of holding something up. */
  swinging = 0;
  wait = 0;
  thrown = 0;
  safe = 0;
  proud = 0;

  onStart(): void {
    if (vars.get('hearts') === undefined) {
      vars.set('most', this.props.hearts ?? 3);
      vars.set('hearts', this.props.hearts ?? 3);
    }
  }

  onUpdate(dt: number): void {
    const [body, at] = [this.entity.controller2D, this.entity.transform2D];
    if (!body || !at) return;
    this.swinging -= dt;
    this.wait -= dt;
    this.thrown -= dt;
    this.safe -= dt;
    this.proud -= dt;
    // Whoever gives it something sets `proud`, and it holds it up for a moment.
    if (vars.get('proud') === true) {
      vars.set('proud', false);
      this.proud = 1.2;
    }
    const plays = vars.get('state') === 'play';
    // While it does not listen to the stick, it is slowed down, or thrown back by what hurt it.
    body.enabled = plays && this.swinging <= 0 && this.thrown <= 0 && this.proud <= 0;
    if (body.enabled) this.turn();
    if (plays) this.act();
    // Whoever touches it and hurts writes its own number into `hurtBy`.
    const foe = world.get(Number(vars.get('hurtBy') ?? 0));
    vars.set('hurtBy', 0);
    if (foe && plays) this.hurt(body, foe);
    this.show(body);
  }

  /** It looks where it goes. When it goes to two sides at once, it does not turn its head for that. */
  turn(): void {
    const stick = input.axis('move');
    const [x, y] = [stick.x > 0.3 ? 1 : stick.x < -0.3 ? -1 : 0, stick.y > 0.3 ? -1 : stick.y < -0.3 ? 1 : 0];
    if ((x === 0 && y === 0) || (x !== 0 && x === this.lookX) || (y !== 0 && y === this.lookY)) return;
    this.lookX = x;
    this.lookY = x === 0 ? y : 0;
  }

  act(): void {
    const thing = this.proud > 0 ? undefined : this.inFront();
    vars.set('front', thing?.id ?? 0);
    if (!input.pressed('interact')) return;
    // The thing with this number does what it does: that is in its own script.
    if (thing) vars.set('used', thing.id);
    else if (vars.get('needle') === true && this.wait <= 0 && this.proud <= 0) this.swing();
  }

  /** The nearest thing with the tag "thing" on the side where the mouse looks. */
  inFront(): Entity | undefined {
    const at = this.entity.transform2D;
    if (!at) return undefined;
    let found: Entity | undefined;
    let nearest = this.props.reach ?? 30;
    for (const thing of world.withTag('thing')) {
      const its = thing.transform2D;
      if (!its) continue;
      const [dx, dy] = [its.x - at.x, its.y - at.y];
      const far = math.sqrt(dx * dx + dy * dy);
      const ahead = dx * this.lookX + dy * this.lookY;
      if (far < nearest && ahead > far * 0.6) {
        found = thing;
        nearest = far;
      }
    }
    return found;
  }

  /** The needle is a prefab with a trigger that is there for a moment. What it hits is hurt, by its own script. */
  swing(): void {
    const at = this.entity.transform2D;
    if (!at) return;
    this.swinging = SWING;
    audio.play('slash');
    this.wait = this.props.again ?? 0.35;
    const [x, y] = [at.x + this.lookX * 14, at.y - 8 + this.lookY * 14];
    const needle = world.spawn('swing', { x, y });
    needle?.playSprite(`swing-${this.side()}`);
    if (needle?.sprite) needle.sprite.flipX = this.lookX < 0;
    this.cut(x, y);
  }

  /** Bushes are tiles of the island. A heart falls out of some of them. */
  cut(x: number, y: number): void {
    const map = world.find('Island')?.tilemap2D;
    if (!map) return;
    for (const [dx, dy] of [
      [-7, -7],
      [7, -7],
      [-7, 7],
      [7, 7],
    ] as const) {
      const { column, row } = map.cellAt(x + dx, y + dy);
      if (map.get(column, row) !== BUSH) continue;
      map.set(column, row, CUT);
      audio.play('break', { volume: 0.5 });
      const middle = map.centerOf(column, row);
      world.spawn('leaves', middle);
      if (rng.chance(this.props.luck ?? 0.2)) world.spawn('heart', { x: middle.x, y: middle.y + 4 });
    }
  }

  hurt(body: Controller2DAccess, foe: Entity): void {
    const [at, its] = [this.entity.transform2D, foe.transform2D];
    if (!at || !its || this.safe > 0 || this.proud > 0) return;
    this.safe = this.props.safe ?? 1.2;
    this.thrown = 0.22;
    const [dx, dy] = [at.x - its.x, at.y - its.y];
    const far = Math.max(math.sqrt(dx * dx + dy * dy), 1);
    body.velocityX = (dx / far) * 220;
    body.velocityY = (dy / far) * 220;
    vars.set('shake', 1);
    audio.play('hurt');
    vars.set('hearts', Number(vars.get('hearts')) - 1);
    if (Number(vars.get('hearts')) <= 0) {
      vars.set('state', 'back');
      audio.music('defeat');
    }
  }

  side(): string {
    return this.lookX !== 0 ? 'side' : this.lookY > 0 ? 'down' : 'up';
  }

  show(body: Controller2DAccess): void {
    const [sprite, at] = [this.entity.sprite, this.entity.transform2D];
    if (!sprite || !at) return;
    // Whoever is further down is in front of the others.
    sprite.order = Math.round(at.y);
    sprite.flipX = this.lookX < 0;
    // It blinks as long as nothing can hurt it.
    sprite.visible = this.safe <= 0 || time.tick % 8 < 5;
    const walks = body.velocityX * body.velocityX + body.velocityY * body.velocityY > 100;
    if (this.proud > 0 || this.thrown > 0 || vars.get('state') === 'back') {
      sprite.flipX = false;
      this.entity.playSprite(this.proud > 0 ? 'proud' : 'hurt');
    } else if (this.swinging > 0) this.entity.playSprite(`swing-${this.side()}`);
    else this.entity.playSprite(`${walks ? 'walk' : 'wait'}-${this.side()}`);
  }
}
