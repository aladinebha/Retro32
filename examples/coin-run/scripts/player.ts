/**
 * Coin Run: collect every coin, then touch the flag. Falling into a pit
 * returns the player to the start; collected coins stay collected.
 *
 * This is the Phase 2 game rules (core/crates/samples/src/coin_run.rs)
 * written as a script. `pnpm test` runs both and compares the world after
 * every step of the recorded playthroughs, so the two stay identical.
 *
 * Game state lives in `vars` (it shows up in the game status and survives a
 * hot reload of this file); the HUD entities are found by name when the
 * scene starts.
 */
import { audio, Behavior, type Entity, input, vars, world } from 'retro32';

/** Horizontal speed (px/s) above which the run cycle plays. */
const RUN_THRESHOLD = 5;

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

export default class Player extends Behavior {
  private hudCollected: Entity | undefined;
  private hudTotal: Entity | undefined;
  private hudClear: Entity | undefined;
  private hudPress: Entity | undefined;
  private stood = false;

  onStart(): void {
    this.hudCollected = world.find('HUD collected');
    this.hudTotal = world.find('HUD total');
    this.hudClear = world.find('HUD clear');
    this.hudPress = world.find('HUD press');
    const at = this.entity.transform2D;
    if (at && vars.get('spawn') === undefined) vars.set('spawn', [at.x, at.y]);
    // Coins already collected are gone from the scene, so a restarted script still counts them.
    vars.set('total', count('collected') + world.withTag('coin').length);
    vars.set('collected', count('collected'));
    vars.set('falls', count('falls'));
    vars.set('won', vars.get('won') === true);
    this.refresh();
  }

  onTriggerEnter(other: Entity): void {
    if (!other.alive) return;
    if (other.hasTag('coin')) {
      vars.set('collected', count('collected') + 1);
      audio.play('coin-sound');
      const at = other.transform2D;
      if (at) world.spawn('sparkle', { x: at.worldX, y: at.worldY });
      other.destroy();
    } else if (other.hasTag('hazard')) {
      this.respawn();
    } else if (other.hasTag('goal') && count('collected') === count('total') && vars.get('won') !== true) {
      vars.set('won', true);
      audio.music('victory');
      const controller = this.entity.controller2D;
      if (controller) controller.enabled = false;
    }
  }

  onUpdate(): void {
    const c = this.entity.controller2D;
    if (c) {
      if (c.velocityY < 0 && this.stood) audio.play('jump');
      this.stood = c.grounded;
      this.entity.playSprite(!c.grounded ? 'jump' : Math.abs(c.velocityX) > RUN_THRESHOLD ? 'run' : 'idle');
      const sprite = this.entity.sprite;
      if (sprite) sprite.flipX = c.facingLeft;
    }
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
    const [x = 0, y = 0] = Array.isArray(spawn) ? spawn : [];
    this.entity.teleport(x, y);
    const c = this.entity.controller2D;
    if (c) {
      c.velocityX = 0;
      c.velocityY = 0;
      c.grounded = false;
      c.coyote = 0;
    }
  }

  /** Updates the HUD and the status values the game reports. */
  private refresh(): void {
    setDigit(this.hudCollected, count('collected'));
    setDigit(this.hudTotal, count('total'));
    const won = vars.get('won') === true;
    setVisible(this.hudClear, won);
    setVisible(this.hudPress, won);
    const at = this.entity.transform2D;
    if (at) vars.set('player', [at.x, at.y]);
  }
}
