/** What the map and the panel beside it both read. */
import { type Gap, gapsIn } from '@retro32/commands';
import { useMemo } from 'preact/hooks';
import type { PlayState } from '../../play-session.ts';
import { useSelected } from '../../use-store.ts';
import type { Tools } from './part-edits.ts';

export const revisionOf = (s: { revision: number }): number => s.revision;
/** What the game that is running reports about itself, as text. */
export const statusOf = (s: PlayState): string | undefined => s.stats?.status;

/** The gaps, worked out again only when the project has changed. */
export function useGaps({ host }: Tools): readonly Gap[] {
  const revision = useSelected(host.state, revisionOf);
  return useMemo(() => gapsIn(host.project, host.files), [host, revision]);
}
