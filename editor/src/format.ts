/** Small text helpers for the interface. */

/** A project id for a name: lower-case letters, digits and "-", 3 to 64 characters (the schema's rule). */
export function projectIdFor(name: string, random: () => string = () => Math.random().toString(16).slice(2, 6).padEnd(4, '0')): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug.length >= 3 ? slug : `${slug ? `${slug}-` : 'game-'}${random()}`.slice(0, 64);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / 1024 / 1024).toFixed(1)} MiB`;
}

/** "just now", "5 min ago", "3 h ago", or the date. */
export function formatWhen(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A clock time for "Saved 14:03". */
export function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export const KIND_LABEL = { '2d': '2D', '3d': '3D', hybrid: '2D + 3D' } as const;
