import type { Quality } from '../net';

const LEVEL: Record<Quality, { bars: number; text: string }> = {
  good: { bars: 3, text: 'Good' },
  fair: { bars: 2, text: 'Fair' },
  weak: { bars: 1, text: 'Weak' },
};

export default function QualityBars({ quality }: { quality: Quality }) {
  const { bars, text } = LEVEL[quality];
  return (
    <span className="quality">
      <svg className="icon" viewBox="0 0 18 18" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <rect key={i} x={2 + i * 5} y={11 - i * 4} width="3" height={4 + i * 4} rx="1" data-on={i < bars} />
        ))}
      </svg>
      <span className="sr-only">Connection: </span>
      {text}
    </span>
  );
}
