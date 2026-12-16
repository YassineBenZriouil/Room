// The optional TURN servers, from VITE_TURN_CONFIG at build time. Empty by default. Whatever is put
// there can be read by everyone who opens the app, so never a long-lived password: docs/TURN.md.

export interface TurnServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const isUrl = (value: unknown) => typeof value === 'string' && /^turns?:\S+$/.test(value);
const isOptionalText = (value: unknown) => value === undefined || typeof value === 'string';

const isServer = (value: unknown): value is TurnServer => {
  if (typeof value !== 'object' || value === null) return false;
  const { urls, username, credential } = value as Record<string, unknown>;
  const urlsFit = Array.isArray(urls) ? urls.length > 0 && urls.every(isUrl) : isUrl(urls);
  return urlsFit && isOptionalText(username) && isOptionalText(credential);
};

/** A JSON list of servers. Anything else counts as empty, with a warning, so that calls still work. */
export function readTurnConfig(text: string | undefined): TurnServer[] {
  if (!text?.trim()) return [];
  try {
    const value: unknown = JSON.parse(text);
    if (Array.isArray(value) && value.every(isServer)) return value;
  } catch {
    // Reported below.
  }
  console.warn('VITE_TURN_CONFIG is not a list of TURN servers, so it is not used.');
  return [];
}
