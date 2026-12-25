import { audio, Behavior, math, saves, type Transform3DAccess, time, vars, world } from 'retro32';

/**
 * A little breeze. It hides until the hero comes near, then flies along behind the hero, and in the end around its mother.
 *
 * To hide another one, select a breeze, copy it with Ctrl+D and put the copy somewhere else. The game counts them by itself.
 */
export default class Breeze extends Behavior<{
  /** How near the hero has to come to find it, in metres. @min 0.5 @max 6 */
  near?: number;
  /** How far it stays behind the one in front of it, in metres. @min 0.2 @max 3 */
  behind?: number;
}> {
  mood: 'hides' | 'glad' | 'flies' = 'hides';
  since = 0;
  /** The how many-th that was found, from 0. */
  place = 0;

  onStart(): void {
    // One that was found before the game was saved flies with the hero from the beginning.
    this.place = ((vars.get('row') as number[] | undefined) ?? []).indexOf(this.entity.id);
    if (this.place < 0) return;
    this.mood = 'flies';
    this.entity.animation?.play('fly');
  }

  onUpdate(dt: number): void {
    const [me, hero] = [this.entity.transform3D, world.find('Hero')?.transform3D];
    if (!me || !hero) return;
    this.since += dt;
    if (this.mood === 'hides') this.hide(me, hero);
    else if (this.mood === 'glad') this.jump(me, dt);
    else if (vars.get('state') === 'home') this.home(me, dt);
    else this.fly(me, hero, dt);
  }

  hide(me: Transform3DAccess, hero: Transform3DAccess): void {
    const far = this.look(me, hero.x - me.x, hero.y - me.y, hero.z - me.z);
    if (far > (this.props.near ?? 1.3) || vars.get('state') !== 'play') return;
    this.place = Number(vars.get('found'));
    vars.set('found', this.place + 1);
    vars.set('glad', true);
    vars.set('row', [...((vars.get('row') as number[]) ?? []), this.entity.id]);
    saves.save();
    this.mood = 'glad';
    audio.play('magic', { at: this.entity });
    this.since = 0;
    this.entity.animation?.play('hop');
  }

  /** Up into the air for joy. */
  jump(me: Transform3DAccess, dt: number): void {
    me.y += dt * 1.5;
    me.yaw += dt * 9;
    if (this.since < 0.8) return;
    this.mood = 'flies';
    this.entity.animation?.play('fly');
  }

  /** After the hero, or after the one that was found before it. */
  fly(me: Transform3DAccess, hero: Transform3DAccess, dt: number): void {
    const first = this.place === 0;
    const lead = first ? hero : (world.get((vars.get('row') as number[])[this.place - 1] ?? 0)?.transform3D ?? hero);
    const [dx, dy, dz] = [lead.x - me.x, lead.y + (first ? 0.9 : 0) - me.y, lead.z - me.z];
    const far = this.look(me, dx, dy, dz);
    const part = far > 0 ? math.clamp(((far - (this.props.behind ?? 0.6)) * 5 * dt) / far, 0, 1) : 0;
    me.x += dx * part;
    me.y += dy * part + math.sin(time.seconds * 5 + this.place) * 0.004;
    me.z += dz * part;
  }

  /** Around its mother, each at its own place in the ring. */
  home(me: Transform3DAccess, dt: number): void {
    const wind = world.find('Wind')?.transform3D;
    if (!wind) return;
    const turn = time.seconds * 1.2 + (this.place / Math.max(Number(vars.get('found')), 1)) * math.TAU;
    const [x, y, z] = [wind.x + math.cos(turn) * 4.6, wind.y + 5 + math.sin(turn * 2) * 0.5, wind.z + 1 + math.sin(turn) * 3.2];
    this.look(me, x - me.x, 0, z - me.z);
    const part = math.clamp(dt * 1.8, 0, 1);
    me.x += (x - me.x) * part;
    me.y += (y - me.y) * part;
    me.z += (z - me.z) * part;
  }

  /** Turns that way, and says how far it is. */
  look(me: Transform3DAccess, dx: number, dy: number, dz: number): number {
    if (dx * dx + dz * dz > 0.01) me.yaw = math.atan2(-dx, -dz);
    return math.sqrt(dx * dx + dy * dy + dz * dz);
  }
}
