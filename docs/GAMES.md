# Games: what the host and network layer must do

The contract is in `src/games/types.ts`. Rules are pure; this page is for the code around them. A modified host browser can cheat in every game, which is accepted among friends.

## Every game
- Use a fresh seed for each game. Take `player` and `from` from the network layer, never from the message.
- Never accept events (`leave`, `time-up`) from other people. Check received states with `isState`.
- The envelope around the state holds the game ID, move number and host.
- Send `leave` only after the seat hold time. It is final.
- Connect 4 and Dots and Boxes have no turn timer, so an idle player blocks the game until a `leave`.

## Timers (draw, quiz)
- Start the countdown when `timer().id` changes, then apply `time-up` with that ID.
- The state has no remaining time, so a new host restarts the countdown unless the envelope carries it.

## Secrets (draw, quiz)
- Make one `secret` per browser per game (at least 128 bits from `crypto`). Keep `secret` and `memory` in `sessionStorage` under the game instance, and start both fresh on "Play again".
- Run `secrets.step` one at a time: on page load, every state change, every local action and every private message.
- Save `memory` before sending `moves` to the host. Send each `messages` entry only to its target.
- Steps send again until the state catches up, so refused duplicates are normal.
- Only one tab per player may run `step`.

## Drawing strokes
- The drawer broadcasts `strokeMessages`. Every browser, including the drawer's, applies them with `applyStroke`.
- A late joiner gets `replayMessages(drawing)` from the drawer, and asks again if it is refused as `stale`.
- The drawer's browser keeps its own drawing through a refresh. All canvases have the same shape.

## Known ways to cheat
- Draw and guess: a modified drawer can lie about guesses. A guesser can narrow the public word list by length.
- Quiz: the questions ship with the app, so a modified browser can read the right answers.
