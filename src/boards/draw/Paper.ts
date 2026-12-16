// The drawing surface, outside React so that ink follows the pointer without waiting for a render.
import {
  MAX_POINTS,
  MAX_STROKES,
  packPoints,
  strokeMessages,
  unpackPoints,
  type Drawing,
  type Point,
  type Stroke,
  type StrokeMessage,
} from '../../games/draw/strokes';

/** Line widths as a share of the canvas width, so every screen shows the same drawing. */
const PEN_WIDTHS = [0.008, 0.018, 0.042];
const ERASER_WIDTHS = [0.03, 0.065, 0.13];
/** Points closer together than this add nothing but size. */
const MIN_STEP = 0.0025;
/** How often new points are sent while drawing. */
const SEND_EVERY = 50;
const POINT_CHARS = 4;

const pointsIn = (strokes: readonly Stroke[]) =>
  strokes.reduce((sum, stroke) => sum + stroke.points.length / POINT_CHARS, 0);

/** Further ink would be refused by everyone's copy, so the drawer must not see it either. */
export const isFull = ({ strokes }: Drawing): boolean =>
  strokes.length >= MAX_STROKES || pointsIn(strokes) >= MAX_POINTS;

const isSame = (a: Stroke | undefined, b: Stroke | undefined) =>
  a?.id === b?.id && a?.points.length === b?.points.length && a?.size === b?.size && a?.erase === b?.erase;

/** Where the paper is on screen, without its border. */
export function paperBox(canvas: HTMLCanvasElement) {
  const { left, top, width, height } = canvas.getBoundingClientRect();
  return {
    left: left + canvas.clientLeft,
    top: top + canvas.clientTop,
    width: width - 2 * canvas.clientLeft,
    height: height - 2 * canvas.clientTop,
  };
}

export class Paper {
  tool = { size: 1, erase: false };
  emit: (message: StrokeMessage) => void = () => {};

  private readonly canvas: HTMLCanvasElement;
  /** Every stroke except the last, so that a growing line does not redraw the whole picture. */
  private readonly under = document.createElement('canvas');
  private underStrokes: readonly Stroke[] = [];
  private drawing: Drawing = { turn: -1, strokes: [] };
  /** Strokes from this pointer that `drawing` does not have in full yet, oldest first. */
  private local: Stroke[] = [];
  private active: { pointer: number; last: Point; sent: number; room: number } | null = null;
  private sending: ReturnType<typeof setTimeout> | undefined;
  private lastId = 0;
  private readonly stopWatching: () => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const resize = () => this.resize();
    const themes = new MutationObserver(() => this.repaint());
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    sizes?.observe(canvas);
    // Moving to a screen with another pixel density also fires this.
    window.addEventListener('resize', resize);
    this.stopWatching = () => {
      themes.disconnect();
      sizes?.disconnect();
      window.removeEventListener('resize', resize);
    };
    this.resize();
  }

  dispose() {
    this.lift();
    this.stopWatching();
  }

  /** The shared copy of the drawing has changed. */
  show(drawing: Drawing) {
    if (drawing.turn !== this.drawing.turn) {
      clearTimeout(this.sending);
      this.sending = undefined;
      this.active = null;
      this.local = [];
    }
    this.drawing = drawing;
    this.local = this.local.filter(
      ({ id, points }) =>
        (this.active && id === this.lastId) ||
        !drawing.strokes.some((stroke) => stroke.id === id && stroke.points.length >= points.length),
    );
    this.paint();
  }

  press(pointer: number, point: Point) {
    if (this.active) return;
    const strokes = this.strokes();
    if (isFull({ turn: this.drawing.turn, strokes })) return;
    this.lastId = Math.max(Date.now(), this.lastId + 1, (strokes.at(-1)?.id ?? 0) + 1);
    this.local.push({ id: this.lastId, ...this.tool, points: packPoints([point]) });
    this.active = { pointer, last: point, sent: 0, room: MAX_POINTS - pointsIn(strokes) - 1 };
    this.sendSoon();
    this.paint();
  }

  /** `points` are the pointer's positions since the last call. */
  move(pointer: number, points: readonly Point[]) {
    const { active } = this;
    if (active?.pointer !== pointer) return;
    const added: Point[] = [];
    for (const point of points) {
      if (added.length >= active.room) break;
      if (Math.hypot(point.x - active.last.x, point.y - active.last.y) < MIN_STEP) continue;
      added.push(point);
      active.last = point;
    }
    if (added.length > 0) {
      active.room -= added.length;
      this.local = this.local.map((stroke) =>
        stroke.id === this.lastId ? { ...stroke, points: stroke.points + packPoints(added) } : stroke,
      );
      this.sendSoon();
      this.paint();
    }
    if (active.room <= 0) this.lift();
  }

  isDrawing(pointer: number): boolean {
    return this.active?.pointer === pointer;
  }

  /** The pointer is up or has left the paper. */
  lift(pointer = this.active?.pointer) {
    if (!this.active || this.active.pointer !== pointer) return;
    this.send();
    this.active = null;
    // Lets go of the stroke if the shared copy already has all of it.
    this.show(this.drawing);
  }

  undo() {
    this.lift();
    this.local = [];
    this.emit({ type: 'undo', turn: this.drawing.turn });
  }

  clear() {
    this.lift();
    this.local = [];
    this.emit({ type: 'clear', turn: this.drawing.turn });
  }

  private sendSoon() {
    this.sending ??= setTimeout(() => this.send(), SEND_EVERY);
  }

  private send() {
    clearTimeout(this.sending);
    this.sending = undefined;
    const { active } = this;
    const stroke = this.local.find(({ id }) => id === this.lastId);
    if (!active || !stroke) return;
    const points = stroke.points.slice(active.sent);
    active.sent = stroke.points.length;
    // `emit` may lead straight back to `show`.
    strokeMessages(this.drawing.turn, { ...stroke, points }).forEach((message) => this.emit(message));
  }

  private strokes(): Stroke[] {
    const ids = new Set(this.local.map(({ id }) => id));
    return [...this.drawing.strokes.filter(({ id }) => !ids.has(id)), ...this.local];
  }

  private resize() {
    const { width, height } = paperBox(this.canvas);
    const density = window.devicePixelRatio || 1;
    const across = Math.max(1, Math.round(width * density));
    const down = Math.max(1, Math.round(height * density));
    const sheets = [this.canvas, this.under];
    if (sheets.every((canvas) => canvas.width === across && canvas.height === down)) return;
    for (const canvas of sheets) {
      canvas.width = across;
      canvas.height = down;
    }
    this.repaint();
  }

  private repaint() {
    this.clearCanvas(this.under);
    this.underStrokes = [];
    this.paint();
  }

  private clearCanvas(canvas: HTMLCanvasElement) {
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  }

  private paint() {
    const strokes = this.strokes();
    const finished = strokes.slice(0, -1);
    const last = strokes.at(-1);
    if (!this.underStrokes.every((stroke, i) => isSame(stroke, finished[i]))) {
      this.clearCanvas(this.under);
      this.underStrokes = [];
    }
    finished.slice(this.underStrokes.length).forEach((stroke) => this.ink(this.under, stroke));
    this.underStrokes = finished;
    this.clearCanvas(this.canvas);
    this.canvas.getContext('2d')?.drawImage(this.under, 0, 0);
    if (last) this.ink(this.canvas, last);
  }

  private ink(canvas: HTMLCanvasElement, { size, erase, points: packed }: Stroke) {
    const context = canvas.getContext('2d');
    const points = unpackPoints(packed).map(({ x, y }) => ({ x: x * canvas.width, y: y * canvas.height }));
    const first = points[0];
    if (!context || !first) return;
    context.save();
    // The paper shows through where the eraser went, so it is right in both themes.
    context.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    context.strokeStyle = getComputedStyle(this.canvas).color;
    context.lineWidth = (erase ? ERASER_WIDTHS : PEN_WIDTHS)[size]! * canvas.width;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(first.x, first.y);
    // Curves through the middle of each step, so that a fast line is not a row of corners.
    for (let i = 1; i < points.length - 1; i++) {
      const [at, next] = [points[i]!, points[i + 1]!];
      context.quadraticCurveTo(at.x, at.y, (at.x + next.x) / 2, (at.y + next.y) / 2);
    }
    const end = points.at(-1)!;
    context.lineTo(end.x, end.y);
    context.stroke();
    context.restore();
  }
}
