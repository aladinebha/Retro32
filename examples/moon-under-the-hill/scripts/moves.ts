/** What the mouse, the slimes and their king have in common. This script is not on anything in the scene: the others import from it. */
import { type Controller2DAccess, math } from 'retro32';

interface Place {
  x: number;
  y: number;
}

/** From one place to another: how far it is in pixels, and in which direction. `x` and `y` are a step of one pixel that way. */
export function wayTo(from: Place, to: Place): { far: number; x: number; y: number } {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  // Never less than one, so that nothing is divided by zero when both are in the same place.
  const far = Math.max(math.sqrt(dx * dx + dy * dy), 1);
  return { far, x: dx / far, y: dy / far };
}

/** Goes that way, so fast in pixels per second. */
export function go(body: Controller2DAccess, way: Place, speed: number): void {
  body.velocityX = way.x * speed;
  body.velocityY = way.y * speed;
}

export function stop(body: Controller2DAccess): void {
  body.velocityX = 0;
  body.velocityY = 0;
}
