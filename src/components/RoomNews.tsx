// Says who came and who went, for people who cannot see the list. Polite, so it waits for a pause.
import { useEffect, useRef, useState } from 'react';
import type { Person } from '../net';

/** A refresh leaves and comes back within this time, and several people may arrive together. */
const SETTLE_MS = 2_000;
/** The text goes away again, so that the same news later is news again. */
const SHOW_MS = 8_000;

const listNames = new Intl.ListFormat('en', { type: 'conjunction' });

export default function RoomNews({ others }: { others: readonly Person[] }) {
  const [text, setText] = useState('');
  const told = useRef(new Map<string, string>());
  // People without a name yet are told about once it has arrived. Someone who reconnects is still here.
  const key = JSON.stringify(others.map(({ id, name }) => [id, name]));

  useEffect(() => {
    const timer = setTimeout(() => {
      const now = JSON.parse(key) as [string, string | null][];
      const here = new Set(now.map(([id]) => id));
      const left = [...told.current].filter(([id]) => !here.has(id));
      const came = now.flatMap(([id, name]) => (name !== null && !told.current.has(id) ? [name] : []));
      for (const [id] of left) told.current.delete(id);
      for (const [id, name] of now) if (name !== null) told.current.set(id, name);
      const news = [
        came.length > 0 && `${listNames.format(came)} joined.`,
        left.length > 0 && `${listNames.format(left.map(([, name]) => name))} left.`,
      ].filter(Boolean);
      if (news.length > 0) setText(news.join(' '));
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [key]);

  useEffect(() => {
    if (!text) return undefined;
    const timer = setTimeout(() => setText(''), SHOW_MS);
    return () => clearTimeout(timer);
  }, [text]);

  return (
    <p className="sr-only" aria-live="polite">
      {text}
    </p>
  );
}
