import { Behavior, time, world } from 'retro32';

/** Changes how the yard looks while it is seen, and then goes into the room, which comes out of a colour. */
export default class Clock extends Behavior {
  onUpdate(): void {
    const { look, environment } = world;
    if (time.tick === 10) world.find('Sparks')?.burst(30);
    if (time.tick === 20) {
      look.fade = 0.4;
      look.fadeColor = 0x20a060ff;
      environment.light = 0x506080ff;
    }
    // Both ask again and again: the first time counts.
    if (time.tick >= 40) world.loadScene('room');
  }
}
