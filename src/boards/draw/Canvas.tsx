import { useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { emptyDrawing, PEN_SIZES, type Drawing, type StrokeMessage } from '../../games/draw/strokes';
import { isFull, Paper, paperBox } from './Paper';
import { Hidden, PlayIcon } from '../shared/parts';

interface Props {
  turn: number;
  drawing: Drawing;
  /** Null for everyone but the drawer, and once the turn is over. */
  onStroke: ((message: StrokeMessage) => void) | null;
  /** Says whose drawing it is. */
  label: string;
}

const SIZE_NAMES = ['Thin', 'Medium', 'Thick'];

export default function Canvas({ turn, drawing, onStroke, label }: Props) {
  const id = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const paper = useRef<Paper | null>(null);
  const [size, setSize] = useState(1);
  const [erase, setErase] = useState(false);

  const canDraw = onStroke !== null;
  const full = canDraw && drawing.turn === turn && isFull(drawing);
  const empty = drawing.turn !== turn || drawing.strokes.length === 0;

  useLayoutEffect(() => {
    const made = new Paper(canvas.current!);
    paper.current = made;
    return () => {
      made.dispose();
      paper.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (onStroke) paper.current!.emit = onStroke;
    // The turn can end in the middle of a stroke. Its last points still go out.
    else paper.current!.lift();
  }, [onStroke]);

  useLayoutEffect(() => {
    paper.current!.tool = { size, erase };
  }, [size, erase]);

  useLayoutEffect(() => {
    // A drawing from another turn is out of date.
    paper.current!.show(drawing.turn === turn ? drawing : emptyDrawing(turn));
  }, [drawing, turn]);

  const follow = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = paper.current!;
    if (!(event.buttons & 1)) return;
    const box = paperBox(event.currentTarget);
    const place = ({ clientX, clientY }: { clientX: number; clientY: number }) => ({
      x: (clientX - box.left) / box.width,
      y: (clientY - box.top) / box.height,
    });
    // Browsers join several positions into one event. The ones in between make a smoother line.
    const native = event.nativeEvent;
    const events = native.getCoalescedEvents?.() ?? [];
    for (const point of (events.length > 0 ? events : [native]).map(place)) {
      const inside = point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
      if (current.isDrawing(event.pointerId)) {
        current.move(event.pointerId, [point]);
        // Off the paper the line ends at the edge. It does not run along it.
        if (!inside) current.lift();
      } else if (inside) {
        current.press(event.pointerId, point);
      }
    }
  };

  return (
    <div className="draw-sheet">
      <canvas
        ref={canvas}
        className="draw-paper"
        data-drawing={canDraw}
        role="img"
        aria-label={label}
        aria-describedby={canDraw ? `${id}-how` : undefined}
        onPointerDown={(event) => {
          if (!canDraw || event.button !== 0) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          follow(event);
        }}
        onPointerMove={(event) => canDraw && follow(event)}
        onPointerUp={(event) => paper.current!.lift(event.pointerId)}
        onPointerCancel={(event) => paper.current!.lift(event.pointerId)}
        onContextMenu={(event) => canDraw && event.preventDefault()}
      />
      {canDraw && (
        <>
          <p id={`${id}-how`} className="play-hidden">
            Drawing needs a mouse, finger or pen. There is no way to draw with the keyboard. You can skip this turn
            instead.
          </p>
          <div className="draw-tools" role="group" aria-label="Drawing tools">
            <div className="draw-sizes" role="radiogroup" aria-label="Line width">
              {Array.from({ length: PEN_SIZES }, (_, each) => (
                <label key={each} title={SIZE_NAMES[each]}>
                  <input
                    type="radio"
                    className="play-hidden"
                    name={`${id}-size`}
                    checked={size === each}
                    onChange={() => setSize(each)}
                  />
                  <Hidden>{SIZE_NAMES[each]}</Hidden>
                  <span className="draw-dot" data-size={each} aria-hidden="true" />
                </label>
              ))}
            </div>
            <button
              type="button"
              className="draw-tool"
              aria-label="Eraser"
              title="Eraser"
              aria-pressed={erase}
              onClick={() => setErase(!erase)}
            >
              <PlayIcon name="eraser" />
            </button>
            <button
              type="button"
              className="draw-tool"
              aria-label="Undo"
              title="Undo"
              aria-disabled={empty}
              onClick={() => !empty && paper.current!.undo()}
            >
              <PlayIcon name="undo" />
            </button>
            <button
              type="button"
              className="draw-tool draw-clear"
              aria-label="Clear the drawing"
              title="Clear the drawing"
              aria-disabled={empty}
              onClick={() => !empty && paper.current!.clear()}
            >
              <PlayIcon name="clear" />
            </button>
          </div>
        </>
      )}
      <div role="status">
        {full && <p className="note">The drawing is full. Undo or clear something to draw more.</p>}
      </div>
    </div>
  );
}
