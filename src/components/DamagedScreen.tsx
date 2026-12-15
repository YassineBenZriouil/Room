export default function DamagedScreen({ onCreate }: { onCreate: () => void }) {
  return (
    <section className="stack">
      <h1 tabIndex={-1} data-focus>
        This link is damaged
      </h1>
      <p className="lede">Part of the room code is missing or changed. Ask for the link again, or create a new room.</p>
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={onCreate}>
          Create a room
        </button>
      </div>
    </section>
  );
}
