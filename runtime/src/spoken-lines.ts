/**
 * In which order the recorded lines of a story are heard. A long game has thousands of recordings, and a player hears each of them once: so none is read
 * before it is close. The beginnings of dialogues are, and while a line is heard, those that may come after it.
 */
import { everyStep, type Story } from '@retro32/protocol/story';

/** So many recordings of the same passage are got ready while one is heard. */
const AHEAD = 3;

export class SpokenLines {
  /** The first recording of each dialogue. */
  readonly openings: ReadonlySet<string>;
  /** What may be heard after a recording, the next one first. */
  private readonly next = new Map<string, readonly string[]>();

  constructor(story: Story | undefined) {
    const openings = new Set<string>();
    /** The recordings of a passage, and the passages that it leads to, in the order of the text. */
    const passages = new Map<string, { voices: string[]; goes: string[] }>();
    for (const d of story?.dialogues ?? []) {
      for (const p of d.passages) {
        const found = { voices: [] as string[], goes: [] as string[] };
        const goes = (to: string | undefined): void => {
          if (to !== undefined) found.goes.push(to.includes('/') ? to : `${d.id}/${to}`);
        };
        for (const { step } of everyStep(p.steps)) {
          if (step.type === 'say' && step.voice !== undefined) found.voices.push(step.voice);
          if (step.type === 'go') goes(step.to);
          if (step.type === 'choose') for (const c of step.choices) goes(c.go);
        }
        passages.set(`${d.id}/${p.id}`, found);
      }
      const first = passages.get(`${d.id}/${d.passages[0]?.id}`)?.voices[0];
      if (first !== undefined) openings.add(first);
    }
    for (const { voices, goes } of passages.values()) {
      const after = goes.flatMap((to) => passages.get(to)?.voices[0] ?? []);
      voices.forEach((voice, i) => {
        const near = voices.slice(i + 1, i + 1 + AHEAD);
        // Where it goes on is only close when the passage is nearly over.
        const more = near.length < AHEAD ? after : [];
        this.next.set(voice, [...new Set([...(this.next.get(voice) ?? []), ...near, ...more])]);
      });
    }
    this.openings = openings;
  }

  /** What may be heard soon after this recording. */
  after(voice: string): readonly string[] {
    return this.next.get(voice) ?? [];
  }

  /** Whether it is the recording of a line. */
  has(sound: string): boolean {
    return this.next.has(sound);
  }
}
