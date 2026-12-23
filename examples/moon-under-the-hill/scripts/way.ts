import { Behavior, type Entity, vars } from 'retro32';

/** A way to another place: a door, some steps, the end of a map. Whoever walks into it comes out there. */
export default class Way extends Behavior<{
  /** The scene that it leads to. */
  next?: string;
  /** The name of the entity in that scene where the mouse comes out. It should not be on a way itself. */
  place?: string;
}> {
  onTriggerEnter(other: Entity): void {
    if (!other.hasTag('mouse') || vars.get('state') !== 'play') return;
    vars.set('next', this.props.next ?? 'main');
    vars.set('place', this.props.place ?? '');
    vars.set('state', 'way');
  }
}
