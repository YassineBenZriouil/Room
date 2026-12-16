import { fitsPlayers, GAMES, type GameId } from '../games';

const ABOUT: Record<GameId, string> = {
  connect4: 'Drop discs and connect four in a row.',
  dots: 'Draw lines, close boxes and keep the most.',
  draw: 'One person draws a word, the others guess it.',
  quiz: 'Ten questions, and everyone answers at once.',
};

const playersText = (min: number, max: number) => (min === max ? `${min} players` : `${min} to ${max} players`);

interface Props {
  /** People who are connected now, me included. */
  present: number;
  onChoose: (game: GameId) => void;
}

export default function GamePicker({ present, onChoose }: Props) {
  const fitText = (min: number, max: number) => {
    if (present < min) return 'Needs one more person';
    if (present <= max) return present === 2 ? 'Fits the two of you' : `Fits all ${present} of you`;
    return `${max} play, the others watch`;
  };
  return (
    <ul className="games" aria-label="Games">
      {GAMES.map((game) => (
        <li key={game.id}>
          <button type="button" className="game" onClick={() => onChoose(game.id)}>
            <span className="game-name">{game.name}</span>
            <span className="game-about">{ABOUT[game.id]}</span>
            <span className="game-fit">
              <span>{playersText(game.minPlayers, game.maxPlayers)}</span>
              <span data-fits={fitsPlayers(game, present)}>{fitText(game.minPlayers, game.maxPlayers)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
