import { sha256Words } from './sha256';

export interface Random {
  /** A whole number from 0 up to, but not including, `limit`. */
  below: (limit: number) => number;
  shuffle: <T>(items: readonly T[]) => T[];
}

/** The same seed always gives the same numbers, and the numbers do not give away the seed. */
export function createRandom(seed: string): Random {
  let block = 0;
  let words: number[] = [];
  const next = () => {
    if (words.length === 0) words = sha256Words(`${seed}|${block++}`);
    return words.pop()!;
  };
  const below = (limit: number) => {
    // Numbers past the last full multiple would make small results slightly more likely.
    const fair = 2 ** 32 - (2 ** 32 % limit);
    let value = next();
    while (value >= fair) value = next();
    return value % limit;
  };
  const shuffle = <T>(items: readonly T[]): T[] => {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = below(i + 1);
      [result[i], result[j]] = [result[j]!, result[i]!];
    }
    return result;
  };
  return { below, shuffle };
}
