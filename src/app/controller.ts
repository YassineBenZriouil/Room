// Which screen is shown, and the one open session with its call. It lives outside React, so StrictMode's double
// mounting and re-renders can never join a room twice.
import { startCall, type Call, type StartCall } from '../audio/call';
import type { Connect, Mic, RoomSession } from '../net/types';
import { createRoomCode, readHash } from '../room/code';
import { openGameTable, type GameTable } from './gameTable';
import { FORGET_KEY, forgetDevice, forgetTab, loadInside, loadMic, loadName, loadSound, saveInside, saveMic, saveName, saveSound } from './storage';
import { keepAwakeDuring } from './wakeLock';

export type View =
  | { screen: 'start' }
  | { screen: 'damaged' }
  | { screen: 'privacy' }
  | { screen: 'name'; code: string }
  | { screen: 'room'; code: string; session: RoomSession; call: Call; table: GameTable };

export interface Controller {
  subscribe: (listener: () => void) => () => void;
  getView: () => View;
  createRoom: () => void;
  /** The name must already be clean. Call it from a click, so the browser may ask for the microphone. */
  join: (name: string, withMic: boolean) => void;
  joinAgain: () => void;
  leave: () => void;
  /** Removes everything this browser keeps about the person. Rooms in other tabs are left too. */
  forget: () => void;
  dispose: () => void;
}

export function createController(
  connect: Connect,
  reloadPage = () => location.reload(),
  openCall: StartCall = startCall,
): Controller {
  const listeners = new Set<() => void>();
  const joinedHere = new Set<string>();
  let view: View = { screen: 'start' };
  let letSleep = () => {};

  const show = (next: View) => {
    view = next;
    for (const listener of [...listeners]) listener();
  };

  const closeSession = () => {
    if (view.screen !== 'room') return;
    // First, so the recording light goes off at once.
    view.call.stop();
    view.table.close();
    letSleep();
    void view.session.leave();
  };

  const enter = (code: string, name: string, choice: Mic, mayAsk: boolean) => {
    closeSession();
    saveInside(code);
    saveMic(choice);
    // Trystero keeps one peerId per page load, and relays repeat the last minute of messages. Going
    // back into a room as the same peer can therefore get stuck on old offers for a minute. A new
    // page load is a new peer, and followHash() brings it straight back in.
    if (joinedHere.has(code) && navigator.onLine) {
      reloadPage();
      return;
    }
    joinedHere.add(code);
    const session = connect({ code, name });
    const call = openCall(session, { choice, mayAsk, onChoice: saveMic, sound: loadSound(), onSound: saveSound });
    letSleep = keepAwakeDuring(session);
    show({ screen: 'room', code, session, call, table: openGameTable(session) });
  };

  const followHash = () => {
    const route = readHash(location.hash);
    if (route.kind === 'room' && 'code' in view && view.code === route.code) return;
    closeSession();
    if (route.kind === 'room') {
      const name = loadName();
      if (name && loadInside() === route.code) {
        enter(route.code, name, loadMic(), false);
        return;
      }
      saveInside(null);
      show({ screen: 'name', code: route.code });
      return;
    }
    saveInside(null);
    show({ screen: route.kind === 'none' ? 'start' : route.kind });
  };

  const clearTab = () => {
    // First, because closing a game still saves the drawing.
    closeSession();
    forgetTab();
  };
  // Another tab forgot this device. What this one still knows would be written again later.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== FORGET_KEY || event.newValue === null) return;
    clearTab();
    history.replaceState(null, '', location.pathname);
    reloadPage();
  };

  window.addEventListener('storage', onStorage);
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
    join: (name, withMic) => {
      if (view.screen !== 'name') return;
      saveName(name);
      enter(view.code, name, withMic ? 'on' : 'off', true);
    },
    joinAgain: () => {
      if (view.screen !== 'room') return;
      const { status, reason, selfName } = view.session.getSnapshot();
      // No relay was reached, so a reload would only risk losing the page as well. A file that
      // failed to load is different: browsers try it again only on a new page.
      if (status === 'unavailable' && reason !== 'files') joinedHere.delete(view.code);
      enter(view.code, selfName, view.call.getChoice(), true);
    },
    leave: () => {
      saveInside(null);
      closeSession();
    },
    forget: () => {
      clearTab();
      forgetDevice();
    },
    dispose: () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('hashchange', followHash);
      closeSession();
    },
  };
}
