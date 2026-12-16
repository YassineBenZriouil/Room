import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Call, Notice } from '../audio/call';
import type { MicProblem } from '../audio/microphone';
import type { ProcessingKey } from '../audio/settings';
import { MAX_PEOPLE, type Gap, type Mic, type Quality, type RoomSession, type RoomSnapshot, type RoomStatus, type UnavailableReason } from '../net';
import { isOver } from '../net/status';
import type { GameTable } from '../app/gameTable';
import { usePhoneLayout } from '../app/screen';
import CopyLink from './CopyLink';
import GameArea from './GameArea';
import Icon, { type IconName } from './Icon';
import RoomNews from './RoomNews';
import QualityBars from './QualityBars';
import SoundPanel from './SoundPanel';

interface Props {
  session: RoomSession;
  call: Call;
  table: GameTable;
  onLeave: () => void;
  onJoinAgain: () => void;
  onCreate: () => void;
}

const UNAVAILABLE: Record<UnavailableReason, string> = {
  offline: 'This browser is offline. Check your internet connection. Room connects again by itself.',
  relays: 'The public relays that introduce people did not answer. Check your connection. Room keeps trying by itself.',
  timeout: 'No public relay answered within 15 seconds. Check your connection. Room keeps trying by itself.',
  insecure: 'Room works only on an HTTPS address or on localhost. Open it there, then try again.',
  setup: 'This browser could not set up the room. Check that site storage is allowed, then try again.',
  files: 'Part of Room could not be downloaded. Check your internet connection, then try again.',
};

const MIC_PROBLEM: Record<MicProblem, string> = {
  denied: 'The microphone is blocked. Allow it for this page in your browser or system settings, then try again.',
  missing: 'No microphone was found. Connect one, then try again.',
  busy: 'The microphone could not start. Another app may be using it. Close that app, then try again.',
  unsupported: 'This browser cannot use a microphone here. Try another browser.',
  lost: 'The microphone stopped working. Check that it is connected, then try again.',
  other: 'The microphone could not be opened. Try again.',
};

const REFUSED: Record<ProcessingKey, string> = {
  echoCancellation: 'This microphone does not allow changing echo cancellation.',
  noiseSuppression: 'This microphone does not allow changing noise suppression.',
  autoGainControl: 'This microphone does not allow changing automatic gain.',
};

function noticeText(notice: Notice): string {
  switch (notice.kind) {
    case 'micMoved':
      return `${notice.from ?? 'Your usual microphone'} is not connected. Now using ${notice.to || 'another microphone'}.`;
    case 'micRefused':
      return `${notice.name || 'That microphone'} could not start. Your microphone has not changed.`;
    case 'processingRefused':
      return REFUSED[notice.key];
    case 'speakerMoved':
      return `${notice.from ?? 'Your usual speaker'} is not connected. The sound now uses the system default.`;
    case 'speakerRefused':
      return `${notice.name || 'That speaker'} could not be used. Your speaker has not changed.`;
  }
}

const listNames = new Intl.ListFormat('en', { type: 'conjunction' });

function gapText({ you, names }: Gap): string {
  const known = names.map((name) => name ?? 'someone without a name');
  return you
    ? `You and ${known.join()} cannot hear each other.`
    : `${listNames.format(known)} cannot hear each other.`.replace(/^s/, 'S');
}

type Voice = Mic | 'speaking' | 'held' | 'unknown' | 'elsewhere' | 'reconnecting';

const VOICE: Record<Voice, { icon: IconName; text: string }> = {
  speaking: { icon: 'speaking', text: 'Speaking' },
  on: { icon: 'mic', text: 'Microphone on' },
  muted: { icon: 'micOff', text: 'Muted' },
  held: { icon: 'micOff', text: 'Stopped by your device' },
  off: { icon: 'listening', text: 'Listening' },
  unknown: { icon: 'dashed', text: 'Connecting' },
  reconnecting: { icon: 'dashed', text: 'Reconnecting' },
  elsewhere: { icon: 'mic', text: 'On in another tab' },
};

interface RowProps {
  name: string;
  state: Voice;
  quality?: Quality | null;
  you?: boolean;
}

function PersonRow({ name, state, quality, you }: RowProps) {
  return (
    <li>
      <span className="voice" data-speaking={state === 'speaking'}>
        <Icon name={VOICE[state].icon} />
      </span>
      <span className="person">
        <span className="name" dir="auto">
          {name}
        </span>
        <span className="voice-text">{VOICE[state].text}</span>
      </span>
      {quality && <QualityBars quality={quality} />}
      {you && <span className="badge">You</span>}
    </li>
  );
}

interface Ending {
  title: string;
  text: string;
  action: string;
}

function endingOf({ status, reason }: RoomSnapshot): Ending | null {
  if (status === 'left') {
    return { title: 'You left', text: 'Join again here, or open the same link later.', action: 'Join again' };
  }
  if (status === 'full') {
    return {
      title: 'This room is full',
      text: `It already has ${MAX_PEOPLE} people. Try again when someone has left.`,
      action: 'Try again',
    };
  }
  // The other reasons heal by themselves, so the room stays on the screen.
  if (reason && isOver({ status, reason })) {
    return { title: 'Could not connect', text: UNAVAILABLE[reason], action: 'Try again' };
  }
  return null;
}

const LIVE: Record<Exclude<RoomStatus, 'left' | 'full'>, { icon: IconName; text: string }> = {
  joining: { icon: 'dashed', text: 'Connecting' },
  waiting: { icon: 'circle', text: 'Waiting for others. Share the link.' },
  connected: { icon: 'check', text: 'Connected' },
  reconnecting: { icon: 'dashed', text: 'Reconnecting' },
  blocked: { icon: 'alert', text: 'Nobody is connected yet.' },
  unavailable: { icon: 'alert', text: 'Not connected' },
};

const AWAY: Record<NonNullable<RoomSnapshot['away']>, { icon: IconName; text: string }> = {
  checking: { icon: 'dashed', text: 'Your device paused Room. Checking the call.' },
  rejoining: { icon: 'dashed', text: 'Your device paused Room, so the call stopped. Rejoining by itself.' },
  back: { icon: 'check', text: 'You are back in the call.' },
};

const noTable = () => () => {};

export default function RoomScreen({ session, call, table, onLeave, onJoinAgain, onCreate }: Props) {
  const room = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const audio = useSyncExternalStore(call.subscribe, call.getSnapshot);
  const engine = useSyncExternalStore(table.subscribe, table.getEngine);
  const stage = useSyncExternalStore(engine?.subscribe ?? noTable, () => engine?.getSnapshot().stage ?? 'idle');
  // With a game on the table, the call takes less room.
  const isPlaying = stage !== 'idle';
  const ending = endingOf(room);
  const title = ending?.title ?? 'Your room';
  const heading = useRef<HTMLHeadingElement>(null);
  const shownTitle = useRef(title);
  const [soundOpen, setSoundOpen] = useState(false);
  const soundButton = useRef<HTMLButtonElement>(null);
  // On a phone the buttons are a bar under the game, so they also come after it in the page.
  const isBar = usePhoneLayout() && isPlaying;
  const actions = useRef<HTMLDivElement>(null);
  const focusedAction = useRef(-1);

  // Moving the buttons makes new ones, so the one that had the focus gets it again.
  useLayoutEffect(() => {
    if (focusedAction.current < 0 || document.activeElement !== document.body) return;
    actions.current?.querySelectorAll('button')[focusedAction.current]?.focus({ preventScroll: true });
  }, [isBar]);

  useEffect(() => {
    // On a phone with a game, the button is at the bottom and the settings are further up.
    if (soundOpen) document.getElementById('sound')?.scrollIntoView?.({ block: 'nearest' });
  }, [soundOpen]);

  useEffect(() => {
    if (shownTitle.current === title) return;
    shownTitle.current = title;
    heading.current?.focus();
  }, [title]);

  const present = room.others.filter(({ connection }) => connection === 'connected').length + 1;
  const live = ending || room.status === 'left' || room.status === 'full' ? null : LIVE[room.status];
  const away = room.away && room.reason !== 'offline' ? AWAY[room.away] : null;
  const isLost = room.status === 'unavailable';

  const buttons = (
    <div
      ref={actions}
      className="call-actions"
      onFocus={(event) => {
        focusedAction.current = [...event.currentTarget.querySelectorAll<Element>('button')].indexOf(event.target);
      }}
      onBlur={(event) => {
        // Not when the button is being removed: that is the case to notice.
        if (event.target.isConnected) focusedAction.current = -1;
      }}
    >
      <CopyLink quiet={audio.soundBlocked || isLost || isPlaying} short={isBar}>
        {/* One button for every state, so it keeps the focus when its label changes. */}
        <button
          type="button"
          className="btn btn-ghost btn-mic"
          aria-disabled={audio.asking}
          onClick={audio.mic === 'off' ? call.turnOnMic : call.toggleMute}
        >
          {audio.asking
            ? (isPlaying ? 'Allow mic' : 'Allow the microphone')
            : { on: 'Mute', muted: 'Unmute', off: isPlaying ? 'Turn on mic' : 'Turn on microphone' }[audio.mic]}
        </button>
        <button
          ref={soundButton}
          type="button"
          className="btn btn-ghost"
          aria-expanded={soundOpen}
          aria-controls={soundOpen ? 'sound' : undefined}
          onClick={() => setSoundOpen(!soundOpen)}
        >
          Sound
        </button>
        <button type="button" className="btn btn-ghost" onClick={onLeave}>
          Leave
        </button>
      </CopyLink>
    </div>
  );

  return (
    <section className="stack">
      <h1 ref={heading} tabIndex={-1} data-focus>
        {title}
      </h1>

      {ending && (
        <>
          <p className={room.status === 'unavailable' ? 'notice' : 'lede'} role="alert">
            {room.status === 'unavailable' && <Icon name="alert" />}
            <span>{ending.text}</span>
          </p>
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={onJoinAgain}>
              {ending.action}
            </button>
            <button type="button" className="btn btn-ghost" onClick={onCreate}>
              Create a new room
            </button>
          </div>
        </>
      )}

      {live && (
        <div className="room" data-playing={isPlaying}>
          <div className="call">
            <p className="status" role="status" data-fine={room.status === 'connected' && !away}>
              <Icon name={(away ?? live).icon} />
              <span>
                {(away ?? live).text}
                {!away && room.status === 'reconnecting' &&
                  (room.reason === 'offline'
                    ? '. This browser is offline. The call goes on when your connection is back.'
                    : '. This happens by itself.')}
              </span>
            </p>

            {isLost && (
              <>
                <p className="notice" role="alert">
                  <Icon name="alert" />
                  <span>{UNAVAILABLE[room.reason ?? 'relays']}</span>
                </p>
                {room.reason !== 'offline' && (
                  <div className="actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        // This button goes away, so the focus needs another place.
                        heading.current?.focus();
                        session.retry();
                      }}
                    >
                      Try again now
                    </button>
                  </div>
                )}
              </>
            )}

            {audio.problem && (
              <p className="notice" role="alert">
                <Icon name="alert" />
                <span>{MIC_PROBLEM[audio.problem]} You can still listen.</span>
              </p>
            )}

            <RoomNews others={room.others} />

            {/* Polite: none of this may interrupt someone who is talking. */}
            <div className="live" aria-live="polite">
              {room.gaps.length > 0 && (
                <p className="notice">
                  <Icon name="alert" />
                  <span>
                    {room.gaps.map(gapText).join(' ')} A network may be blocking the direct connection. Room keeps
                    trying, and another network can help.
                  </span>
                </p>
              )}
              {room.someoneBlocked && (
                <p className="notice">
                  <Icon name="alert" />
                  <span>
                    Could not connect directly to someone. One of your networks may block direct connections. Trying another
                    network can help.
                  </span>
                </p>
              )}
              {audio.held && (
                <div className="notice notice-quiet">
                  <Icon name="micOff" />
                  <span>Your device has stopped the microphone, for example for a phone call. Others cannot hear you.</span>
                  <button type="button" className="btn btn-ghost" onClick={call.reopenMic}>
                    Try again
                  </button>
                </div>
              )}
              {audio.notices.length > 0 && (
                <div className="notice notice-quiet">
                  <Icon name="alert" />
                  <span>{audio.notices.map(noticeText).join(' ')}</span>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => {
                      call.dismissNotices();
                      soundButton.current?.focus();
                    }}
                  >
                    OK
                  </button>
                </div>
              )}
            </div>

            {audio.soundBlocked && (
              <div className="actions">
                <button type="button" className="btn btn-primary" onClick={call.hear}>
                  Tap to hear the call
                </button>
              </div>
            )}

            <div className="card">
              <div className="card-head">
                <h2 className="label">People</h2>
                <span className="count">
                  {room.others.length + 1} of {MAX_PEOPLE}
                </span>
              </div>
              <ul className="people" aria-label="People in the room">
                <PersonRow
                  name={room.selfName}
                  state={
                    audio.selfSpeaking ? 'speaking' : audio.held ? 'held' : audio.mic !== 'on' && room.liveInAnotherTab ? 'elsewhere' : audio.mic
                  }
                  you
                />
                {room.others.map((person) => (
                  <PersonRow
                    key={person.id}
                    name={person.name ?? 'Someone without a name'}
                    // What is heard counts for more than what was told, so nobody who is heard looks muted.
                    state={
                      person.connection === 'reconnecting'
                        ? 'reconnecting'
                        : audio.speaking.includes(person.id)
                          ? 'speaking'
                          : (person.mic ?? 'unknown')
                    }
                    quality={person.quality}
                  />
                ))}
              </ul>
            </div>

            {room.openInAnotherTab && (
              <p className="note">
                You also have this room open in another tab.
                {room.liveInAnotherTab && ' Its microphone is on, so others can hear you there.'}
              </p>
            )}

            {!isBar && buttons}

            {soundOpen && (
              <SoundPanel
                id="sound"
                call={call}
                audio={audio}
                others={room.others}
                onClose={() => {
                  setSoundOpen(false);
                  soundButton.current?.focus();
                }}
              />
            )}
          </div>
          {engine && <GameArea engine={engine} present={present} />}
          {isBar && buttons}
        </div>
      )}
    </section>
  );
}
