import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Call } from '../audio/call';
import type { MicProblem } from '../audio/microphone';
import { MAX_PEOPLE, type Mic, type RoomSession, type RoomSnapshot, type UnavailableReason } from '../net';
import CopyLink from './CopyLink';
import Icon, { type IconName } from './Icon';

interface Props {
  session: RoomSession;
  call: Call;
  onLeave: () => void;
  onJoinAgain: () => void;
  onCreate: () => void;
}

const UNAVAILABLE: Record<UnavailableReason, string> = {
  offline: 'This browser is offline. Check your internet connection, then try again.',
  relays: 'The public relays that introduce people did not answer. Check your connection, then try again.',
  timeout: 'No public relay answered within 15 seconds. Check your connection, then try again.',
  insecure: 'Room works only on an HTTPS address or on localhost. Open it there, then try again.',
  setup: 'This browser could not set up the room. Check that site storage is allowed, then try again.',
};

const MIC_PROBLEM: Record<MicProblem, string> = {
  denied: 'The microphone is blocked. Allow it for this page in your browser or system settings, then try again.',
  missing: 'No microphone was found. Connect one, then try again.',
  busy: 'The microphone could not start. Another app may be using it. Close that app, then try again.',
  unsupported: 'This browser cannot use a microphone here. Try another browser.',
  lost: 'The microphone stopped working. Check that it is connected, then try again.',
  other: 'The microphone could not be opened. Try again.',
};

const VOICE: Record<Mic | 'speaking' | 'unknown', { icon: IconName; text: string }> = {
  speaking: { icon: 'speaking', text: 'Speaking' },
  on: { icon: 'mic', text: 'Microphone on' },
  muted: { icon: 'micOff', text: 'Muted' },
  off: { icon: 'listening', text: 'Listening' },
  unknown: { icon: 'dashed', text: 'Connecting' },
};

function PersonRow({ name, mic, speaking, you }: { name: string; mic: Mic | null; speaking: boolean; you?: boolean }) {
  const state = speaking && mic === 'on' ? 'speaking' : (mic ?? 'unknown');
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
  if (status === 'unavailable') {
    return { title: 'Could not connect', text: UNAVAILABLE[reason ?? 'setup'], action: 'Try again' };
  }
  return null;
}

const LIVE: Record<'joining' | 'waiting' | 'connected' | 'blocked', { icon: IconName; text: string }> = {
  joining: { icon: 'dashed', text: 'Connecting' },
  waiting: { icon: 'circle', text: 'Waiting for others. Share the link.' },
  connected: { icon: 'check', text: 'Connected' },
  blocked: { icon: 'alert', text: 'Nobody is connected yet.' },
};

export default function RoomScreen({ session, call, onLeave, onJoinAgain, onCreate }: Props) {
  const room = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const audio = useSyncExternalStore(call.subscribe, call.getSnapshot);
  const ending = endingOf(room);
  const title = ending?.title ?? 'Your room';
  const heading = useRef<HTMLHeadingElement>(null);
  const shownTitle = useRef(title);

  useEffect(() => {
    if (shownTitle.current === title) return;
    shownTitle.current = title;
    heading.current?.focus();
  }, [title]);

  const live = ending ? null : LIVE[room.status as keyof typeof LIVE];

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
        <>
          <p className="status" role="status">
            <Icon name={live.icon} />
            <span>{live.text}</span>
          </p>

          {room.someoneBlocked && (
            <p className="notice" role="alert">
              <Icon name="alert" />
              <span>
                Could not connect directly to someone. One of your networks may block direct connections. Trying another
                network can help.
              </span>
            </p>
          )}

          {audio.problem && (
            <p className="notice" role="alert">
              <Icon name="alert" />
              <span>{MIC_PROBLEM[audio.problem]} You can still listen.</span>
            </p>
          )}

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
              <PersonRow name={room.selfName} mic={audio.mic} speaking={audio.selfSpeaking} you />
              {room.others.map((person) => (
                <PersonRow
                  key={person.id}
                  name={person.name ?? 'Someone without a name'}
                  mic={person.mic}
                  speaking={audio.speaking.includes(person.id)}
                />
              ))}
            </ul>
          </div>

          {room.openInAnotherTab && <p className="note">You also have this room open in another tab.</p>}

          <CopyLink quiet={audio.soundBlocked}>
            {/* One button for every state, so it keeps the focus when its label changes. */}
            <button
              type="button"
              className="btn btn-ghost btn-mic"
              aria-disabled={audio.asking}
              onClick={audio.mic === 'off' ? call.turnOnMic : call.toggleMute}
            >
              {audio.asking
                ? 'Allow the microphone'
                : { on: 'Mute', muted: 'Unmute', off: 'Turn on microphone' }[audio.mic]}
            </button>
            <button type="button" className="btn btn-ghost" onClick={onLeave}>
              Leave
            </button>
          </CopyLink>
        </>
      )}
    </section>
  );
}
