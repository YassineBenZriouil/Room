# Room: the plan

Open a link and you are in an audio call with 2 to 4 people, with small games to play together. Room is a static web app with no backend of its own: browsers talk directly to each other, and public relays only introduce them.

## Status
| # | Phase | Status |
|---|---|---|
| 1 | Open a link and see who is there | Done |
| 2 | Audio call | Done |
| 3 | Call quality and devices | Built; 15-minute call and real headset not tested yet |
| 4 | Connection resilience | Built; a real Wi-Fi drop not tested yet |
| 5 | Game framework and Connect 4 | Done |
| 6 | Draw and guess | Built; drawing with a finger or pen on a real device not tested yet |
| 7 | More games | Done |
| 8 | Mobile and PWA | Built; no real iPhone or Android phone tested yet |
| 9 | Accessibility, privacy and performance | Built; VoiceOver and a one-hour call not tested yet |
| 10 | Ship | Public at https://ybz-room.vercel.app; a call between two real networks not tested yet |

Every phase ends with something the user can try. Update this table when a phase is done.

## Decisions
| Decision | Why |
|---|---|
| **Trystero 0.27.0**, default Nostr strategy, exact version pinned | Connection setup with no server or account. 0.27 is a rewrite, so older examples are wrong. |
| **All Trystero use in `src/net`** | The relay strategy can be swapped in one place. An ESLint rule blocks the import elsewhere. |
| **Games are plug-ins with pure rules** | Rules are easy to test and know nothing about networking. |
| **Vite, React 19, strict TypeScript ~6.0.3, Vitest, ESLint** | Same tooling as Keeply-Landing and Yallerie (Vitest setup: Yallerie). |
| **YBZ Design System** | Copy `YBZ-Design-System/dist/css/tokens.css` unchanged to `src/ybz-tokens.css`, as Keeply-Landing does. Room-only values are `--room-*` tokens in their own file. |
| **Black, white and grey; `#ff3b30` only for errors** | Speaking, muted and connected states use an icon, shape or text. No emoji. |
| **Long random room code in the URL hash** | Browsers never send the hash to the web host. The code is the only key to the room: whoever has the link can join. |
| **Neutral but unique `appId`**, such as `room-` plus a fixed random suffix | No personal name. It must be unique because public relays are shared by many apps. Never change it after release, or old and new versions cannot meet. |
| **A new identity for every room** (decided in phase 9, before: one per device) | `src/net/identity.ts` gives Trystero its own key through the `identity` loader. The ID connects no two rooms, and a refresh or a second tab is still the same person. The keys of the last 20 rooms are in `localStorage` under a hash of the room code. The cost: the keys can be read by code on this page, while Trystero's own store hides them; they are worth nothing outside their room. A volume chosen for a person counts only in that room. |
| **The right time comes from Room's own web server** (phase 9) | Trystero breaks when clocks differ, see its facts below. `src/net/clock.ts` reads the `Date` header of one HEAD request before joining, and corrects `Date.now` for the page if it is more than 2 seconds off. No other service is asked, and without an answer nothing changes. |
| **Security headers in `vercel.json`, checked by the build** (phase 9) | `worker/checks.ts` fails the build if the hash of the theme script is wrong or the first load is over 115 kB compressed. |
| **Maximum 4 people** | Each person sends their audio to every other person (a mesh). |

Other project rules: credit links go to https://ybz.vercel.app, the UI never links a repository, and all work is on `main`.

## Honest limits
- **Strict networks may block direct connections.** Trystero's docs estimate 10 to 15% of connections. The fix is a TURN server, the one piece that may need a server, plus a small function to hand out short-lived credentials.
- **IP addresses are visible.** People in a room can see each other's. Relays and the default STUN servers (Google and Cloudflare) see them too.
- **Phones need HTTPS.** Not only for the microphone: Trystero needs browser crypto that exists only on HTTPS or `localhost`. A local `http://192.168...` address will not work, even in phase 1. Phone testing needs a deployment, which needs the user's approval.
- **Mobile browsers may drop the call** when the phone locks or the app goes to the background.
- **Games run by a host** must hand over or end if the host leaves.
- **Public relays can be unavailable.** Then new people cannot join, but people already connected stay connected.
- **The 4-person limit is a courtesy, not security.** Each browser enforces it for itself. Someone who changes the code in their browser can also make others believe that the room is too full, so that they leave it. Nobody can be removed from a room; the answer is a new room.
- **Drawing needs a pointer.** Everything else works with the keyboard. Someone who cannot draw can guess, and skip their turn.

## Trystero 0.27.0 facts to build on
Checked against the shipped types and code of `trystero`, `@trystero-p2p/nostr` and `@trystero-p2p/core` 0.27.0, and the repository docs. Timings were read from the code, not measured. Check them again if the version changes.

**Joining and people**
- `joinRoom({appId, maxUsers, identity}, roomId)` takes two arguments and returns a `Room` at once. A second call for a room that is already open throws. React StrictMode mounts twice, so the room must live outside component rendering.
- `await room.getSelf()` gives `{userId, peerId, ...}`. `userId` is the person; `peerId` is one page load in one tab. A refresh gives a new `peerId` and the same `userId`.
- `room.onUserJoin` and `room.onUserLeave` fire per person, `room.onPeerJoin` and `room.onPeerLeave` per tab. Each returns an unsubscribe function. Join events do not repeat for late listeners unless `{replay: true}` is passed.
- `room.getUsers()` lists other people only. **My own second tab is not in it and does not fire `onUserJoin`.** It does fire `onPeerJoin`, with my own `userId`, and it is in `room.getPeers()`.
- `room.makeUserState('profile', ...)` is for names. Only the owner can write it. Set it right after `joinRoom`, and it arrives before `onUserJoin` fires on the other side.

**Clocks, size and rate** (measured in phase 9, Chromium, real relays)
- State records stamped more than 10 seconds ahead of the receiver's clock are dropped: with 15 seconds of difference, the person with the slower clock never saw the other name. With 120 seconds, finding each other took 62 seconds in both directions, because relays are asked only for the last minute. With `clock.ts`, differences of 15, 120 and 180 seconds connect as usual, with names and games.
- An action accepts 256 MB in one message by default. `maxReceiveBytes` limits everything, also Trystero's own messages, so it must not go below the 256 KB that those may need. `action.onReceive` refuses a message before it is read; nobody is disconnected for it.
- Several tabs of one person count once for `maxUsers`, so `src/net` closes a fifth tab itself.

**Room full**
- `maxUsers: 4` counts people, including me. Full rooms report `code: 'room-full'` through `room.onError`.
- I was turned away only if `Object.keys(room.getPeers()).length === 0`. People already inside can also receive this code and must not see a "room full" screen.

**Leaving and coming back**
- `await room.leave()` tells the others straight away. Closing a tab does the same through `beforeunload`, which phones often skip.
- By itself, Trystero drops a connection 5 seconds after the browser reports it as disconnected, about 10 seconds into an outage. Room changes this (phase 4, see below).
- **Going back into the same room within about a minute needs a page reload** (measured in phase 1). Trystero keeps one `peerId` per page load and relays repeat the last 60 seconds of messages, so the returning peer can get stuck on old offers: it took up to 68 seconds. After a reload it took under half a second, so "Join again" and "Try again" on a full room reload the page and go straight back in.
- That problem is about opening the room again in the same page. A room that stays open through a network drop does not need a reload (measured in phase 4).
- There is no "reconnecting" or "reconnected" event. A returning person is a new `onUserJoin` with the same `userId`.

**Network drops** (measured in phase 4, Chromium, real relays)
- Left alone, the browser heals the same connection after an outage of up to about 15 seconds, in under 1 second. It calls the connection disconnected after 5 to 8 seconds, and failed 10 seconds later. After that, only a new connection helps.
- Trystero alone closes at about 10 seconds, in the middle of that. When one side closes and the other heals, they miss each other: 2 of 12 runs of a 10-second drop took 14 and 70 seconds.
- Relays repeat the last minute to someone who returns. A drop of more than 15 seconds then sometimes took up to 68 seconds to heal. This fits Trystero answering an offer that died with the old connection, but that was read from the code and the timing, not seen directly. It needs a drop within about a minute of the last connection. Refusing used offers and giving up stuck attempts after 10 seconds ended it.
- `src/net/steady.ts` deals with both through `rtcPolyfill`, a supported setting. Check it again when Trystero changes.
- Trystero opens its relay sockets again by itself, with waits that grow to a minute, and at once when the browser comes back online. `setRelayConnectivity('offline')` then `('auto')` forces it, and also announces me again. Calls are not touched. Doing this often makes relays answer 429.
- A connection that is replaced always gives `onPeerLeave` first, so sound and microphone state are sent again. After healing in place, nothing needs to be sent again.
- `makeUserState` values do not travel through other people: without a direct connection there is no name. So people tell each other names and who they reach.

**Audio** (checked in phase 2)
- `addStream` without a target also sends to my own other tabs, so always pass `{target: peerId}`. `onPeerStream` gives the `peerId` and `userId`.
- Two people who both send at the moment they meet connect without trouble: Trystero handles the colliding offers.
- Chromium lets a refreshed page open the microphone again without asking only if the permission was saved. Otherwise the person comes back as a listener, with "Turn on microphone".
- Sound is sent per tab, so the microphone state is too (changed in phase 3). Each tab tells every connected tab its own state with a `makeAction` request, and the answer confirms it arrived. `makeUserState` is not used for this: it holds one value per person, so a muted tab could hide a live one. A person counts as muted only when every tab has reported and none is on. My own row says "On in another tab" when that is so.
- `replaceTrack` needs no new offer and no new stream on the other side (checked in phase 3). Keep one outgoing stream for the whole call and swap the track inside it too, because `addStream` for a late joiner reads its tracks.
- `ping(id)` takes a `peerId` or `userId` and has no time limit, so `src/net` adds one.
- While a microphone is open, Chromium quietly ignores some changes to echo cancellation, noise suppression or gain for that same microphone. Stop the track first, then open it again.

**Connection state**
- There is no single status to read. `room.ready` means only that the local identity is ready. `src/net` works the state out from `getRelaySockets()`, the list of peers and `room.onError`.
- Useful error codes: `relay-failed` (every relay failed at start; it may never fire while the browser is offline, so a time limit is needed too), `peer-connect-failed` (found each other, but the direct connection was blocked), `handshake-failed`, `identity-failed`.
- **"Nobody else is here" and "someone is here but has not been found yet" look the same.** The UI must not claim to know which one it is.

## Phase 1: Open a link and see who is there
**Goal:** open a link, a second browser joins, and both see who is there. No audio and no games.

**What gets built**
- Project setup: the tooling above, design tokens, dark and light themes, `CLAUDE.md`. Scripts: `dev`, `typecheck`, `lint`, `test`, `build`, `preview`.
- Start screen: "Create a room", which makes a code with `crypto.getRandomValues` (at least 128 bits, URL-safe) and puts it in the hash. A damaged code gets a clear message.
- Name entry before joining: trimmed, 1 to 24 characters, remembered in `localStorage`. Names from other people are checked in the same way (`validate` on `makeUserState`) and shown as plain text.
- Room screen: list of people with "You" marked, "Copy link", and "Leave". If the clipboard is blocked, show the link ready to select.
- `src/net`: a small `RoomSession` interface with `subscribe`, `getSnapshot`, `setName` and `leave`. It has a Trystero version and a fake version for tests. React reads it through `useSyncExternalStore`.
- Changing the hash leaves the old room fully before joining the new one.
- A short note if the same room is open in another tab of this browser: "You also have this room open in another tab."

Connection states, always shown as text:

| State | When | What the user sees |
|---|---|---|
| Joining | No relay socket is open yet | "Connecting", for 15 seconds at most |
| Waiting | A relay is open, no other person connected | "Waiting for others. Share the link." |
| Connected | At least one other person connected | "Connected" and the list |
| Room full | `room-full` and zero peers | "This room is full", with "Try again". The session calls `leave()` first. |
| Reconnecting | Nobody can be reached, and someone was connected less than 45 seconds ago (phase 4) | "Reconnecting", and the people stay in the list |
| Relays unavailable | `relay-failed`, the browser is offline, or the 15 seconds ran out | What happened. The room stays on the screen and keeps trying; "Try again now" does it at once |
| Connection blocked | `peer-connect-failed` and that person is still not connected | "Could not connect directly to someone", without hiding people who are connected |
| Left | The user pressed "Leave" | "You left", with "Join again" |

**Tests**
- Pure logic: room codes, name rules (also for bad names from others), and every row of the state table, including `room-full` while connected, leave then return, and my own second tab.
- Trystero adapter with a mocked `joinRoom`: joins once under StrictMode, waits for `leave()` before rejoining, removes its listeners.
- Screens with the fake session: create, name, list, copy, leave, full.

**Done when**
- [x] `typecheck`, `lint`, `test` and `build` pass.
- [x] Two separate browser profiles on one computer see each other's names through the real public relays.
- [x] "Leave" removes the person on the other side promptly. Closing the tab also removes them. (Since phase 4 after 45 seconds, because closing looks the same as refreshing.)
- [x] Refreshing does not leave a duplicate person in the list.
- [x] A fifth person sees "This room is full", and the four inside see no change.
- [x] With relays blocked, the app shows an error and "Try again", not an endless wait.
- [x] Both themes work at 360px wide and on desktop, and every control works from the keyboard.

**Try it:** run `npm run dev`, create a room and copy the link. Open it in a **different browser or a private window**, not a second tab: tabs of one browser count as the same person. Use the `localhost` address.

## Phase 2: Audio call
**Goal:** people in a room can talk to each other.

**What gets built**
- "Join with microphone" and "Join without microphone". The browser asks for permission only after a click. Denied, missing and busy microphones each get a clear message, and the person can still listen.
- Send with `room.addStream(stream)` to people already there, and with `{target: peerId}` on each `onPeerJoin`. Receive with `room.onPeerStream`. Streams are kept per `peerId`.
- Audio from my own other tab is never sent or played, to avoid echo.
- Mute by turning the track off (`track.enabled = false`), shared with everyone (per tab since phase 3) so they see an icon and the word "Muted".
- Speaking indicator from a local volume meter: a thicker outline and an icon, not a colour.
- "Tap to hear the call" if the browser blocks automatic playback.
- On leave, stop the microphone tracks so the browser's recording light goes off.

**Tests:** microphone error mapping; mute state; speaking threshold with a short hold so it does not flicker; late joiner gets the stream; streams cleaned up on leave; own second tab ignored.

**Done when**
- [x] Two browsers hear each other, and a person who joins third hears both and is heard by both.
- [x] Mute gives silence, and the other side shows "Muted".
- [x] The app works as a listener with the microphone denied.
- [x] The recording light goes off after "Leave". (Checked in a headless browser: the microphone track ends at once. The light itself was not seen.)

**Try it:** call between two browsers with headphones on. To try two real devices, a preview deployment is needed. **Needs the user's approval.** It is worth doing here: real phones and networks are the biggest unknown. Phase 10 lists the headers a deployment needs.

## Phase 3: Call quality and devices
**Goal:** the call sounds good, and people can fix common sound problems themselves.

**What gets built**
- Microphone picker with a live level, using `room.replaceTrack(oldTrack, newTrack)` so the call does not drop. A muted person stays muted.
- Speaker picker where the browser supports it. If a device is unplugged, move to another one and say so.
- Echo cancellation, noise suppression and automatic gain on by default, with a switch for each. Volume per person, kept on this device.
- Connection quality per person as bars plus a word, from `room.ping(userId)` and the connection's `getStats()`.

**Tests:** device choice and fallback; mute kept after a switch; quality levels from sample numbers; settings saved and restored.

**Done when**
- [x] Switching microphones mid-call does not disconnect anyone. (Checked with Chromium's fake microphones through the real relays.)
- [ ] Unplugging a headset keeps the call going or explains what to do. (Works when simulated in a headless browser, for one of several microphones and for the only one. Still to try with a real headset.)
- [ ] Four people can talk for 15 minutes without a drop on a normal home network. (Only 2 minutes were run, with four headless browsers on one computer: no drops and no lost packets.)

**Try it:** switch between the laptop microphone and a headset during a call, and change one person's volume.

## Phase 4: Connection resilience
**Goal:** short network problems heal themselves, and long ones are explained.

**What gets built**
- "Reconnecting" for a person who vanished without pressing "Leave". `src/net` sends a short goodbye with `makeAction` before leaving, so a real leave is shown at once. Otherwise the person stays in the list for a short time, then is removed. Trystero does not reserve the place, so a newcomer may take it.
- Retry with growing waits when the relays fail, and at once when the browser comes back online.
- Incomplete groups: when people join at the same moment, A may reach B but not C. Each person shares who they can reach, so the app can say "Ana and Sam cannot hear each other" and retry. Two people taking the last place at once both get a clear result.
- Optional `turnConfig`, read from settings and empty by default. No long-lived TURN password in the code.

**Tests:** goodbye versus drop; hold, return and expiry with fake timers; retry waits; incomplete group detection; last-place race.

**Done when**
- [ ] Wi-Fi off for 10 seconds and on again brings the call back without a refresh. (Works when emulated: Chromium drops every WebRTC packet of one side and reports the browser as offline. Sound was back both ways within 1.3 seconds in all 6 runs of 10 seconds, and within 2.6 seconds in 18 runs of 15 to 25 seconds. Real Wi-Fi also takes the network address away, which was not tested.)
- [x] A refresh during a call returns the person to the same place, with their name.
- [x] A blocked connection gives a plain explanation, not silence.
- [x] If tests show TURN is needed, the options and their cost are given to the user. (Tests on one computer cannot show the need. The options are in `docs/TURN.md`.) **Adding a TURN service needs the user's approval.**

**What was decided while building**
- A dropped person is held for 45 seconds (`HOLD_MS`), counted from the first silence. Someone who pressed "Leave" goes at once. A newcomer gets a held place only when the room has no other.
- No automatic reload. The in-page recovery was enough in every run, and a reload would lose the microphone in browsers that ask for it each time.
- Too many people after a race: the one whom the fewest others reach gives up the place, and sees "This room is full". Everyone works this out from the same lists.

**Try it:** turn Wi-Fi off and on during a call, then refresh one browser.

## Phase 5: Game framework and Connect 4
**Goal:** play a full game of Connect 4 while talking, and have a base for more games.

**What gets built**
- Game contract, with no networking inside: `id`, `name`, player counts, `setup(players, seed)`, `applyMove(state, move, player)` and `result(state)`. Illegal moves are refused, and state is plain JSON.
- Game table: choose a game, take a seat, watch if there are no seats, play again, stop.
- One host per game. Players send moves with `makeAction`; the host checks them and publishes the result with `makeState`, including a game ID, a move number and the current host.
- Handover: the shared state stays in the room when the host leaves, so the next seated player, in a fixed order, takes over from it. A player who drops keeps their seat for the phase 4 hold time: `HOLD_MS`, with `connection: 'reconnecting'` on the person.
- Trystero's `roles()` plug-in is not used. Its admin is permanent and cannot be handed over, and it adds the host's ID to the room code. This means a modified browser could cheat, which is accepted for a game among friends.
- Connect 4: solid discs against ring discs, the winning line marked by shape, and full keyboard play.

**Tests:** Connect 4 wins in all directions, draw, full column, wrong turn. Framework: duplicate and late moves, unknown player, late watcher, handover, two people starting a game at once. A lint rule stops games importing `src/net`.

**Done when**
- [x] Two people finish a game and play again while in the call, and a third can watch.
- [x] Refreshing in the middle of a game brings the player back to it.
- [x] The host leaving does not freeze the game.

**Try it:** play Connect 4 in two browsers and refresh one halfway through.

## Phase 6: Draw and guess
**Goal:** one person draws, the others guess, for 2 to 4 people.

**What gets built**
- Rounds with a drawer, a choice of three words, a timer, typed guesses and scores, using an original family-friendly word list.
- Canvas with pen sizes, eraser, undo and clear, in ink that is readable in both themes. Works with mouse, finger and pen.
- Strokes sent in small groups with `makeAction`. They are not stored in `makeState`, which is limited to 16 KiB by default. A late joiner gets the drawing so far from the drawer.
- The secret word stays in the drawer's browser, which also checks the guesses. Shared state holds only the word length.
- The framework grows to support private information and timers. If the drawer leaves, the round ends and the next one starts.

**Tests:** guess matching (case, accents, spaces); scoring; turn order when people leave; timer; stroke packing and redrawing; the word never appears in shared state.

**Done when**
- [x] A full game works with three people, and drawing feels live.
- [x] A late joiner sees the current drawing.
- [x] The word cannot be found in the messages sent to guessers.

**Try it:** play one round with three browser profiles, or with a friend if a preview is online.

## Phase 7: More games
**Goal:** prove the framework by adding two different games.

**What gets built**
- Two games, **chosen by the user** at the start of the phase. Suggestions: Dots and Boxes (2 to 4 players, taking turns) and a quick quiz (everyone answers at once).
- Game picker that shows player counts and which games fit the people present. Games load only when chosen.
- `docs/ADDING_A_GAME.md`: a short guide based on what these two games needed.

**Tests:** full rules tests for each game, plus one shared test set that every game must pass (JSON state, illegal moves refused, always ends, someone leaves).

**Done when**
- [x] Both games can be played from start to finish and pass the shared tests.
- [x] Neither game needed changes in `src/net`.

**Try it:** play each new game once with the largest group available.

## Phase 8: Mobile and PWA
**Goal:** Room works well on a phone and can be added to the home screen.

**What gets built**
- Phone layouts for the call and every game, 44px touch targets, safe areas, and no page scrolling while drawing.
- "Share" through the phone's own share sheet, with "Copy link" as the fallback.
- Screen kept on during a call where supported. On return from the background, check the connection and rejoin if needed. Also handle phone calls and Bluetooth changes.
- App manifest, icons and a small service worker for the app files. Offline, it says a call needs a connection.

**Tests:** wake lock and return-from-background logic with mocks; share fallback; screens at 360, 375 and 390px; service worker updates to a new version.

**Done when**
- [ ] On a real iPhone and a real Android phone: join, talk, play and leave. Any device not tested is written down. (**No real phone was tested.** Checked headless: Chromium as a touch phone at 360, 375 and 390px, upright and on its side, and WebKit, the engine of Safari, as a listener without a microphone. Firefox starts and keeps its files, but its test build could not make any WebRTC connection on this computer, not even without Room.)
- [ ] Locking the phone and coming back either keeps the call or rejoins it, with a clear message. (Works when emulated: the page's scripts were stopped and its packets dropped for 12, 30 and 60 seconds. Sound was back both ways within about 2 seconds of the return in the runs outside a game, and the game went on.)

**What was decided while building**
- **Service worker** (`worker/sw.ts`, by hand, no new dependency): keeps the page and everything in `/assets` of its own build, all at installation and nothing later. Files come from the copy first, the page from the network first (the copy after 3 seconds, or when the site fails). All other requests pass it by.
- **Updates:** the next visit or refresh gets the new build. The new worker waits until every Room page is closed, and only then are the old files removed, so nothing is swapped or reloaded during a call. A page newer than its worker finds its files in the waiting worker's copy. Do not add `skipWaiting`.
- **Back from the background** (`src/net/away.ts`): a gap in the half-second timer means that the page was stopped. Room then opens the relays again, asks each person for an answer within 4 seconds, and ends connections that stay silent. It rejoins in the same page. No reload, because that can lose the microphone.
- **The system can hold the microphone back**, as in a phone call. After one second others see "Muted", the person is told, and it comes back by itself or with "Try again".
- **The screen stays on** for the whole stay in the room, also while waiting alone.
- **Share** is one button that replaces "Copy link" on touch screens. It copies if the sheet fails.
- **During a game on a phone** the header is hidden on most screens, so that a whole board fits. On its side, the buttons are at the right edge and the text is beside the board. The buttons follow the board in tab order.
- **While typing a guess,** the drawing shrinks so that it fits above the keyboard together with the field. Tested with a pretended keyboard only.

**Limits on phones**
- On an iPhone, a link opens in the browser, not in the app on the home screen, and the two do not share the saved name.
- Going back, also with a swipe from the edge, leaves the room.
- After a reload, a browser that does not remember the microphone permission brings the person back as a listener.

**Try it:** open the link on a phone. This needs an HTTPS deployment. **Needs the user's approval**, if not already given in phase 2.

## Phase 9: Accessibility, privacy and performance
**Goal:** check the whole app closely and fix what is found. Basic checks are already part of every phase.

**What gets built**
- Accessibility: full keyboard and VoiceOver pass, join and leave announcements that do not interrupt, reduced motion, contrast, and the YBZ adoption checklist.
- Privacy: a short page in plain words about what relays, STUN servers and other people can see, and what stays on the device. Decide whether to keep the permanent `userId` or make it new per room. "Forget me on this device" clears the name, settings and identities. Trystero's own store is no longer used. The database that older builds made is deleted by its name, because `clearUserIdentity` would leave an empty one.
- Safety: limits on message size and rate, and checks on everything received from other people.
- Performance: smaller first load, no memory growth in long calls, sensible processor use with four people. Final security headers, tested on the production build.

**Tests:** automated accessibility checks; broken and oversized messages; "Forget me" leaves nothing behind; a first-load size limit in the build.

**Done when**
- [x] A call and a game can be completed with only a keyboard.
- [ ] The same with VoiceOver. Only the accessibility tree and axe were checked.
- [x] The only outside connections are the relays, STUN and other people in the room. Page requests and relays were seen in the browser; STUN servers were read from the connection settings, not from network traffic.
- [ ] A one-hour call with four people stays stable. Five minutes did: memory, page elements and listeners stayed level, with about 0.6% of one processor core for each page's main thread.

**Try it:** use the app without a mouse, then read the privacy page and say if anything is unclear.

## Phase 10: Ship
**Goal:** Room is public, documented and easy to share.

**What gets built**
- README with dark and light screenshots, a short demo, the honest limits and the website link. Link preview image and page details.
- `vercel.json` is ready (phase 9) and was tested on a local server that sends the same headers. Checked on the live site. Vercel's Vite preset gives everything in `/assets/` a one-year cache, also a 404, and a browser that keeps a 404 cannot recover with "Try again". `vercel.json` therefore turns that off; the service worker keeps the files instead. If a changed theme script fails the build, copy the hash from the message. Check the pinned Trystero version and its relays one last time.

Publishing steps, approved by the user:

1. Create the public repository and push.
2. Deploy to https://ybz-room.vercel.app.
3. Set the repository's Website field to that address.
4. Add Room to the portfolio at https://ybz.vercel.app.

**Tests:** the full test suite and the build; then a check of the live site: headers, microphone, two people on different networks, one full game.

**Done when**
- [ ] Two people on different networks talk and play on the live site.
- [ ] README, website and portfolio links all work, and the app itself links no repository.

**Try it:** send the link to a friend and play a game.
