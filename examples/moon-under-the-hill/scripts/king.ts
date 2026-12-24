import { audio, Behavior, type Controller2DAccess, type Entity, math, vars, world } from 'retro32';

type Doing = 'sleeps' | 'sits' | 'flat' | 'hops' | 'lands' | 'spits' | 'hurt' | 'melts';

/**
 * The king of the slimes. It hops to the mouse, and after some hops it opens its mouth, and a small slime comes out: that is the moment to hit it.
 * The fewer hearts it has, the less it rests. It has swallowed the moon.
 */
export default class King extends Behavior<{
  /** How many hits it takes. @min 1 @max 50 */
  hearts?: number;
  /** How fast it goes while it is in the air, in pixels per second. @min 0 @max 400 */
  hop?: number;
  /** Seconds between two hops at the beginning; in the end it is less than half of that. @min 0 @max 10 */
  rest?: number;
  /** How many hops it does before a small slime comes out. @min 1 @max 20 */
  hops?: number;
  /** How many small slimes there may be at a time. @min 0 @max 10 */
  children?: number;
  /** It sleeps until the mouse is so near, in pixels. @min 0 @max 400 */
  sees?: number;
}> {
  hearts = 1;
  doing: Doing = 'sleeps';
  left = 0;
  hopped = 0;

  onStart(): void {
    this.hearts = this.props.hearts ?? 8;
  }

  onUpdate(dt: number): void {
    const [body, at, sprite] = [this.entity.controller2D, this.entity.transform2D, this.entity.sprite];
    const its = world.find('Mouse')?.transform2D;
    if (!body || !at || !sprite || !its) return;
    body.enabled = false;
    sprite.order = Math.round(at.y);
    const talk = world.find('Talk')?.dialogue;
    const [dx, dy] = [its.x - at.x, its.y - at.y];
    const far = Math.max(math.sqrt(dx * dx + dy * dy), 1);
    this.bar();
    if (talk?.playing) return;

    if (this.doing === 'sleeps') {
      if (far > (this.props.sees ?? 100)) return;
      this.begin('sits', 0.5, 'sits');
      // It says that only once, even if the mouse has to come back.
      if (vars.get('met') !== true) talk?.play('island', 'king');
      vars.set('met', true);
      audio.music('battle');
      return;
    }
    // It is wider than it is deep.
    if (this.doing !== 'melts' && math.sqrt(dx * dx + dy * dy * 2.5) < 27) vars.set('hurtBy', this.entity.id);
    this.left -= dt;
    if (this.left <= 0) this.goOn(body, dx / far, dy / far);
  }

  /** What comes after what. */
  goOn(body: Controller2DAccess, x: number, y: number): void {
    const at = this.entity.transform2D;
    if (this.doing === 'sits' || this.doing === 'hurt') {
      const spits = this.hopped >= (this.props.hops ?? 3) && world.withTag('slime').length < (this.props.children ?? 2);
      if (spits) this.begin('spits', 0.9, 'spits');
      else this.begin('flat', 0.4, 'flat');
      this.stop(body);
    } else if (this.doing === 'flat') {
      this.begin('hops', 0.55, 'hops');
      this.hopped += 1;
      body.velocityX = x * (this.props.hop ?? 130);
      body.velocityY = y * (this.props.hop ?? 130);
    } else if (this.doing === 'hops') {
      this.begin('lands', 0.25, 'lands');
      this.stop(body);
      vars.set('shake', 0.7);
      audio.play('land', { pitch: 0.6, volume: 1.4 });
      if (at) for (const side of [-24, 24]) world.spawn('dust', { x: at.x + side, y: at.y });
    } else if (this.doing === 'spits') {
      this.hopped = 0;
      if (at) world.spawn('small-slime', { x: at.x + x * 30, y: at.y + 6 + y * 24 });
      this.rest();
    } else if (this.doing === 'lands') this.rest();
    else if (this.doing === 'melts') this.free();
  }

  rest(): void {
    const part = this.hearts / (this.props.hearts ?? 8);
    this.begin('sits', (this.props.rest ?? 1.1) * (0.4 + 0.6 * part), 'sits');
  }

  begin(what: Doing, seconds: number, clip: string): void {
    this.doing = what;
    this.left = seconds;
    this.entity.playSprite(clip);
  }

  stop(body: Controller2DAccess): void {
    body.velocityX = 0;
    body.velocityY = 0;
  }

  /** The needle hit it. */
  onTriggerEnter(other: Entity): void {
    const [body, at, its] = [this.entity.controller2D, this.entity.transform2D, world.find('Mouse')?.transform2D];
    if (!other.hasTag('needle') || !body || !at || !its || ['sleeps', 'hurt', 'melts'].includes(this.doing)) return;
    this.hearts -= 1;
    audio.play('hit', { pitch: 0.8 });
    world.spawn('flash', { x: (at.x + its.x) / 2, y: (at.y + its.y) / 2 - 12 });
    vars.set('shake', 0.5);
    this.stop(body);
    if (this.hearts > 0) {
      this.begin('hurt', 0.35, 'hurt');
      body.velocityX = at.x < its.x ? -70 : 70;
      return;
    }
    // Without the king, the others are only puddles.
    this.begin('melts', 1.4, 'melts');
    for (const slime of world.withTag('slime')) {
      const where = slime.transform2D;
      if (where) world.spawn('puddle', { x: where.x, y: where.y });
      slime.destroy();
    }
  }

  /** The moon is out. What is left of the king is a puddle with a crown. */
  free(): void {
    const at = this.entity.transform2D;
    if (at) world.spawn('moon', { x: at.x, y: at.y - 16 });
    vars.set('free', true);
    audio.play('splash', { pitch: 0.6 });
    audio.music('victory');
    this.left = 1e9;
  }

  /** How much is left of its hearts, on the screen. */
  bar(): void {
    const awake = this.doing !== 'sleeps' && this.hearts > 0 && world.find('Talk')?.dialogue?.playing !== true;
    for (const part of world.withTag('bar')) {
      if (part.sprite) part.sprite.visible = awake;
      if (part.text2D) part.text2D.visible = awake;
    }
    const red = world.find('King bar')?.transform2D;
    if (red) red.scaleX = (this.hearts / (this.props.hearts ?? 8)) * 4;
  }
}
