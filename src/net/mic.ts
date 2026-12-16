import type { Mic } from './types';

/**
 * What to show for a person who may have the room open in several tabs. Each tab sends its own
 * sound, so a person is never shown as muted while one of their tabs is live or not yet known.
 */
export function micOfPerson(tabs: readonly (Mic | null)[]): Mic | null {
  if (tabs.includes('on')) return 'on';
  if (tabs.length === 0 || tabs.includes(null)) return null;
  return tabs.includes('muted') ? 'muted' : 'off';
}
