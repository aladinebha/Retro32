import { Behavior, type Entity, world } from 'retro32';

/** A place that has something to say: when the hero walks into it, some words appear for a while. It needs a collider that is a trigger. */
export default class Whisper extends Behavior<{
  /** The words. */
  says?: string;
  /** How long they stay, in seconds. @min 1 @max 60 */
  stays?: number;
  /** Whether they appear only once. */
  once?: boolean;
}> {
  left = 0;
  said = false;

  onTriggerEnter(other: Entity): void {
    const words = world.find('Whisper')?.text2D;
    if (other.name !== 'Hero' || !words || (this.said && (this.props.once ?? true))) return;
    this.said = true;
    this.left = this.props.stays ?? 4;
    words.text = this.props.says ?? '';
  }

  onUpdate(dt: number): void {
    if (this.left <= 0) return;
    this.left -= dt;
    const words = world.find('Whisper')?.text2D;
    if (this.left <= 0 && words && words.text === (this.props.says ?? '')) words.text = '';
  }
}
