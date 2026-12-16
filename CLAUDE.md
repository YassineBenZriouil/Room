# CLAUDE.md

Room: open a link and talk, for 2 to 4 people, with four small games to play while talking. It is a static web app with no backend: browsers connect directly to each other (WebRTC), and public Nostr relays only introduce them, through Trystero.

`docs/PLAN.md` holds the decisions, the honest limits, the Trystero 0.27.0 facts and the ten phases. Read it before any change, work on one phase at a time, and update its status table.

## Layout

- `src/net/`: everything about the network. `types.ts` (the `RoomSession` interface), `status.ts` (the state table as one pure function), `mic.ts` (one microphone state for a person with several tabs) and `quality.ts` (good, fair or weak), `hold.ts` (keeps people who dropped in the list for `HOLD_MS`), `group.ts` (who cannot hear whom, and who gives up a place when too many got in), `retry.ts` (growing waits) and `turn.ts` (optional TURN servers) and `away.ts` (back from the background), all pure, `limits.ts` (size, rate and number of tabs), `identity.ts` (one identity per room), `clock.ts` (corrects a wrong clock before joining), `steady.ts` (the peer connection class given to Trystero, so that short drops heal), `trysteroSession.ts` (the real one), `tableLink.ts` (the game table's side of the room), `fakeSession.ts` (for tests), `index.ts` (the way in).
- `src/audio/`: the call, outside React and with no Trystero. `call.ts` joins the parts, talks to the session and is the only owner of the microphone stream, `microphone.ts` (the only `getUserMedia` call, permission and errors), `devices.ts` (lists and browser support), `settings.ts` (saved sound choices, pure), `speaking.ts` (pure threshold and hold), `meter.ts` (levels), `playback.ts` (one audio element per `peerId`), `fakeMedia.ts` (for tests).
- `src/games/`: pure rules, one folder per game. `types.ts` is the contract, `catalog.ts` lists the games, `index.ts` downloads rules when a game is chosen, and `conformance.test.ts` runs on every game.
- `src/boards/`: one React board per game, which only draws the state and reports actions. `index.ts` downloads them; `shared/` has the parts used by several.
- `src/table/`: seats, host, handover, timers, secrets and drawings, for any game and outside React. `engine.ts` is the core and `link.ts` is the only thing it needs from a network. `simulated.ts` and `testWorld.ts` are for tests.
- `src/app/`: `controller.ts` decides the screen and owns the one open session with its call and game table, outside React. `gameTable.ts` opens the table when the session is ready. `storage.ts` wraps browser storage. For phones: `wakeLock.ts`, `share.ts`, `screen.ts` (phone layout, keyboard, online) and `worker.ts` (registers the service worker, in production only).
- `src/room/`: pure rules for room codes and names, and `remember.ts` (bounded lists).
- `src/components/`, `src/App.tsx`: the screens. `GameArea.tsx` is everything around a board. React reads sessions through `useSyncExternalStore`.
- `worker/`: `sw.ts` is the service worker and `plugin.ts` writes it to `/sw.js` at the end of a build. `checks.ts` fails the build when the first load is too large or the script hash in `vercel.json` is wrong. Only a build has a worker, so check it with `npm run build` and `npm run preview`.
- `public/`: the manifest and the icons. The PNG icons are drawn from the mark in `icon.svg`: full black squares for `apple-touch-icon` and the maskable ones, where the mark is at 85%.
- `src/ybz-tokens.css`: verbatim copy of `YBZ-Design-System/dist/css/tokens.css` (1.0.0). Never edit it. Room's own values are `--room-*` in `src/room-tokens.css`.

## Network boundary

- Only `src/net` may import Trystero; ESLint blocks it elsewhere. Games, boards and the table may not import `src/net` either, also by ESLint.
- To add a game, follow `docs/ADDING_A_GAME.md`. It needs no change in `src/net` or `src/table`.
- The shared game state is a Trystero state and holds nothing secret. Clocks more than 10 seconds apart would break it, so `clock.ts` corrects `Date.now` before joining.
- Trystero is downloaded with `import()` in `trysteroSession.ts`. A normal import of it, outside types, puts it back into the first load.
- A failed module download is remembered by the browser, so trying a game again reloads the page.
- Trystero stays pinned to an exact version. It was recently rewritten, so check the installed types, not memory or old examples.
- `APP_ID` never changes after release. Nothing personal goes into code sent to relays; tests use names such as Ana and Sam.
- `steady.ts` depends on how Trystero 0.27.0 behaves. Before changing it or Trystero, read "Network drops" in the plan and measure drops of 10, 15 and 18 seconds again.
- `VITE_TURN_CONFIG` is empty by default, and public in the build. Never put a permanent password there: see `docs/TURN.md`.
- The service worker never stores anything after its installation, never logs or stores an address (the room code can be in it), and never calls `skipWaiting`: a page in a call keeps its files. `src/app/reload.ts` uses HEAD, which the worker leaves alone.
- Everything received from other people is checked before it is shown, and shown as plain text. A new `makeAction` needs an `onReceive` with a size and a rate limit, and a list that grows with people needs `keepNewest`.
- Everything Room saves starts with `room.`, so that "Forget me on this device" finds it. Saving something new, or connecting to something new, also means updating `PrivacyScreen.tsx`.
- No inline scripts or styles, and no other origins: the Content-Security-Policy in `vercel.json` blocks them.

## Commands

`npm run dev`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run preview`.

To try it, use two browser profiles or a private window on `localhost`: tabs of one profile count as one person.

## Rules

- All commits go on `main`; no branches. No AI attribution in commit messages.
- TypeScript only. Plain English, sentence case, no emoji.
- YBZ Design System: black, white and greys; `#ff3b30` only for errors; no shadows, gradients or entrance animations; left-aligned text; every value from a token. Check dark and light, at 360px, on a phone on its side (640x312) and on desktop. The phone condition is in `src/styles.css` and `src/app/screen.ts`: change both.
- Nothing may interrupt a conversation: announcements are polite, and `role="alert"` is only for what the person did or for a lost call. Single keys work only with the focus inside their board.
- The credit links to https://ybz.vercel.app. The UI never links a repository.
- Browser checks are headless: never show a window or take focus. Playwright is not a dependency; run it from outside the repo. Stop only the processes you started, by their id. To cut a call for real, send `Network.emulateNetworkConditions` with `packetLoss: 100` over CDP, and turn emulation on (with `packetLoss: 0`) before the page connects: otherwise WebRTC is not affected. Public relays are shared, so keep test runs few. For audio, use Chromium's fake microphone flags and `--mute-audio`, never the real microphone or speakers. Launch with `channel: 'chromium'`: the default headless shell gives new device ids on every page load, so saved devices look unplugged. To imitate a sleeping phone, pause the page's scripts with `Debugger.pause` while its packets are dropped; `Page.setWebLifecycleState` does not stop the timers. For WebKit against Chromium, start Chromium with `--disable-features=WebRtcHideLocalIpsWithMdns`.
- Creating a repository, deploying or adding a paid service needs the user's approval.
