import { Behavior, math, physics, vars, world } from 'retro32';

/** Where the camera stands, seen from what it looks at: across, up, back. The project has the first one, in "Camera". */
const OVER_THE_HERO = [0, 9.2, 3.2] as const;
const TITLE = [0.7, 1.9, 5.2] as const;
const AT_THE_WIND = [0, 3.4, 11.5] as const;

/**
 * The place that the camera follows. It goes along with the hero, but softly, and not up and down with every jump. When something stands between the camera and the hero,
 * the camera looks from above. In the end it shows the wind.
 */
export default class View extends Behavior<{
  /** How quickly it comes along: 1 is lazy, 20 is stiff. @min 0.5 @max 60 */
  quick?: number;
}> {
  /** Where the camera was put in the editor. */
  usual: readonly [number, number, number] | undefined;

  onUpdate(dt: number): void {
    const [me, hero, camera] = [this.entity.transform3D, world.find('Hero'), world.find('Camera')?.camera3D];
    const [at, body] = [hero?.transform3D, hero?.controller3D];
    if (!me || !at || !body || !camera) return;
    this.usual ??= [camera.offsetX, camera.offsetY, camera.offsetZ];
    const state = vars.get('state');
    const wind = world.find('Wind')?.transform3D;

    let to = { x: at.x, y: at.y, z: at.z };
    let from: readonly [number, number, number] = state === 'title' ? TITLE : this.usual;
    let quick = this.props.quick ?? 8;
    if (state === 'home' && wind) {
      to = { x: wind.x, y: wind.y + 0.6, z: wind.z + 3 };
      from = AT_THE_WIND;
      quick = 1.5;
    } else if (this.hidden(at)) from = OVER_THE_HERO;

    const part = math.clamp(dt * quick, 0, 1);
    me.x = math.lerp(me.x, to.x, part);
    me.z = math.lerp(me.z, to.z, part);
    // While the hero is in the air, the camera waits; but it never lets the hero fall out of the picture.
    if (body.grounded || state === 'home') me.y = math.lerp(me.y, to.y, math.clamp(dt * math.clamp(quick, 0, 5), 0, 1));
    else if (state === 'play') me.y = math.clamp(me.y, to.y - 1.6, to.y + 1);

    const turn = math.clamp(dt * 2.5, 0, 1);
    camera.offsetX = math.lerp(camera.offsetX, from[0], turn);
    camera.offsetY = math.lerp(camera.offsetY, from[1], turn);
    camera.offsetZ = math.lerp(camera.offsetZ, from[2], turn);
  }

  /** Whether something solid is between the hero and the place where the camera usually is. */
  hidden(at: { x: number; y: number; z: number }): boolean {
    const [x, y, z] = this.usual ?? [0, 1, 1];
    const far = math.sqrt(x * x + y * y + z * z);
    const hit = physics.raycast3D(
      { x: at.x, y: at.y + 0.9, z: at.z },
      { x: x / far, y: y / far, z: z / far },
      { maxDistance: far * 0.8, ignore: world.find('Hero') },
    );
    return hit !== undefined;
  }
}
