import { describe, expect, it, vi } from 'vitest';
import { isQuiet, steadyConnection } from './steady';

class FakeConnection extends EventTarget {
  real: RTCPeerConnectionState = 'new';
  get connectionState() {
    return this.real;
  }
  get iceConnectionState() {
    return this.real;
  }
  close() {
    this.real = 'closed';
  }
  setRemoteDescription() {
    return Promise.resolve();
  }
}

const make = () => {
  const Steady = steadyConnection(FakeConnection as unknown as typeof RTCPeerConnection);
  if (!Steady) throw new Error('no class');
  const connection = new Steady();
  const change = (state: RTCPeerConnectionState) => {
    (connection as unknown as FakeConnection).real = state;
    connection.dispatchEvent(new Event('connectionstatechange'));
  };
  return { connection, change };
};

describe('the steady connection', () => {
  it('hides a short silence from Trystero, but not from the app', () => {
    const { connection, change } = make();
    change('connected');
    expect(isQuiet(connection)).toBe(false);
    const seen = vi.fn(() => [connection.connectionState, connection.iceConnectionState, isQuiet(connection)]);
    connection.addEventListener('connectionstatechange', seen);
    change('disconnected');
    expect(seen).toHaveReturnedWith(['connected', 'connected', true]);
    change('connected');
    expect(isQuiet(connection)).toBe(false);
  });

  it('shows the end of a connection, and one that never worked', () => {
    const { connection, change } = make();
    change('disconnected');
    expect(connection.connectionState).toBe('disconnected');
    expect(isQuiet(connection)).toBe(false);
    change('connected');
    change('disconnected');
    change('failed');
    expect(connection.connectionState).toBe('failed');
    expect(isQuiet(connection)).toBe(false);
  });

  it('gives up when it goes quiet again right after healing, but not much later', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    const { connection, change } = make();
    for (const at of [0, 60_000]) {
      now.mockReturnValue(at);
      change('connected');
      now.mockReturnValue(at + 50_000);
      change('disconnected');
      expect(connection.connectionState).toBe('connected');
    }
    now.mockReturnValue(120_000);
    change('connected');
    now.mockReturnValue(127_000);
    change('disconnected');
    expect(connection.connectionState).toBe('failed');
    expect(connection.iceConnectionState).toBe('failed');
    expect(isQuiet(connection)).toBe(false);
  });

  it('refuses an offer that another connection used, but takes it again itself', async () => {
    const offer = (name: string) => ({ type: 'offer' as const, sdp: `v=0\r\na=ice-ufrag:${name}\r\n` });
    const first = make().connection;
    await first.setRemoteDescription(offer('one'));
    await first.setRemoteDescription(offer('one'));
    const second = make().connection;
    await expect(second.setRemoteDescription(offer('one'))).rejects.toThrow('used before');
    await second.setRemoteDescription(offer('two'));
  });

  it('gives up an attempt that does not connect, and tells Trystero', async () => {
    vi.useFakeTimers();
    const [stuck, fine] = [make(), make()];
    const told = vi.fn();
    stuck.connection.addEventListener('iceconnectionstatechange', told);
    for (const { connection, change } of [stuck, fine]) {
      await connection.setRemoteDescription({ type: 'offer', sdp: '' });
      change('connecting');
    }
    fine.change('connected');
    vi.advanceTimersByTime(10_000);
    expect(told).toHaveBeenCalledOnce();
    expect(stuck.connection.connectionState).toBe('closed');
    expect(fine.connection.connectionState).toBe('connected');
    vi.useRealTimers();
  });

  it('is absent without WebRTC', () => {
    expect(steadyConnection(undefined)).toBeNull();
  });
});
