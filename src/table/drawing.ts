import type { Json, PlayerId } from '../games';
import { isFields, isWhole } from '../games/check';
import { drawerSeat, type DrawState } from '../games/draw/state';
import { applyStroke, emptyDrawing, replayMessages, type Drawing, type StrokeMessage } from '../games/draw/strokes';
import type { Sender } from './link';
import { keepNewest } from '../room/remember';
import type { Store } from './store';

/** Waits this long for a late message before asking for the whole drawing. */
const GAP_MS = 300;
const ASK_MS = 1_500;
const SLOW_ASK_MS = 10_000;
const FAST_ASKS = 5;
/** The drawer says how far the drawing is, so that a lost last message is noticed. */
const HEAD_MS = 4_000;
const SAVE_MS = 500;
/** About 8 KB. */
const REPLAY_BATCH = 8;
const MAX_PARTS = 500;
const MAX_WAITING = 500;
const MAX_ANSWERED = 50;

const MESSAGE_TYPES = ['ink', 'ink-head', 'ink-ask', 'ink-all'];
export const isDrawingMessage = (type: unknown): boolean => MESSAGE_TYPES.some((each) => each === type);

/** The draw game on the table, and whether this tab is the one that draws. */
export type DrawView = { readonly table: string; readonly state: DrawState; readonly amDrawer: boolean };

/**
 * This browser's copy of the drawing. Only the drawer's playing tab adds to it, and numbers every
 * message within the turn. The others apply each number once and in order, and ask the drawer for
 * the whole drawing when one is missing.
 */
export function createDrawing(
  me: Sender,
  store: Store,
  now: () => number,
  wake: (at: number) => void,
  send: (message: Json, to: PlayerId | null) => void,
) {
  let view: DrawView | null = null;
  let table: string | null = null;
  let drawing = emptyDrawing(0);
  /** The tab that the drawing came from, and its number of messages this turn. */
  let source: string | null = null;
  let count = 0;

  let waiting = new Map<number, unknown>();
  let waitingFrom: string | null = null;
  let parts = new Map<number, readonly unknown[]>();
  let partsKey = '';
  /** When to ask for the whole drawing. Null if nothing is missing. */
  let askAt: number | null = null;
  let asks = 0;
  let headAt: number | null = null;
  let saveAt: number | null = null;
  let restored = false;
  const answered = new Map<string, number>();

  const drawer = (state: DrawState) => state.players[drawerSeat(state)] ?? null;

  const save = () => {
    saveAt = null;
    if (table !== null) store.write('drawing', { table, count, drawing } as unknown as Json);
  };

  const reset = (turn: number) => {
    drawing = emptyDrawing(turn);
    source = null;
    count = 0;
    waiting = new Map();
    waitingFrom = null;
    parts = new Map();
    partsKey = '';
    askAt = null;
    asks = 0;
    headAt = null;
  };

  /** The drawer's own copy from before a refresh. Checked, because it is only text in storage. */
  const restore = (state: DrawState): boolean => {
    const saved = store.read('drawing');
    if (!isFields(saved) || saved.table !== table || !isWhole(saved.count, 1, Number.MAX_SAFE_INTEGER)) return false;
    const kept = saved.drawing as Drawing;
    if (!isFields(kept) || kept.turn !== state.turn || !Array.isArray(kept.strokes) || !kept.strokes.every(isFields)) return false;
    try {
      const copy = rebuild(state, replayMessages(kept), drawer(state)!);
      if (!copy) return false;
      drawing = copy;
    } catch {
      return false;
    }
    source = me.tab;
    count = saved.count;
    return true;
  };

  const need = (delay: number) => {
    askAt ??= now() + delay;
  };

  const follow = (from: PlayerId) => {
    if (!view) return;
    while (waiting.has(count + 1)) {
      const outcome = applyStroke(view.state, drawing, waiting.get(count + 1), from);
      waiting.delete(count + 1);
      // The drawer applied it, so a copy that cannot is not the same drawing.
      if (!outcome.ok) return need(0);
      drawing = outcome.drawing;
      count++;
    }
    for (const n of waiting.keys()) if (n <= count) waiting.delete(n);
    if (waiting.size > 0) need(GAP_MS);
    else askAt = null;
  };

  const head = () => {
    if (!view) return;
    send({ t: 'ink-head', table: view.table, turn: view.state.turn, count }, null);
    headAt = view.state.phase === 'draw' ? now() + HEAD_MS : null;
  };

  const receive = (message: Readonly<Record<string, unknown>>, from: Sender) => {
    if (!view || message.table !== view.table || message.turn !== view.state.turn) return;
    if (message.t === 'ink-ask') {
      const time = now();
      if (!view.amDrawer || time - (answered.get(from.tab) ?? -Infinity) < GAP_MS) return;
      answered.delete(from.tab);
      answered.set(from.tab, time);
      keepNewest(answered, MAX_ANSWERED);
      const all = replayMessages(drawing);
      const of = Math.ceil(all.length / REPLAY_BATCH);
      for (let part = 0; part < of; part++) {
        const messages = all.slice(part * REPLAY_BATCH, (part + 1) * REPLAY_BATCH);
        send({ t: 'ink-all', table: view.table, turn: view.state.turn, count, part, of, messages }, from.person);
      }
      return;
    }
    // Everything else comes from the drawer, and the playing tab of the drawer is the source itself.
    if (view.amDrawer || from.person !== drawer(view.state)) return;

    if (message.t === 'ink') {
      const { n } = message;
      if (!isWhole(n, 1, Number.MAX_SAFE_INTEGER)) return;
      if (source === null && count === 0 && askAt === null) source = from.tab;
      if (from.tab === source && n <= count) return;
      if (from.tab !== waitingFrom) waiting = new Map();
      waitingFrom = from.tab;
      if (waiting.size < MAX_WAITING) waiting.set(n, message.message);
      if (from.tab === source) follow(from.person);
      else need(GAP_MS);
      return;
    }

    if (!isWhole(message.count, 0, Number.MAX_SAFE_INTEGER)) return;
    if (message.t === 'ink-head') {
      if (from.tab !== source ? message.count > 0 || count > 0 : message.count > count) need(GAP_MS);
      return;
    }

    const { part, of, messages } = message;
    if (!isWhole(of, 1, MAX_PARTS) || !isWhole(part, 0, of - 1)) return;
    if (!Array.isArray(messages) || messages.length > REPLAY_BATCH) return;
    // An older copy than what is here already, from before a live message.
    if (from.tab === source && message.count < count) return;
    const key = `${from.tab} ${message.count} ${of}`;
    if (key !== partsKey) parts = new Map();
    partsKey = key;
    parts.set(part, messages);
    if (parts.size < of) return;
    const whole = Array.from({ length: of }, (_, i) => parts.get(i)!).flat();
    parts = new Map();
    const copy = rebuild(view.state, whole, from.person);
    if (!copy) return;
    drawing = copy;
    count = message.count;
    source = from.tab;
    askAt = null;
    asks = 0;
    if (waitingFrom !== source) waiting = new Map();
    waitingFrom = source;
    follow(from.person);
  };

  return {
    get: () => drawing,
    save: () => {
      if (saveAt !== null) save();
    },
    receive,

    update: (next: DrawView | null, isHere: (person: PlayerId) => boolean) => {
      view = next;
      if (!next) return;
      const { state, amDrawer } = next;
      const time = now();
      if (table !== next.table || drawing.turn !== state.turn) {
        if (saveAt !== null) save();
        table = next.table;
        reset(state.turn);
        restored = false;
        // Someone who saw the turn begin has missed nothing.
        if (state.phase !== 'choose') need(0);
      }
      if (amDrawer) {
        askAt = null;
        // Others may have received a little more than was saved, so they compare at once.
        if (!restored && count === 0 && restore(state)) headAt = time;
        restored = true;
      } else {
        headAt = null;
      }

      const from = drawer(state);
      if (askAt !== null && from !== null && state.phase !== 'over') {
        if (askAt <= time && isHere(from)) {
          send({ t: 'ink-ask', table: next.table, turn: state.turn }, from);
          askAt = time + (++asks < FAST_ASKS ? ASK_MS : SLOW_ASK_MS);
        }
        if (askAt > time) wake(askAt);
      }
      if (headAt !== null && headAt <= time) head();
      if (headAt !== null) wake(headAt);
      if (saveAt !== null && saveAt <= time) save();
      if (saveAt !== null) wake(saveAt);
    },

    /** The person drew something. False if it was refused, for example because the paper is full. */
    draw: (message: StrokeMessage): boolean => {
      if (!view?.amDrawer) return false;
      const outcome = applyStroke(view.state, drawing, message, me.person);
      if (!outcome.ok) return false;
      drawing = outcome.drawing;
      source = me.tab;
      count++;
      send({ t: 'ink', table: view.table, turn: view.state.turn, n: count, message }, null);
      // Soon after a pause, and sometimes during a long stroke.
      headAt ??= now() + HEAD_MS;
      saveAt ??= now() + SAVE_MS;
      return true;
    },
  };
}

function rebuild(state: DrawState, messages: readonly unknown[], from: PlayerId): Drawing | null {
  let copy = emptyDrawing(state.turn);
  for (const message of messages) {
    const outcome = applyStroke(state, copy, message, from);
    if (!outcome.ok) return null;
    copy = outcome.drawing;
  }
  return copy;
}
