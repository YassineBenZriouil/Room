// The game table of one stay in a room. It lives outside React, so re-renders cannot open a second one.
import { HOLD_MS, type RoomSession } from '../net';
import { createTable, type TableEngine } from '../table';

export interface GameTable {
  subscribe: (listener: () => void) => () => void;
  /** Null until the session knows who this browser is, which takes a moment. */
  getEngine: () => TableEngine | null;
  close: () => void;
}

export function openGameTable(session: RoomSession): GameTable {
  const listeners = new Set<() => void>();
  let engine: TableEngine | null = null;
  let stopWaiting = () => {};

  const open = () => {
    const link = session.getTableLink();
    if (!link || engine) return;
    stopWaiting();
    engine = createTable({ link, holdMs: HOLD_MS });
    for (const listener of [...listeners]) listener();
  };
  stopWaiting = session.subscribe(open);
  open();

  // A refresh must not lose the last strokes of a drawing.
  const save = () => engine?.flush();
  window.addEventListener('pagehide', save);

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getEngine: () => engine,
    close: () => {
      stopWaiting();
      window.removeEventListener('pagehide', save);
      engine?.dispose();
    },
  };
}
