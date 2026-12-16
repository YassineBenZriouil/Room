import { isFields, isWhole } from '../games/check';
import type { Store } from './store';

/** How long another tab of mine may take to come back after a refresh, or to answer. */
const TAB_WAIT_MS = 5_000;
const ASK_EVERY_MS = 1_000;

export type ClaimMessage = { readonly t: 'claim'; readonly at: number; readonly ask: boolean };

/**
 * Decides which one of my tabs plays. Only that tab hosts, sends moves and runs the secrets.
 * It is the tab where I last did something, and it stays that through a refresh. All my tabs run
 * on one computer, so their clocks agree.
 */
export function createTabs(
  me: string,
  store: Store,
  now: () => number,
  wake: (at: number) => void,
  tell: (message: ClaimMessage) => void,
) {
  const saved = store.read('claim');
  let mine = isWhole(saved, 0, Number.MAX_SAFE_INTEGER) ? saved : 0;
  // My other tabs. `at` is null until the tab has said.
  const others = new Map<string, { at: number | null; since: number; asked: number }>();
  // A newer tab that has gone, perhaps only to refresh.
  let gone = { at: 0, until: now() + TAB_WAIT_MS };
  let active = false;

  const decide = (): boolean => {
    const time = now();
    const known = [...others].filter(([, each]) => each.at !== null);
    if (known.some(([tab, { at }]) => at! > mine || (at === mine && tab < me))) return false;
    const waits = [...others.values()].filter((each) => each.at === null).map((each) => each.since + TAB_WAIT_MS);
    if (mine === 0 || gone.at > mine) waits.push(gone.until);
    const until = Math.max(0, ...waits);
    if (until <= time) return true;
    wake(until);
    return false;
  };

  return {
    isActive: () => active,
    update: (tabs: readonly string[]) => {
      const time = now();
      for (const [tab, { at }] of others) {
        if (tabs.includes(tab)) continue;
        others.delete(tab);
        if (at !== null && at >= gone.at) gone = { at, until: time + TAB_WAIT_MS };
      }
      for (const tab of tabs) {
        if (tab === me) continue;
        const other = others.get(tab) ?? { at: null, since: time, asked: -Infinity };
        others.set(tab, other);
        if (other.at !== null || time - other.since > TAB_WAIT_MS) continue;
        if (time - other.asked >= ASK_EVERY_MS) {
          other.asked = time;
          tell({ t: 'claim', at: mine, ask: true });
        }
        wake(other.asked + ASK_EVERY_MS);
      }
      active = decide();
    },
    /** Makes this the tab that plays. */
    claim: () => {
      if (active && mine > 0) return;
      mine = Math.max(now(), mine, gone.at, ...[...others.values()].map(({ at }) => at ?? 0)) + 1;
      store.write('claim', mine);
      active = true;
      tell({ t: 'claim', at: mine, ask: false });
    },
    /** Only for messages from my own tabs. */
    receive: (message: unknown, tab: string) => {
      if (!isFields(message) || !isWhole(message.at, 0, Number.MAX_SAFE_INTEGER)) return;
      const other = others.get(tab) ?? { since: now(), asked: -Infinity };
      others.set(tab, { ...other, at: message.at });
      if (message.ask === true) tell({ t: 'claim', at: mine, ask: false });
    },
  };
}
