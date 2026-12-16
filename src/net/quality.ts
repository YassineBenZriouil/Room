// How good the connection to one tab of another person is, from a few numbers over time. Pure, so
// it can be tested without a network.
import type { Quality } from './types';

/** One reading. Null means not known. Packet counts are totals since the connection began. */
export interface Sample {
  /** The trip there and back. Infinity when the other side did not answer. */
  rttMs: number | null;
  received: number;
  lost: number;
  /** How unevenly their packets arrive. */
  jitterMs: number | null;
  /** The share of my packets that did not reach them, 0 to 1. */
  sendLoss: number | null;
}

type Limits = { rttMs: number; loss: number; jitterMs: number };
const GOOD: Limits = { rttMs: 250, loss: 0.02, jitterMs: 30 };
const FAIR: Limits = { rttMs: 500, loss: 0.08, jitterMs: 80 };

/** Loss is counted over this many readings, so one bad moment does not make the bars jump. */
const WINDOW = 4;
/** With fewer packets than this, for example from a listener, the loss says nothing. */
const MIN_PACKETS = 50;

const ORDER: readonly Quality[] = ['weak', 'fair', 'good'];

export const worst = (levels: readonly Quality[]): Quality | null =>
  ORDER.find((level) => levels.includes(level)) ?? null;

/** Feed it readings over time; it answers with the quality, or null while nothing is known. */
export function createQualityTracker(): (sample: Sample) => Quality | null {
  let samples: Sample[] = [];
  return (sample) => {
    const last = samples.at(-1);
    // Lower totals mean the audio was set up again, so older readings do not compare.
    if (last && (sample.received < last.received || sample.lost < last.lost)) samples = [];
    samples = [...samples, sample].slice(-WINDOW);

    const first = samples[0] ?? sample;
    const received = sample.received - first.received;
    const lost = sample.lost - first.lost;
    const loss = received + lost >= MIN_PACKETS ? lost / (received + lost) : 0;
    // The best of the last three: a busy moment in either browser also delays an answer.
    const trips = samples.slice(-3).flatMap(({ rttMs }) => (rttMs === null ? [] : [rttMs]));
    if (trips.length === 0) return null;
    const rttMs = Math.min(...trips);
    const within = (limits: Limits) =>
      rttMs <= limits.rttMs &&
      Math.max(loss, sample.sendLoss ?? 0) <= limits.loss &&
      (sample.jitterMs ?? 0) <= limits.jitterMs;
    return within(GOOD) ? 'good' : within(FAIR) ? 'fair' : 'weak';
  };
}

const toNumber = (value: unknown): number | null => (typeof value === 'number' ? value : null);
const toMs = (seconds: unknown): number | null => (typeof seconds === 'number' ? seconds * 1000 : null);

/** The numbers that matter from the browser's own report about one connection. */
export function readStats(report: Iterable<[string, Record<string, unknown>]>): Sample {
  const sample: Sample = { rttMs: null, received: 0, lost: 0, jitterMs: null, sendLoss: null };
  for (const [, entry] of report) {
    if (entry.type === 'inbound-rtp' && entry.kind === 'audio') {
      sample.received += toNumber(entry.packetsReceived) ?? 0;
      sample.lost += toNumber(entry.packetsLost) ?? 0;
      sample.jitterMs = toMs(entry.jitter);
    } else if (entry.type === 'remote-inbound-rtp' && entry.kind === 'audio') {
      sample.sendLoss = toNumber(entry.fractionLost);
    } else if (entry.type === 'candidate-pair' && entry.nominated === true && entry.state === 'succeeded') {
      sample.rttMs = toMs(entry.currentRoundTripTime);
    }
  }
  return sample;
}
