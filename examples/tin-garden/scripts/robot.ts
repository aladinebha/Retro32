import { audio, Behavior, type Controller2DAccess, type Entity, input, math, time, vars, world } from 'retro32';

/** Seconds in which a press that came a little too early still counts when the robot lands. */
const EARLY = 0.12;

/**
 * The robot. The stick or the arrow keys make it walk, and the jump button makes it jump: whoever holds the button jumps higher.
 *
 * To change how it plays, select "Robot" and look at the Inspector. How fast it walks and how high it jumps is in "Character controller 2D".
 */
export default class Robot extends Behavior<{
  /** How many hearts it has. @min 1 @max 5 */
  hearts?: number;
  /** Seconds in which nothing can hurt it after something did. @min 0 @max 5 */
  safe?: number;
  /** The tile that hurts: the number of the thorns in the picture of the garden, or -1 for none. @min -1 @max 255 */
  thorns?: number;
  /** Whoever falls below this height has fallen into a gap, in pixels from the top of the level. @min 0 @max 4000 */
  floor?: number;
}> {
  /** Seconds that are left: for a press that came too early, of being hurt, of nothing being able to hurt it, of watering, of having landed. */
  early = 0;
  ouch = 0;
  safe = 0;
  watering = 0;
  landing = 0;
  stood = true;

  onStart(): void {
    const at = this.entity.transform2D;
    vars.set('most', this.props.hearts ?? 3);
    vars.set('hearts', this.props.hearts ?? 3);
    // Where it comes back to: here, until it finds a fountain.
    vars.set('backX', at?.x ?? 0);
    vars.set('backY', at?.y ?? 0);
  }

  onUpdate(dt: number): void {
    const [body, at] = [this.entity.controller2D, this.entity.transform2D];
    if (!body || !at) return;
    this.early -= dt;
    this.ouch -= dt;
    this.safe -= dt;
    this.watering -= dt;
    this.landing -= dt;
    // When it stops listening to the buttons, it still falls and lands.
    body.enabled = vars.get('state') === 'play';
    if (body.enabled) {
      this.jump(body);
      if (this.inThorns(at.x, at.y)) this.hurt(at.x - (body.facingLeft ? -8 : 8));
      if (at.y > (this.props.floor ?? 290)) this.fall();
    }
    if (body.grounded && !this.stood) {
      this.landing = 0.1;
      audio.play('land');
      this.puff();
    }
    this.stood = body.grounded;
    this.look(body);
  }

  /** The engine makes it jump from the ground. This does the rest: a press that came a moment too early, and jumps from a mushroom. */
  jump(body: Controller2DAccess): void {
    if (input.pressed('jump')) {
      if (this.stood) {
        this.puff();
        audio.play('jump');
      } else this.early = EARLY;
    }
    if (body.grounded && this.early > 0) this.leap(body, input.down('jump') ? 1 : 0.7);
    // The engine takes half of the speed away when the button is let go. After a mushroom it gets it back.
    if (input.released('jump') && vars.get('thrown') === true && body.velocityY < 0) body.velocityY *= 2;
    if (body.grounded || body.velocityY > 0) vars.set('thrown', false);
  }

  leap(body: Controller2DAccess, part: number): void {
    body.velocityY = -body.jumpSpeed * part;
    body.grounded = false;
    body.coyote = 0;
    this.early = 0;
  }

  /** Everything that it can touch is a trigger with a tag. What happens to the thing itself is in the thing's own script. */
  onTriggerEnter(other: Entity): void {
    const [body, at, its] = [this.entity.controller2D, this.entity.transform2D, other.transform2D];
    if (!body || !at || !its || vars.get('state') !== 'play') return;
    if (other.hasTag('flower')) this.watering = 0.35;
    if (!other.hasTag('beetle')) return;
    if (body.velocityY > 0 && at.y < its.y - 4) {
      // It came from above: the beetle is flat, and the robot bounces off it.
      world.spawn('flat-beetle', { x: its.x, y: its.y });
      other.destroy();
      audio.play('hit');
      this.leap(body, input.down('jump') ? 1 : 0.65);
    } else this.hurt(its.x);
  }

  inThorns(x: number, y: number): boolean {
    const [map, thorns] = [world.find('Garden')?.tilemap2D, this.props.thorns ?? -1];
    if (!map || thorns < 0) return false;
    return [-4, 4].some((side) => {
      const { column, row } = map.cellAt(x + side, y - 4);
      return map.get(column, row) === thorns;
    });
  }

  /** Something at `from` hurt it: a heart is gone, and it is thrown back. */
  hurt(from: number): void {
    const [body, at] = [this.entity.controller2D, this.entity.transform2D];
    if (!body || !at || this.safe > 0) return;
    this.safe = this.props.safe ?? 1.5;
    this.ouch = 0.4;
    audio.play('hurt');
    this.leap(body, 0.6);
    body.velocityX = at.x < from ? -170 : 170;
    vars.set('shake', 1);
    vars.set('hearts', Number(vars.get('hearts')) - 1);
    if (Number(vars.get('hearts')) <= 0) vars.set('state', 'back');
  }

  /** It fell into a gap. That costs a heart, and it goes back to the last fountain. */
  fall(): void {
    audio.play('lose');
    vars.set('hearts', Number(vars.get('hearts')) - 1);
    vars.set('state', 'back');
  }

  puff(): void {
    const at = this.entity.transform2D;
    if (at) world.spawn('dust', { x: at.x, y: at.y });
  }

  look(body: Controller2DAccess): void {
    const sprite = this.entity.sprite;
    if (!sprite) return;
    sprite.flipX = body.facingLeft;
    // It blinks as long as nothing can hurt it.
    sprite.visible = this.safe <= 0 || time.tick % 8 < 5;
    const speed = math.sqrt(body.velocityX * body.velocityX);
    if (vars.get('state') === 'leave') this.entity.playSprite('glad');
    else if (this.ouch > 0) this.entity.playSprite('hurt');
    else if (!body.grounded) this.entity.playSprite(body.velocityY < 0 ? 'up' : 'down');
    else if (this.watering > 0) this.entity.playSprite('water');
    else if (this.landing > 0 && speed < 20) this.entity.playSprite('land');
    else this.entity.playSprite(speed > 8 ? 'walk' : 'wait');
  }
}
