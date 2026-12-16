import type { Json, PlayerId } from '../games';

const RETRY_MS = 1_000;
const MAX_TRIES = 20;

/** 'host' goes to whoever is the host when it is sent. 'note' is private, between two players. */
export type Box = 'host' | 'note';
export type Mail = { readonly t: 'mail'; readonly box: Box; readonly n: number; readonly table: string; readonly body: Json };
export type Ack = { readonly t: 'ack'; readonly box: Box; readonly n: number };

type Item = Mail & { to: PlayerId | null; tries: number; sentAt: number };

/**
 * Delivers messages in order and gets each one there, or gives up after about 20 seconds of
 * trying. One message at a time goes to each person: the next one waits for the answer.
 */
export function createOutbox(now: () => number, wake: (at: number) => void, send: (mail: Mail, to: PlayerId) => void) {
  let last = 0;
  let items: Item[] = [];

  return {
    /** Numbers are shared with moves that the host makes itself. */
    nextNumber: () => ++last,
    /** Leave out `to` for the host. */
    add: (table: string, body: Json, to: PlayerId | null = null) => {
      items.push({ t: 'mail', box: to === null ? 'host' : 'note', n: ++last, table, body, to, tries: 0, sentAt: -Infinity });
    },
    waiting: (): readonly Mail[] => items.filter((item) => item.box === 'host'),
    /** `host` is null when it is this tab, or when nobody can be reached. */
    update: (table: string | null, host: PlayerId | null, isHere: (person: PlayerId) => boolean) => {
      const time = now();
      items = items.filter((item) => item.table === table && item.tries <= MAX_TRIES);
      const busy = new Set<string>();
      for (const item of items) {
        const to = item.to ?? host;
        const line = `${item.box} ${to}`;
        if (to === null || busy.has(line)) continue;
        busy.add(line);
        if (!isHere(to)) continue;
        if (time - item.sentAt >= RETRY_MS) {
          item.sentAt = time;
          item.tries++;
          const { t, box, n, body } = item;
          send({ t, box, n, table: item.table, body }, to);
        }
        wake(item.sentAt + RETRY_MS);
      }
    },
    /** Takes out everything meant for the host, for when this tab has become the host itself. */
    takeHostMail: (): readonly Mail[] => {
      const mail = items.filter((item) => item.box === 'host');
      items = items.filter((item) => item.box !== 'host');
      return mail;
    },
    /** `from` must be the person it was sent to, so that nobody else can stop a message. */
    acknowledge: (box: unknown, n: unknown, from: PlayerId, host: PlayerId | null) => {
      items = items.filter((item) => !(item.box === box && item.n === n && from === (item.to ?? host)));
    },
  };
}
