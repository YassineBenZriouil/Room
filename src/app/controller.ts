// Which screen is shown, and the one open session. It lives outside React, so StrictMode's double
// mounting and re-renders can never join a room twice.
import type { Connect, RoomSession } from '../net/types';
import { createRoomCode, readHash } from '../room/code';
import { loadInside, loadName, saveInside, saveName } from './storage';

export type View =
  | { screen: 'start' }
  | { screen: 'damaged' }
  | { screen: 'name'; code: string }
  | { screen: 'room'; code: string; session: RoomSession };

export interface Controller {
  subscribe: (listener: () => void) => () => void;
  getView: () => View;
  createRoom: () => void;
  /** The name must already be clean. */
  join: (name: string) => void;
  joinAgain: () => void;
  leave: () => void;
  dispose: () => void;
}

export function createController(connect: Connect, reloadPage = () => location.reload()): Controller {
  const listeners = new Set<() => void>();
  const joinedHere = new Set<string>();
  let view: View = { screen: 'start' };

  const show = (next: View) => {
    view = next;
    for (const listener of [...listeners]) listener();
  };

  const closeSession = () => {
    if (view.screen === 'room') void view.session.leave();
  };

  const enter = (code: string, name: string) => {
    closeSession();
    saveInside(code);
    // Trystero keeps one peerId per page load, and relays repeat the last minute of messages. Going
    // back into a room as the same peer can therefore get stuck on old offers for a minute. A new
    // page load is a new peer, and followHash() brings it straight back in.
    if (joinedHere.has(code) && navigator.onLine) {
      reloadPage();
      return;
    }
    joinedHere.add(code);
    show({ screen: 'room', code, session: connect({ code, name }) });
  };

  const followHash = () => {
    const route = readHash(location.hash);
    if (route.kind === 'room' && 'code' in view && view.code === route.code) return;
    closeSession();
    if (route.kind === 'room') {
      const name = loadName();
      if (name && loadInside() === route.code) {
        enter(route.code, name);
        return;
      }
      saveInside(null);
      show({ screen: 'name', code: route.code });
      return;
    }
    saveInside(null);
    show({ screen: route.kind === 'damaged' ? 'damaged' : 'start' });
  };

  window.addEventListener('hashchange', followHash);
  followHash();

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getView: () => view,
    createRoom: () => {
      location.hash = createRoomCode();
      followHash();
    },
    join: (name) => {
      if (view.screen !== 'name') return;
      saveName(name);
      enter(view.code, name);
    },
    joinAgain: () => {
      if (view.screen !== 'room') return;
      const { status, selfName } = view.session.getSnapshot();
      // No relay was reached, so a reload would only risk losing the page as well.
      if (status === 'unavailable') joinedHere.delete(view.code);
      enter(view.code, selfName);
    },
    leave: () => {
      saveInside(null);
      closeSession();
    },
    dispose: () => {
      window.removeEventListener('hashchange', followHash);
      closeSession();
    },
  };
}
