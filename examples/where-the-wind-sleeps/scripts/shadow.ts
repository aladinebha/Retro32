import { Behavior, math, physics, world } from 'retro32';

/** A round shadow under the hero. It shows where a jump is going to end, so it is always straight below, whatever the sun does. */
export default class Shadow extends Behavior<{
  /** How wide it is when the hero stands, in metres. @min 0.1 @max 5 */
  wide?: number;
}> {
  onUpdate(): void {
    const [me, mesh, hero] = [this.entity.transform3D, this.entity.mesh, world.find('Hero')];
    const at = hero?.transform3D;
    if (!me || !mesh || !at) return;
    const below = physics.raycast3D({ x: at.x, y: at.y + 0.5, z: at.z }, { x: 0, y: -1, z: 0 }, { maxDistance: 30, ignore: hero });
    mesh.visible = below !== undefined;
    if (!below) return;
    me.x = at.x;
    me.y = below.point.y + 0.03;
    me.z = at.z;
    const size = (this.props.wide ?? 0.9) * math.clamp(1 - (at.y - below.point.y) * 0.12, 0.4, 1);
    [me.scaleX, me.scaleZ] = [size, size];
  }
}
