import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeStream, installMicrophone } from './fakeMedia';
import { isMicrophoneAllowed, micProblem, openMicrophone } from './microphone';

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
    expect(await openMicrophone().catch(micProblem)).toBe('unsupported');
    expect(await isMicrophoneAllowed()).toBe(false);
  });

  it('knows when the browser will not ask', async () => {
    installMicrophone(() => Promise.resolve(fakeStream().stream), 'granted');
    expect(await isMicrophoneAllowed()).toBe(true);
    installMicrophone(() => Promise.resolve(fakeStream().stream), 'prompt');
    expect(await isMicrophoneAllowed()).toBe(false);
  });
});
