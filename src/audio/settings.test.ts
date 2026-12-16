import { describe, expect, it } from 'vitest';
import { loadSound, saveSound } from '../app/storage';
import { DEFAULT_SOUND, readSound, volumeOf, withVolume } from './settings';

describe('sound settings', () => {
  it('are saved and restored', () => {
    expect(loadSound()).toEqual(DEFAULT_SOUND);
    const mine = withVolume(
      { ...DEFAULT_SOUND, microphone: 'usb', processing: { ...DEFAULT_SOUND.processing, autoGainControl: false } },
      'sam',
      0.4,
    );
    saveSound(mine);
    expect(loadSound()).toEqual(mine);
  });

  it('survive damaged storage', () => {
    localStorage.setItem('room.sound', '{nope');
    expect(loadSound()).toEqual(DEFAULT_SOUND);
    for (const bad of [null, 3, [], 'x', { volumes: 7, processing: null, microphone: 4 }]) {
      expect(readSound(bad)).toEqual(DEFAULT_SOUND);
    }
    expect(readSound({ volumes: { a: 0.5, b: 9, c: 'x', d: -1 } }).volumes).toEqual({ a: 0.5 });
  });

  it('keep a volume between 0 and 1, forget full volume, and do not grow for ever', () => {
    expect(volumeOf(DEFAULT_SOUND, 'sam')).toBe(1);
    expect(withVolume(DEFAULT_SOUND, 'sam', -3).volumes).toEqual({ sam: 0 });
    expect(withVolume(withVolume(DEFAULT_SOUND, 'sam', 0.5), 'sam', 1).volumes).toEqual({});
    let many = DEFAULT_SOUND;
    for (let i = 0; i < 60; i++) many = withVolume(many, `person-${i}`, 0.5);
    expect(Object.keys(many.volumes)).toHaveLength(50);
    expect(many.volumes['person-59']).toBe(0.5);
  });
});
