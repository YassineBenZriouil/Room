import { useState } from 'react';
import Icon from './Icon';

/** Every sentence here was checked in the code or in Trystero's documentation. Keep it true. */
export default function PrivacyScreen({ onForget }: { onForget: () => void }) {
  const [forgotten, setForgotten] = useState(false);
  return (
    <article className="stack prose">
      <h1 tabIndex={-1} data-focus>
        Privacy
      </h1>
      <p className="lede">
        Room has no account, no server of its own and no tracking. Browsers talk to each other directly. That has its own
        limits, and this page names them.
      </p>

      <section>
        <h2>Who can join</h2>
        <p>
          Anyone with the link can join. The link is the only key, so send it only to people you want in the room. There is
          no list of allowed people, and nobody can be removed. To keep someone out, create a new room.
        </p>
      </section>

      <section>
        <h2>What others in the room can see</h2>
        <ul>
          <li>Your name, whether your microphone is on, and everything you say while it is on.</li>
          <li>Your IP address, because the connection is direct. It can show roughly where you are.</li>
          <li>
            A random ID. It stays the same when you come back to this room, and every other room gets a different one, so
            it does not connect the rooms you use.
          </li>
        </ul>
        <p>Room does not record calls, but it cannot stop someone else from recording.</p>
      </section>

      <section>
        <h2>What passes through other computers</h2>
        <p>
          Sound and games go from browser to browser and are encrypted on the way. To find each other, browsers need some
          help:
        </p>
        <ul>
          <li>
            Public relays, run by strangers, pass on the first messages. They see your IP address and that you use the same
            room as someone else. They do not get the link, your name or any sound, and the connection details are
            encrypted.
          </li>
          <li>
            STUN servers from Google and Cloudflare tell your browser its own public address. They see your IP address, but
            not the room.
          </li>
          <li>
            The site you opened Room from sees an ordinary visit, also when you join a room, because Room checks the time
            there. The room code is never sent to it.
          </li>
        </ul>
      </section>

      <section>
        <h2>Games can be cheated in</h2>
        <p>
          There is no referee. The game runs in the browsers of the players, so someone who changes the code in theirs can
          cheat or disturb a game. Play with people you trust.
        </p>
      </section>

      <section>
        <h2>What stays on this device</h2>
        <ul>
          <li>Your name, the theme, and your sound settings with the volume you chose for people.</li>
          <li>Your ID for the last 20 rooms, stored without their links.</li>
          <li>Until you close the tab: which room it is in, whether your microphone was on, and the current game.</li>
          <li>A copy of the files of the app, the same for everyone, so that it opens on a bad connection.</li>
        </ul>
        <p>
          The button removes all of this except the copy of the app. Rooms that are open in other tabs are left. Your
          browser also keeps room links in its history, which only you can clear.
        </p>
        <div className="actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              onForget();
              setForgotten(true);
            }}
          >
            Forget me on this device
          </button>
        </div>
        <div className="live" role="status">
          {forgotten && (
            <p className="status">
              <Icon name="check" />
              <span>Done. This device has forgotten you.</span>
            </p>
          )}
        </div>
      </section>

      <p>
        <a className="link" href="#">
          Go to the start page
        </a>
      </p>
    </article>
  );
}
