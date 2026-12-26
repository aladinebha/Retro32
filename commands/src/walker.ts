/** The script that `character.create` gives to a character that the player moves. It belongs to the project from then on, to be read and changed. */
export const WALKER_SCRIPT = `/**
 * Shows what a 3D character is doing: it stands, walks, runs, jumps or falls. The character is moved by its CharacterController3D (its speed and how high
 * it jumps are there); this script only chooses the movement that fits, and plays the steps as fast as the character goes, so that its feet do not slide.
 */
import { Behavior, math } from 'retro32';

export default class Walker extends Behavior<{
  /** Metres a second at which the steps of the walk are as they were made. @min 0.1 @max 20 */
  walkSpeed?: number;
  /** Metres a second at which the steps of the run are as they were made. @min 0.1 @max 40 */
  runSpeed?: number;
  /** The movement for standing still, if it is not called "idle". */
  idle?: string;
  /** The movement for walking, if it is not called "walk". */
  walk?: string;
  /** The movement for running, if it is not called "run". */
  run?: string;
  /** The movement for going up in a jump, if it is not called "jump". */
  jump?: string;
  /** The movement for coming down, if it is not called "fall". */
  fall?: string;
}> {
  onUpdate(): void {
    const body = this.entity.controller3D;
    const animation = this.entity.animation;
    if (!body || !animation) return;

    if (!body.grounded) {
      animation.speed = 1;
      // An animal has no movement for falling: it stays as it jumped.
      if (body.velocityY > 0 || !animation.play(this.props.fall ?? 'fall')) animation.play(this.props.jump ?? 'jump');
      return;
    }

    const pace = math.sqrt(body.velocityX * body.velocityX + body.velocityZ * body.velocityZ);
    const walk = this.props.walkSpeed ?? 1.4;
    const run = this.props.runSpeed ?? 4.1;
    if (pace < 0.15) {
      // One that has no movement for standing stops in the middle of a step.
      animation.speed = animation.play(this.props.idle ?? 'idle') ? 1 : 0;
    } else if (pace >= (walk + run) / 2 && animation.play(this.props.run ?? 'run')) {
      animation.speed = pace / run;
    } else {
      animation.speed = pace / walk;
      animation.play(this.props.walk ?? 'walk');
    }
  }
}
`;

/** The script that `sprite.createHero` gives to a 2D character that the player moves. */
export const WALKER_2D_SCRIPT = `/**
 * Shows what a 2D character is doing: it stands, walks, jumps or falls. The character is moved by its CharacterController2D (its speed and how high it
 * jumps are there); this script only plays the clip of the sprite sheet that fits, and turns the picture to the side where the character goes.
 *
 * A clip that the sheet does not have is left out: without "fall" the character shows "jump" until it lands, and without both it goes on as it did.
 */
import { Behavior } from 'retro32';

export default class Walker2D extends Behavior<{
  /** The clip for standing still. */
  idle?: string;
  /** The clip for walking. */
  walk?: string;
  /** The clip for going up in a jump. */
  jump?: string;
  /** The clip for coming down. */
  fall?: string;
  /** On if the pictures of the sheet look to the left. */
  looksLeft?: boolean;
  /** On in a game that is seen from above: "walk-up" and "walk-down" are played instead of "walk" if the sheet has them, and whoever is further down is in front. */
  fromAbove?: boolean;
}> {
  /** Seen from above: '-up' when its back is seen, '-down' when its face is seen, and nothing when it goes to a side. */
  side = '';

  onUpdate(): void {
    const body = this.entity.controller2D;
    const sprite = this.entity.sprite;
    if (!body || !sprite) return;
    const x = Math.abs(body.velocityX);
    const y = Math.abs(body.velocityY);
    const idle = this.props.idle ?? 'idle';
    const walk = this.props.walk ?? 'walk';
    let turned = body.facingLeft;

    if (this.props.fromAbove) {
      const walks = x > 8 || y > 8;
      if (walks) this.side = y > x ? (body.velocityY < 0 ? '-up' : '-down') : '';
      const clip = (walks ? walk : idle).replace('-side', '');
      // From the front and from behind there is no left or right.
      if (this.side !== '' && this.entity.playSprite(clip + this.side)) turned = this.props.looksLeft === true;
      else this.entity.playSprite(walks ? walk : idle);
      sprite.order = Math.round(this.entity.transform2D?.y ?? 0);
    } else if (body.grounded || body.coyote > 0) {
      this.entity.playSprite(x > 8 ? walk : idle);
    } else if (body.velocityY < 0 || !this.entity.playSprite(this.props.fall ?? 'fall')) {
      this.entity.playSprite(this.props.jump ?? 'jump');
    }
    sprite.flipX = turned !== (this.props.looksLeft === true);
  }
}
`;
