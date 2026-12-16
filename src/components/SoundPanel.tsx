// Microphone, speaker, processing and volumes, all behind the "Sound" button.
import { useEffect, useRef, type ReactNode } from 'react';
import type { Call, CallSnapshot } from '../audio/call';
import type { Device } from '../audio/devices';
import type { ProcessingKey } from '../audio/settings';
import { loudness } from '../audio/speaking';
import type { Person } from '../net';
import Icon from './Icon';

const LEVEL_MS = 100;
const LEVEL_STEPS = 12;

const PROCESSING_TEXT: Record<ProcessingKey, { name: string; help: string }> = {
  echoCancellation: { name: 'Echo cancellation', help: 'Keeps the sound of your speakers out of your microphone.' },
  noiseSuppression: { name: 'Noise suppression', help: 'Reduces steady background noise.' },
  autoGainControl: { name: 'Automatic gain', help: 'Keeps your voice at an even level.' },
};

/** Drawn outside React, because it changes ten times a second. */
function LevelBar({ getLevel }: { getLevel: () => number }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const draw = () => {
      const lit = Math.round(loudness(getLevel()) * LEVEL_STEPS);
      [...(bar.current?.children ?? [])].forEach((step, i) => step.toggleAttribute('data-on', i < lit));
      bar.current?.setAttribute('aria-valuenow', String(Math.round((lit / LEVEL_STEPS) * 100)));
    };
    draw();
    const timer = setInterval(draw, LEVEL_MS);
    return () => clearInterval(timer);
  }, [getLevel]);
  return (
    <div ref={bar} className="level" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100}>
      {Array.from({ length: LEVEL_STEPS }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

interface DeviceFieldProps {
  id: string;
  label: string;
  devices: readonly Device[];
  value: string | null;
  onChoose: (id: string) => void;
  children?: ReactNode;
}

function DeviceField({ id, label, devices, value, onChoose, children }: DeviceFieldProps) {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div className="select">
        <select id={id} className="input" value={value ?? ''} onChange={(event) => onChoose(event.target.value)}>
          {devices.map((device) => (
            <option key={device.id} value={device.id}>
              {device.label}
            </option>
          ))}
        </select>
        <Icon name="chevron" />
      </div>
      {children}
    </div>
  );
}

interface Props {
  id: string;
  call: Call;
  audio: CallSnapshot;
  others: readonly Person[];
  onClose: () => void;
}

export default function SoundPanel({ id, call, audio, others, onClose }: Props) {
  const { sound, mic } = audio;
  const named = sound.microphones.length > 0;
  return (
    <section
      id={id}
      className="card sound"
      aria-label="Sound settings"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      {named ? (
        <DeviceField
          id="microphone"
          label="Microphone"
          devices={sound.microphones}
          value={sound.microphone}
          onChoose={call.chooseMicrophone}
        >
          {mic === 'on' && <LevelBar getLevel={call.getLevel} />}
          {mic === 'muted' && <p className="note">You are muted. Unmute to see the level.</p>}
        </DeviceField>
      ) : (
        <p className="note">Turn on the microphone to choose a device. Until then, the browser hides their names.</p>
      )}

      {sound.speakers.length > 0 && (
        <DeviceField
          id="speaker"
          label="Speaker"
          devices={sound.speakers}
          value={sound.speaker}
          onChoose={call.chooseSpeaker}
        />
      )}

      {sound.supported.length > 0 && (
        <div className="switches" role="group" aria-label="Microphone processing">
          {sound.supported.map((key) => (
            <button
              key={key}
              type="button"
              className="switch"
              role="switch"
              aria-checked={sound.processing[key]}
              aria-labelledby={`${key}-name`}
              aria-describedby={`${key}-help`}
              onClick={() => call.setProcessing(key, !sound.processing[key])}
            >
              <span className="switch-text">
                <span id={`${key}-name`}>{PROCESSING_TEXT[key].name}</span>
                <span id={`${key}-help`} className="note">
                  {PROCESSING_TEXT[key].help}
                </span>
              </span>
              <span className="switch-track" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {sound.canSetVolume && others.length > 0 && (
        <div className="field">
          <h3 className="label">Volume for you</h3>
          {others.map((person) => {
            const percent = Math.round((sound.volumes[person.id] ?? 1) * 100);
            return (
              <label key={person.id} className="volume">
                <span className="volume-name" dir="auto">
                  {person.name ?? 'Someone without a name'}
                </span>
                <span className="count" aria-hidden="true">
                  {percent}%
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={percent}
                  aria-label={`Volume of ${person.name ?? 'someone without a name'}`}
                  aria-valuetext={`${percent}%`}
                  onChange={(event) => call.setVolume(person.id, Number(event.target.value) / 100)}
                />
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}
