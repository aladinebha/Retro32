/**
 * Gem Garden: collect every gem in a small 3D arena. Falling off the edge
 * returns the player to the start. A blob shadow follows the player on
 * whatever surface a downward raycast finds.
 *
 * This is the Phase 2 game rules (core/crates/samples/src/gem_garden.rs)
 * written as a script. `pnpm test` runs both and compares the world after
 * every step of the recorded playthroughs, so the two stay identical.
 *
 * Arithmetic that feeds the shadow is rounded to 32 bits with `Math.fround`
 * where the engine would round it, which is what keeps the two identical to
 * the last bit.
 */
import { audio, Behavior, type Entity, input, math, physics, vars, world } from 'retro32';

const f32 = Math.fround;
const SHADOW_LIFT = f32(0.02);
const SHADOW_RANGE = 20;

function count(name: string): number {
  const v = vars.get(name);
  return typeof v === 'number' ? v : 0;
}

/** Shows a number as a digit of the font atlas (frames 0 to 9). */
function setDigit(e: Entity | undefined, value: number): void {
  const sprite = e?.sprite;
  if (sprite) sprite.frame = Math.min(value, 9);
}

function setVisible(e: Entity | undefined, visible: boolean): void {
  const sprite = e?.sprite;
  if (sprite) sprite.visible = visible;
}

export default class Player extends Behavior<{
  /** The size of the shadow under the hero, in metres. @min 0 @max 3 */
  shadowScale?: number;
}> {
  private shadow: Entity | undefined;
  private hudCollected: Entity | undefined;
  private hudTotal: Entity | undefined;
  private hudClear: Entity | undefined;
  private hudPress: Entity | undefined;
  private stood = false;

  onStart(): void {
    this.shadow = world.find('Player shadow');
    this.hudCollected = world.find('HUD collected');
    this.hudTotal = world.find('HUD total');
    this.hudClear = world.find('HUD clear');
    this.hudPress = world.find('HUD press');
    const at = this.entity.transform3D;
    if (at && vars.get('spawn') === undefined) vars.set('spawn', [at.x, at.y, at.z]);
    vars.set('total', count('collected') + world.withTag('gem').length);
    vars.set('collected', count('collected'));
    vars.set('falls', count('falls'));
    vars.set('won', vars.get('won') === true);
    this.placeShadow();
    this.refresh();
  }

  onTriggerEnter(other: Entity): void {
    if (!other.alive) return;
    if (other.hasTag('gem')) {
      vars.set('collected', count('collected') + 1);
      audio.play('coin');
      other.destroy();
      if (count('collected') === count('total') && vars.get('won') !== true) {
        vars.set('won', true);
        audio.music('victory');
        const controller = this.entity.controller3D;
        if (controller) controller.enabled = false;
      }
    } else if (other.hasTag('hazard')) {
      this.respawn();
    }
  }

  onUpdate(): void {
    const c = this.entity.controller3D;
    if (c && c.velocityY > 0 && this.stood) audio.play('jump');
    this.stood = c?.grounded === true;
    this.placeShadow();
    this.refresh();
    if (vars.get('won') === true && input.pressed('confirm')) {
      // A new run starts from a clean slate.
      for (const name of ['collected', 'total', 'falls', 'won', 'spawn']) vars.delete(name);
      world.reloadScene();
    }
  }

  private respawn(): void {
    vars.set('falls', count('falls') + 1);
    audio.play('lose');
    const spawn = vars.get('spawn');
    const [x = 0, y = 0, z = 0] = Array.isArray(spawn) ? spawn : [];
    this.entity.teleport(x, y, z);
    const c = this.entity.controller3D;
    if (c) {
      c.velocityX = 0;
      c.velocityY = 0;
      c.velocityZ = 0;
      c.grounded = false;
      c.coyote = 0;
    }
    // The shadow jumps with the player instead of sliding across the arena.
    const shadow = this.shadow?.transform3D;
    if (shadow) this.shadow?.teleport(shadow.x, shadow.y, shadow.z);
  }

  /** Puts the shadow where a ray straight down from the player lands; it shrinks with height and hides when nothing is below. */
  private placeShadow(): void {
    const shadow = this.shadow;
    const at = this.entity.transform3D;
    if (!shadow || !at) return;
    const hit = physics.raycast3D(
      { x: at.worldX, y: f32(at.worldY + f32(0.1)), z: at.worldZ },
      { x: 0, y: -1, z: 0 },
      { maxDistance: SHADOW_RANGE, ignore: this.entity },
    );
    const mesh = shadow.mesh;
    if (mesh) mesh.visible = hit !== undefined;
    const t = shadow.transform3D;
    if (hit && t) {
      t.x = hit.point.x;
      t.y = f32(hit.point.y + SHADOW_LIFT);
      t.z = hit.point.z;
      const base = f32(this.props.shadowScale ?? 1);
      const s = f32(base * math.clamp(f32(1 - f32(hit.distance * 0.25)), f32(0.4), 1));
      t.scaleX = s;
      t.scaleY = 1;
      t.scaleZ = s;
    }
  }

  /** Updates the HUD and the status values the game reports. */
  private refresh(): void {
    setDigit(this.hudCollected, count('collected'));
    setDigit(this.hudTotal, count('total'));
    const won = vars.get('won') === true;
    setVisible(this.hudClear, won);
    setVisible(this.hudPress, won);
    const at = this.entity.transform3D;
    if (at) vars.set('player', [at.x, at.y, at.z]);
  }
}
