import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeStream, installMicrophone } from './fakeMedia';
import { isMicrophoneAllowed, micProblem, openMicrophone } from './microphone';
import { DEFAULT_SOUND } from './settings';

afterEach(() => vi.unstubAllGlobals());

describe('the microphone', () => {
  it.each([
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'missing'],
    ['OverconstrainedError', 'missing'],
    ['NotReadableError', 'busy'],
    ['AbortError', 'busy'],
    ['NotSupportedError', 'unsupported'],
    ['SomethingNew', 'other'],
  ])('%s means %s', (name, problem) => {
    expect(micProblem(new DOMException('', name))).toBe(problem);
  });

  it('survives an error that is not an error', () => {
    expect(micProblem(undefined)).toBe('other');
    expect(micProblem('no')).toBe('other');
  });

  it('is unsupported where the browser has no media devices', async () => {
    expect(await openMicrophone({ deviceId: null, processing: DEFAULT_SOUND.processing, orAnother: true }).catch(micProblem)).toBe('unsupported');
    expect(await isMicrophoneAllowed()).toBe(false);
  });

  it('uses another microphone only when it may', async () => {
    const { stream } = fakeStream();
    const { processing } = DEFAULT_SOUND;
    const gone = Object.assign(new Error(), { name: 'OverconstrainedError' });
    const open = vi.fn<() => Promise<MediaStream>>().mockRejectedValue(gone);
    const getUserMedia = installMicrophone(open);
    expect(await openMicrophone({ deviceId: 'usb', processing, orAnother: false }).catch(micProblem)).toBe('missing');
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: { deviceId: { exact: 'usb' }, ...processing } });
    open.mockRejectedValueOnce(gone).mockResolvedValueOnce(stream);
    expect(await openMicrophone({ deviceId: 'usb', processing, orAnother: true })).toBe(stream);
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: processing });
  });

  it('asks only once when the person refuses', async () => {
    const getUserMedia = installMicrophone(() => Promise.reject(new DOMException('', 'NotAllowedError')));
    const wish = { deviceId: 'usb', processing: DEFAULT_SOUND.processing, orAnother: true };
    expect(await openMicrophone(wish).catch(micProblem)).toBe('denied');
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it('knows when the browser will not ask', async () => {
    installMicrophone(() => Promise.resolve(fakeStream().stream), 'granted');
    expect(await isMicrophoneAllowed()).toBe(true);
    installMicrophone(() => Promise.resolve(fakeStream().stream), 'prompt');
    expect(await isMicrophoneAllowed()).toBe(false);
  });
});
