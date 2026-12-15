import { MAX_PEOPLE } from '../net';

export default function StartScreen({ onCreate }: { onCreate: () => void }) {
  return (
    <section className="stack">
      <h1 tabIndex={-1} data-focus>
        Start a room
      </h1>
      <p className="lede">Create a room, send the link, and see who is there. Up to {MAX_PEOPLE} people, no account.</p>
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={onCreate}>
          Create a room
        </button>
      </div>
    </section>
  );
}
