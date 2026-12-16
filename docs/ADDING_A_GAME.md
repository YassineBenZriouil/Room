# Adding a game

A game is a folder of pure rules and a board. The table already handles seats, the host, reconnecting, refreshes, watching, timers and playing again. Nothing in `src/net` or `src/table` should change, and ESLint stops a game importing the network.

## 1. Rules: `src/games/<id>/rules.ts`

Export a `Game` (see `src/games/types.ts`). Start from `connect4` for turns, `quiz` when everyone answers at once, or `draw` for one person with a secret.

- State is plain JSON, never changed in place, and small: the whole table must fit in 16 KiB.
- Everyone can read the state. Anything secret stays in `memory` and is handled only by `secrets.step`.
- No clock, `Math.random` or browser code. Chance comes from the seed, through `random.ts`. Time comes from `timer(state)` and the `time-up` event.
- Check every move: it may come from a modified browser, arrive twice or arrive late. If a late move could pass for a new one, as in games with timers, it names its turn.
- `leave` is final. The game goes on or ends, but never waits for that person.

## 2. Register it

- `src/games/catalog.ts`: ID, name and player counts. The ID is sent to other people, so do not rename it later.
- `src/games/index.ts`: the rules loader.
- `src/boards/index.ts`: the board loader.
- `src/components/GamePicker.tsx`: one line about the game.

TypeScript reports whichever loader or line is missing.

## 3. Board: `src/boards/<id>/`, default export

It gets `BoardProps` (`src/boards/types.ts`): the state, `me` (null when watching), `nameOf`, `result`, `endsAt` and `act`.

- Draw the state and call `act`. The rules decide what is allowed.
- Use the full width, up to `--ybz-size-panel-wide`, and no outer card. It must work at 360px.
- Announce moves and the result in one polite live region. The screen around the board stays silent.
- Keep the board useful when `result` is set: it stays on the screen under "Play again".
- It must work with the keyboard alone, and tell players apart by shape or text, not colour. `src/boards/shared/` has the countdown, scores and final scores.

## 4. Test

- Add sample moves for the game to `src/games/conformance.test.ts`. The shared tests then check junk, late moves, size, leaving and that it always ends.
- Write `rules.test.ts` for its own rules and a test for the board.
- Play it once in two browser profiles, refresh in the middle, and watch from a third.
