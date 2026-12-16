// The browser's peer connection, with three changes that make short network problems heal. It is
// handed over as Trystero's rtcPolyfill. The reasons were measured with Trystero 0.27.0:
//
// 1. Trystero closes a connection 5 seconds after the browser calls it "disconnected", about 10
//    seconds into an outage. Left alone, the browser heals the same connection for about 15 seconds,
//    sound included. So "disconnected" is hidden, and the browser's own "failed" decides.
// 2. Relays repeat the last minute of messages to someone who returns. Trystero can then answer
//    an offer that died with the old connection, and stay stuck on it for up to a minute. An offer that
//    was used before is refused.
// 3. An attempt that does not connect is given up sooner than Trystero's 23 seconds.

/**
 * Quiet again this soon after healing means the other side had just given up: its last answer made
 * the connection look alive. Waiting for the browser's "failed" would take 18 seconds.
 */
const RELAPSE_MS = 12_000;
/** Time to connect once both sides have exchanged their details. It normally takes under 2 s. */
const ATTEMPT_MS = 10_000;
const MAX_USED = 200;

type Connection = typeof RTCPeerConnection;

/** Connections that were up and have gone quiet. The browser is still trying to heal them. */
const quiet = new WeakSet<RTCPeerConnection>();

// The ICE username of every remote description, and which connection used it.
const used = new Map<string, number>();
let count = 0;

export const isQuiet = (connection: RTCPeerConnection | null): boolean => connection !== null && quiet.has(connection);

/** Null where the browser has no WebRTC; Trystero then reports that itself. */
export function steadyConnection(Base: Connection | undefined = globalThis.RTCPeerConnection): Connection | null {
  if (!Base) return null;
  return class SteadyConnection extends Base {
    #wasUp = false;
    #healedAt = -Infinity;
    #isOver = false;
    #attempt: ReturnType<typeof setTimeout> | undefined;
    readonly #number = ++count;

    constructor(config?: RTCConfiguration) {
      super(config);
      // Added first, so it runs before Trystero's own listeners.
      this.addEventListener('connectionstatechange', () => {
        const state = super.connectionState;
        if (state === 'connected') {
          this.#wasUp = true;
          clearTimeout(this.#attempt);
          if (quiet.has(this)) this.#healedAt = performance.now();
        }
        if (state === 'disconnected' && performance.now() - this.#healedAt < RELAPSE_MS) this.#isOver = true;
        if (state === 'disconnected' && this.#wasUp && !this.#isOver) quiet.add(this);
        else quiet.delete(this);
      });
    }

    override async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
      const name = /^a=ice-ufrag:(\S+)/m.exec(description.sdp ?? '')?.[1];
      if (name) {
        // A connection that is up uses the same name again when it changes what it sends.
        if ((used.get(name) ?? this.#number) !== this.#number) throw new Error('This offer was used before.');
        used.set(name, this.#number);
        if (used.size > MAX_USED) used.delete(used.keys().next().value ?? '');
      }
      await super.setRemoteDescription(description);
      if (this.#wasUp || this.#attempt !== undefined) return;
      this.#attempt = setTimeout(() => {
        if (this.#wasUp || super.connectionState === 'closed') return;
        // Trystero does not close a connection that is already over, so it happens here. Closing
        // fires no event by itself, so Trystero also has to be told.
        this.close();
        this.dispatchEvent(new Event('iceconnectionstatechange'));
      }, ATTEMPT_MS);
    }

    override get connectionState(): RTCPeerConnectionState {
      const state = super.connectionState;
      if (state === 'closed') return state;
      if (this.#isOver) return 'failed';
      return state === 'disconnected' && this.#wasUp ? 'connected' : state;
    }

    override get iceConnectionState(): RTCIceConnectionState {
      const state = super.iceConnectionState;
      if (state === 'closed') return state;
      if (this.#isOver) return 'failed';
      return state === 'disconnected' && this.#wasUp ? 'connected' : state;
    }
  };
}
