<div align="center">

<img src="public/icon-192.png" width="112" alt="Room icon: a door">

# Room

**Open a link and you are in an audio call, with small games to play together.**

For 2 to 4 people, in the browser. No account, nothing to install.

**[Website](https://ybz-room.vercel.app)** · [Games](#games) · [Use it](#use-it) · [How it works](#how-it-works) · [Limits](#limits) · [Privacy](#privacy) · [Development](#development)

<br>

<picture><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/draw-and-guess-light.png"><img src="docs/screenshots/draw-and-guess-dark.png" width="100%" alt="A call with Sam, Ana, Lea and Max on the left. On the right, Lea is drawing a snowman and Sam can type a guess"></picture>

</div>

## Games

<table>
  <tr>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/connect-4-light.png"><img src="docs/screenshots/connect-4-dark.png" width="100%" alt="Connect 4 during a call: solid discs against ring discs, and it is your turn"></picture>
      <br><b>Connect 4.</b> 2 players, the others can watch.
    </td>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/dots-and-boxes-light.png"><img src="docs/screenshots/dots-and-boxes-dark.png" width="100%" alt="Dots and Boxes with four players, each with their own pattern for closed boxes"></picture>
      <br><b>Dots and Boxes.</b> 2 to 4 players. Draw lines and close the most boxes.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/quick-quiz-light.png"><img src="docs/screenshots/quick-quiz-dark.png" width="100%" alt="A quiz question with four answers, one of them chosen and sealed, and the scores of four players"></picture>
      <br><b>Quick quiz.</b> 2 to 4 players. Ten questions, and everyone answers at once.
    </td>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/call-light.png"><img src="docs/screenshots/call-dark.png" width="100%" alt="The room before a game: four people, one of them speaking and one muted, and the four games to choose from"></picture>
      <br><b>The room.</b> Who is here, who is speaking, and what to play.
    </td>
  </tr>
</table>

Draw and guess, in the picture at the top, is for 2 to 4 players: one person draws a word, the others type what they think it is. The call goes on during every game.

<div align="center">

<img src="docs/demo.gif" width="720" alt="Two screens side by side: Sam chooses the word cactus and draws it, the lines appear on Ana's screen at the same time, she guesses tree, then cactus">

<sub>Sam draws, Ana guesses. [Watch it as MP4](docs/demo.mp4).</sub>

</div>

## Use it

1. Open **[ybz-room.vercel.app](https://ybz-room.vercel.app)** and choose "Create a room".
2. Type your name and join, with or without a microphone.
3. Send the link to the others. Anyone who has it can join.
4. Choose a game, take a seat and start.

During the call you can mute yourself, change the microphone and set the volume of each person. After a short network drop, Room connects again by itself.

<table>
  <tr>
    <td width="33%" valign="top">
      <picture><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/phone-call-light.png"><img src="docs/screenshots/phone-call-dark.png" width="100%" alt="The room at phone width: four people, the call buttons and the games"></picture>
      <br><b>The call</b> at phone width.
    </td>
    <td width="33%" valign="top">
      <picture><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/phone-connect-4-light.png"><img src="docs/screenshots/phone-connect-4-dark.png" width="100%" alt="Connect 4 at phone width, with the people in a row at the top and the call buttons at the bottom"></picture>
      <br><b>A game</b> with the call buttons below it.
    </td>
    <td width="33%" valign="top">
      <picture><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/phone-draw-light.png"><img src="docs/screenshots/phone-draw-dark.png" width="100%" alt="Drawing a snowman at phone width, with the pen sizes, eraser and undo below the paper"></picture>
      <br><b>Drawing,</b> with the guesses coming in.
    </td>
  </tr>
</table>

## How it works

Room is a static website. It has no backend and no database.

- **Finding each other.** The link holds a long random room code. Browsers in the same room find each other through public [Nostr](https://nostr.com) relays, with [Trystero](https://github.com/dmotz/trystero). The code is in the part of the link that browsers do not send to the website, and the relays do not get it either.
- **Talking and playing.** After that, every browser is connected directly to every other one with WebRTC. Sound and games are encrypted and go straight between the people in the room.
- **Games.** One player's browser checks the moves. If that player leaves, another player's browser takes over.
- **Nothing stored on a server.** A room exists only while someone is in it. Your name and settings stay in your browser.

## Limits

- **4 people at most.** Each person sends their sound to every other person.
- **Some networks cannot connect.** Room has no TURN server, which would pass the sound on when a direct connection is blocked, as in some offices. Trystero's docs estimate this at 10 to 15% of connections. Room then says who cannot hear whom. [What a TURN server would take](docs/TURN.md).
- **Others in the room can see your IP address,** because the connection is direct. It can show roughly where you are.
- **The link is the only key.** Nobody can be removed from a room. To keep someone out, create a new one.
- **Games can be cheated in.** There is no referee, so someone who changes the code in their browser can cheat.
- **Public relays can be down.** Then nobody new can join, but a call that is already running goes on.
- **Phones may drop the call** when they lock or when you switch to another app.

Not tested yet: real phones, two people on two different networks, and calls in the real Safari or Firefox. So far, calls were tested in automated browsers on one computer, mostly Chromium.

## Privacy

<picture><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/privacy-light.png"><img src="docs/screenshots/privacy-dark.png" width="100%" alt="The privacy page: who can join, and what others in the room can see"></picture>

The [privacy page](https://ybz-room.vercel.app/#privacy) says in plain words what other people, the relays and the website can see, and what stays on your device. "Forget me on this device" removes your name, settings and room IDs.

## Development

You need a current Node.js: 22.22.2 or later in version 22, 24.15 or later in version 24, or 26.

```bash
git clone https://github.com/YassineBenZriouil/Room.git
cd Room
npm install
npm run dev
```

To try a call on one computer, open the room in two different browsers, or in a normal and a private window. Tabs of one browser count as the same person. Use the `localhost` address: the microphone and the connection need HTTPS or `localhost`.

| Command | What it does |
|---|---|
| `npm run typecheck` | Checks the types |
| `npm run lint` | Runs ESLint |
| `npm test` | Runs the tests |
| `npm run build` | Builds into `dist/`, and checks the size of the first load and the security headers |
| `npm run preview` | Serves the build, with the service worker |

Made with React, TypeScript, Vite and Trystero. Games are separate from the network code, so a new one needs no change there.

- [Add a game](docs/ADDING_A_GAME.md)
- [What the code around a game must do](docs/GAMES.md)
- [TURN: options, costs and passwords](docs/TURN.md)
- [The plan: decisions, measurements and what is not tested](docs/PLAN.md)

## Author

Made by Yassine Ben Zriouil: [ybz.vercel.app](https://ybz.vercel.app)
