import { audio, Behavior, type Controller2DAccess, type Entity, input, physics, time, vars, world } from 'retro32';

/** Seconds in which a tap that came a little too early still counts when the fox lands. */
const EARLY = 0.12;

/**
 * The fox. It runs by itself and gets faster. A tap, a click or the space bar makes it jump: a short press is a small jump, and
 * another tap in the air is a somersault.
 *
 * To change how it plays, select "Fox" and look at its settings in the Inspector. How high it jumps is in "Character controller 2D":
 * jump speed and gravity.
 */
export default class Fox extends Behavior<{
  /** How fast a run begins, in pixels per second. @min 40 @max 300 */
  startSpeed?: number;
  /** How much faster the fox gets in every second. @min 0 @max 20 */
  faster?: number;
  /** The fastest that it ever runs. @min 60 @max 400 */
  topSpeed?: number;
  /** How often it can jump again while it is in the air. @min 0 @max 5 */
  airJumps?: number;
  /** How often it may stumble before the run is over. @min 1 @max 5 */
  hearts?: number;
  /** A heart comes back for so many berries; 0 for never. @min 0 @max 100 */
  berriesForHeart?: number;
}> {
  speed = this.props.startSpeed ?? 110;
  jumpsLeft = 0;
  /** What the engine asks before it lets the fox jump: did it stand on something a moment ago? */
  stood = true;
  running = false;
  spinning = false;
  /** Seconds that are left: for a tap that came too early, of being hurt, and of nothing being able to hurt it. */
  early = 0;
  hurt = 0;
  safe = 0;

  onStart(): void {
    vars.set('hearts', this.props.hearts ?? 3);
    vars.set('berries', 0);
    vars.set('speed', this.speed);
  }

  onUpdate(dt: number): void {
    const [body, at] = [this.entity.controller2D, this.entity.transform2D];
    if (!body || !at) return;
    body.enabled = vars.get('state') === 'run';
    if (!body.enabled) {
      body.velocityX = 0;
      this.entity.playSprite(vars.get('state') === 'over' ? 'hurt' : 'wait');
      return;
    }

    // Something that stops the fox takes its speed away. So a fox that ran and does not any more has run into something.
    if (this.running && body.velocityX === 0) this.bump(body);
    if (at.y > 230) this.fallen(body);
    this.speed = Math.min(this.speed + (this.props.faster ?? 2) * dt, this.props.topSpeed ?? 240);
    vars.set('speed', this.speed);
    body.velocityX = this.speed;
    this.running = true;

    this.jump(body, dt);
    this.look(body);
    this.hurt -= dt;
    this.safe -= dt;
  }

  /** The engine makes the fox jump from the ground. This does the rest: jumps in the air, and taps that came a moment too early. */
  jump(body: Controller2DAccess, dt: number): void {
    this.early -= dt;
    if (input.pressed('jump')) {
      if (this.stood) {
        this.puff('dust');
        audio.play('jump');
      } else if (this.jumpsLeft > 0) {
        this.jumpsLeft--;
        this.spinning = true;
        this.leap(body, 0.9);
        audio.play('jump', { pitch: 1.3 });
        this.puff('dust');
      } else this.early = EARLY;
    }
    if (body.grounded) {
      if (!this.stood) {
        this.puff('dust');
        audio.play('land');
      }
      this.spinning = false;
      this.jumpsLeft = this.props.airJumps ?? 1;
      if (this.early > 0) this.leap(body, input.down('jump') ? 1 : 0.7);
    }
    this.stood = body.grounded || body.coyote > 0;
  }

  leap(body: Controller2DAccess, part: number): void {
    body.velocityY = -body.jumpSpeed * part;
    body.grounded = false;
    body.coyote = 0;
    this.early = 0;
  }

  /** The fox ran into a rock, a log or a step. */
  bump(body: Controller2DAccess): void {
    const at = this.entity.transform2D;
    if (!at) return;
    // It only just touched the edge with its feet: that is good enough, so it gets a leg up.
    if (!physics.raycast2D({ x: at.x, y: at.y - 8 }, { x: 1, y: 0 }, { maxDistance: 16, ignore: this.entity })) {
      at.y -= 8;
      return;
    }
    this.stumble();
    this.leap(body, 0.8);
  }

  /** The fox fell into a gap. A gust of wind carries it up and on to the next firm ground. */
  fallen(body: Controller2DAccess): void {
    const [at, map] = [this.entity.transform2D, world.find('Ground')?.tilemap2D];
    if (!at || !map) return;
    this.stumble(true);
    const firm = (column: number): boolean => [6, 7, 8, 9, 10].some((row) => map.get(column, row) >= 0);
    let column = map.cellAt(at.x, 0).column + 1;
    while (!firm(column) || !firm(column + 1) || !firm(column + 2)) column++;
    this.entity.teleport(map.centerOf(column + 1, 0).x, 0);
    body.velocityY = 0;
  }

  stumble(always = false): void {
    if (this.safe > 0 && !always) return;
    const hearts = Number(vars.get('hearts')) - 1;
    vars.set('hearts', hearts);
    vars.set('shake', 1);
    audio.play('hurt');
    this.hurt = 0.5;
    this.safe = 1.8;
    this.speed = Math.max(this.speed * 0.7, this.props.startSpeed ?? 110);
    if (hearts <= 0) vars.set('state', 'over');
  }

  /** Berries and crows are triggers: the fox runs through them, and this is called. */
  onTriggerEnter(other: Entity): void {
    if (other.hasTag('crow')) this.stumble();
    if (!other.hasTag('berry')) return;
    const berries = Number(vars.get('berries')) + 1;
    vars.set('berries', berries);
    const every = this.props.berriesForHeart ?? 25;
    const hearts = Number(vars.get('hearts'));
    if (every > 0 && berries % every === 0 && hearts < (this.props.hearts ?? 3)) {
      vars.set('hearts', hearts + 1);
      audio.play('power-up');
    }
    // Berries that are eaten one after the other are a little tune.
    audio.play('coin', { volume: 0.7, pitch: 1 + (berries % 5) * 0.12 });
    world.spawn('sparkle', { x: other.transform2D?.x ?? 0, y: (other.transform2D?.y ?? 0) - 7 });
    other.destroy();
  }

  puff(what: string): void {
    world.spawn(what, { x: (this.entity.transform2D?.x ?? 0) - 8, y: this.entity.transform2D?.y ?? 0 });
  }

  look(body: Controller2DAccess): void {
    const inTheAir = this.spinning ? 'spin' : body.velocityY < 0 ? 'up' : 'down';
    this.entity.playSprite(this.hurt > 0 ? 'hurt' : !body.grounded ? inTheAir : this.speed > 170 ? 'gallop' : 'run');
    // It blinks as long as nothing can hurt it.
    if (this.entity.sprite) this.entity.sprite.visible = this.safe <= 0 || time.tick % 8 < 5;
  }
}
