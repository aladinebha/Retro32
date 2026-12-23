import { Behavior, type Entity, math, vars, world } from 'retro32';

/** The moon, as soon as it is out of the king. It rises a little, shines, and waits for the mouse. */
export default class Moon extends Behavior {
  age = 0;
  y = 0;
  talks = false;

  onStart(): void {
    this.y = this.entity.transform2D?.y ?? 0;
  }

  onUpdate(dt: number): void {
    const [at, sprite, mouse] = [this.entity.transform2D, this.entity.sprite, world.find('Mouse')?.transform2D];
    if (!at || !sprite || !mouse) return;
    this.age += dt;
    const up = math.clamp(this.age / 1.5, 0, 1);
    at.y = this.y - up * 26 + math.sin(this.age * 2) * 2;
    at.scaleX = 0.4 + up * 0.4;
    at.scaleY = at.scaleX;
    sprite.frame = this.age > 1.8 ? 1 : 0;
    const [dx, dy] = [mouse.x - at.x, mouse.y - this.y - 16];
    if (this.age < 2.4 || this.talks || dx * dx + dy * dy > 40 * 40) return;
    this.talks = true;
    world.find('Talk')?.dialogue?.play('island', 'moon');
  }

  /** Every script hears when a talk is over. After this one, the moon takes the mouse with it. */
  onDialogueEnd(_dialogue: string, _player: Entity): void {
    if (!this.talks || vars.get('state') !== 'play') return;
    vars.set('next', 'end');
    vars.set('place', '');
    vars.set('state', 'way');
  }
}
