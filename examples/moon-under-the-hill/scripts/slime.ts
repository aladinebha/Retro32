import { audio, Behavior, type Entity, math, rng, vars, world } from 'retro32';

/** Seconds of a hop: it makes itself flat, and then it is in the air. */
const FLAT = 0.3;
const AIR = 0.4;

/** A slime sits, hops, and sits again. When it sees the mouse, it hops to it. Whoever touches it is hurt. */
export default class Slime extends Behavior<{
  /** How many hits it takes. @min 1 @max 20 */
  hearts?: number;
  /** How fast it goes while it is in the air, in pixels per second. @min 0 @max 400 */
  hop?: number;
  /** Seconds between two hops; now and then a little more. @min 0 @max 10 */
  rest?: number;
  /** How far it can see, in pixels. @min 0 @max 400 */
  sees?: number;
  /** The prefab that it leaves behind, such as "heart" or "key"; nothing if it is empty. */
  leaves?: string;
  /** How often it leaves it: 0 for never, 1 for always. @min 0 @max 1 */
  luck?: number;
}> {
  hearts = 1;
  /** What it does, and for how many more seconds. */
  doing: 'sits' | 'flat' | 'hops' | 'hurt' = 'sits';
  left = 0;

  onStart(): void {
    this.hearts = this.props.hearts ?? 1;
    this.left = rng.range(0.2, 1.4);
  }

  onUpdate(dt: number): void {
    const [body, at, sprite] = [this.entity.controller2D, this.entity.transform2D, this.entity.sprite];
    const mouse = world.find('Mouse');
    const its = mouse?.transform2D;
    if (!body || !at || !sprite || !its) return;
    // A controller that is switched off does not listen to the stick. It goes where the script says.
    body.enabled = false;
    sprite.order = Math.round(at.y);
    // Everybody stands still while somebody talks.
    if (world.find('Talk')?.dialogue?.playing) {
      body.velocityX = 0;
      body.velocityY = 0;
      return;
    }
    const [dx, dy] = [its.x - at.x, its.y - at.y];
    const far = Math.max(math.sqrt(dx * dx + dy * dy), 1);
    if (far < 13 && this.doing !== 'hurt') vars.set('hurtBy', this.entity.id);

    this.left -= dt;
    if (this.left > 0) return;
    if (this.doing === 'sits') this.begin('flat', FLAT, 'flat');
    else if (this.doing === 'flat') {
      this.begin('hops', AIR, 'hops');
      const turn = rng.range(0, math.TAU);
      const [x, y] = far < (this.props.sees ?? 90) ? [dx / far, dy / far] : [math.cos(turn), math.sin(turn)];
      body.velocityX = x * (this.props.hop ?? 70);
      body.velocityY = y * (this.props.hop ?? 70);
    } else {
      this.begin('sits', (this.props.rest ?? 0.8) * rng.range(0.7, 1.5), 'sits');
      body.velocityX = 0;
      body.velocityY = 0;
    }
  }

  begin(what: 'sits' | 'flat' | 'hops' | 'hurt', seconds: number, clip: string): void {
    this.doing = what;
    this.left = seconds;
    this.entity.playSprite(clip);
  }

  /** The needle hit it. */
  onTriggerEnter(other: Entity): void {
    const [body, at, its] = [this.entity.controller2D, this.entity.transform2D, world.find('Mouse')?.transform2D];
    if (!other.hasTag('needle') || !body || !at || !its || this.doing === 'hurt') return;
    this.hearts -= 1;
    audio.play('hit', { at: this.entity });
    world.spawn('flash', { x: at.x, y: at.y - 8 });
    if (this.hearts <= 0) {
      this.burst(at.x, at.y);
      return;
    }
    // It flies away from the mouse.
    this.begin('hurt', 0.25, 'hurt');
    const [dx, dy] = [at.x - its.x, at.y - its.y];
    const far = Math.max(math.sqrt(dx * dx + dy * dy), 1);
    body.velocityX = (dx / far) * 160;
    body.velocityY = (dy / far) * 160;
  }

  burst(x: number, y: number): void {
    audio.play('splash', { at: { x, y } });
    vars.set('slimes', Number(vars.get('slimes') ?? 0) + 1);
    world.spawn(this.entity.hasTag('golden') ? 'golden-puddle' : 'puddle', { x, y });
    world.spawn('drops', { x, y: y - 6 });
    if (this.props.leaves && rng.chance(this.props.luck ?? 0.4)) world.spawn(this.props.leaves, { x, y });
    this.entity.destroy();
  }
}
