/**
 * Pure TypeScript port of the drawing algorithm from signature_pad
 * v3.0.0-beta.3 (MIT, (c) Szymon Nowak), as vendored by
 * react-native-signature-canvas. No Skia/DOM imports — unit-testable in Node.
 *
 * The point-group data format is wire-compatible with the WebView version's
 * getData()/fromData().
 */

export const VELOCITY_FILTER_WEIGHT = 0.7;

export interface RawPoint {
  x: number;
  y: number;
  time: number;
}

export type CompositeOperation = "source-over" | "destination-out";

export interface PointGroup {
  color: string;
  dotSize: number;
  minWidth: number;
  maxWidth: number;
  compositeOperation: CompositeOperation;
  points: RawPoint[];
}

export interface Circle {
  x: number;
  y: number;
  r: number;
}

export class Point {
  x: number;
  y: number;
  time: number;

  constructor(x: number, y: number, time: number) {
    this.x = x;
    this.y = y;
    this.time = time;
  }

  distanceTo(start: Point): number {
    return Math.sqrt(
      Math.pow(this.x - start.x, 2) + Math.pow(this.y - start.y, 2)
    );
  }

  velocityFrom(start: Point): number {
    return this.time !== start.time
      ? this.distanceTo(start) / (this.time - start.time)
      : 0;
  }
}

export class Bezier {
  startPoint: Point;
  control2: Point;
  control1: Point;
  endPoint: Point;
  startWidth: number;
  endWidth: number;

  // Argument order (control2 before control1) mirrors the original library
  constructor(
    startPoint: Point,
    control2: Point,
    control1: Point,
    endPoint: Point,
    startWidth: number,
    endWidth: number
  ) {
    this.startPoint = startPoint;
    this.control2 = control2;
    this.control1 = control1;
    this.endPoint = endPoint;
    this.startWidth = startWidth;
    this.endWidth = endWidth;
  }

  static fromPoints(
    points: Point[],
    widths: { start: number; end: number }
  ): Bezier {
    const c2 = Bezier.calculateControlPoints(points[0], points[1], points[2]).c2;
    const c3 = Bezier.calculateControlPoints(points[1], points[2], points[3]).c1;
    return new Bezier(points[1], c2, c3, points[2], widths.start, widths.end);
  }

  static calculateControlPoints(
    s1: Point,
    s2: Point,
    s3: Point
  ): { c1: Point; c2: Point } {
    const dx1 = s1.x - s2.x;
    const dy1 = s1.y - s2.y;
    const dx2 = s2.x - s3.x;
    const dy2 = s2.y - s3.y;
    const m1 = { x: (s1.x + s2.x) / 2.0, y: (s1.y + s2.y) / 2.0 };
    const m2 = { x: (s2.x + s3.x) / 2.0, y: (s2.y + s3.y) / 2.0 };
    const l1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
    const l2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);
    const dxm = m1.x - m2.x;
    const dym = m1.y - m2.y;
    const k = l2 / (l1 + l2);
    const cm = { x: m2.x + dxm * k, y: m2.y + dym * k };
    const tx = s2.x - cm.x;
    const ty = s2.y - cm.y;
    return {
      c1: new Point(m1.x + tx, m1.y + ty, 0),
      c2: new Point(m2.x + tx, m2.y + ty, 0),
    };
  }

  length(): number {
    const steps = 10;
    let length = 0;
    let px = 0;
    let py = 0;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const cx = this.point(
        t,
        this.startPoint.x,
        this.control1.x,
        this.control2.x,
        this.endPoint.x
      );
      const cy = this.point(
        t,
        this.startPoint.y,
        this.control1.y,
        this.control2.y,
        this.endPoint.y
      );
      if (i > 0) {
        const xdiff = cx - px;
        const ydiff = cy - py;
        length += Math.sqrt(xdiff * xdiff + ydiff * ydiff);
      }
      px = cx;
      py = cy;
    }
    return length;
  }

  private point(
    t: number,
    start: number,
    c1: number,
    c2: number,
    end: number
  ): number {
    return (
      start * (1.0 - t) * (1.0 - t) * (1.0 - t) +
      3.0 * c1 * (1.0 - t) * (1.0 - t) * t +
      3.0 * c2 * (1.0 - t) * t * t +
      end * t * t * t
    );
  }
}

export interface StrokeOptions {
  minWidth: number;
  maxWidth: number;
  dotSize: number;
  velocityFilterWeight?: number;
}

/**
 * Incremental stroke state machine — port of SignaturePad's
 * _reset/_addPoint/_calculateCurveWidths/_strokeWidth. Feed points in order;
 * each call may emit the next Bezier curve of the stroke.
 */
export class StrokeBuilder {
  private lastPoints: Point[] = [];
  private lastVelocity = 0;
  private lastWidth: number;
  private readonly velocityFilterWeight: number;
  private readonly options: StrokeOptions;

  constructor(options: StrokeOptions) {
    this.options = options;
    this.lastWidth = options.dotSize;
    this.velocityFilterWeight =
      options.velocityFilterWeight ?? VELOCITY_FILTER_WEIGHT;
  }

  addPoint(point: Point): Bezier | null {
    const { lastPoints } = this;
    lastPoints.push(point);
    if (lastPoints.length > 2) {
      if (lastPoints.length === 3) {
        lastPoints.unshift(lastPoints[0]);
      }
      const widths = this.calculateCurveWidths(lastPoints[1], lastPoints[2]);
      const curve = Bezier.fromPoints(lastPoints, widths);
      lastPoints.shift();
      return curve;
    }
    return null;
  }

  private calculateCurveWidths(
    startPoint: Point,
    endPoint: Point
  ): { start: number; end: number } {
    const velocity =
      this.velocityFilterWeight * endPoint.velocityFrom(startPoint) +
      (1 - this.velocityFilterWeight) * this.lastVelocity;
    const newWidth = Math.max(
      this.options.maxWidth / (velocity + 1),
      this.options.minWidth
    );
    const widths = { end: newWidth, start: this.lastWidth };
    this.lastVelocity = velocity;
    this.lastWidth = newWidth;
    return widths;
  }
}

/**
 * Rasterization of one curve as filled circles — port of _drawCurve.
 * The circle centers sample the cubic bezier; radius eases from startWidth
 * to endWidth with t³, exactly like the canvas implementation.
 */
export function curveCircles(curve: Bezier): Circle[] {
  const widthDelta = curve.endWidth - curve.startWidth;
  const drawSteps = Math.floor(curve.length()) * 2;
  const circles: Circle[] = [];
  for (let i = 0; i < drawSteps; i += 1) {
    const t = i / drawSteps;
    const tt = t * t;
    const ttt = tt * t;
    const u = 1 - t;
    const uu = u * u;
    const uuu = uu * u;
    let x = uuu * curve.startPoint.x;
    x += 3 * uu * t * curve.control1.x;
    x += 3 * u * tt * curve.control2.x;
    x += ttt * curve.endPoint.x;
    let y = uuu * curve.startPoint.y;
    y += 3 * uu * t * curve.control1.y;
    y += 3 * u * tt * curve.control2.y;
    y += ttt * curve.endPoint.y;
    circles.push({ x, y, r: curve.startWidth + ttt * widthDelta });
  }
  return circles;
}

/**
 * Replay a recorded point group into curves — port of the per-group loop in
 * _fromData. Multi-point groups become curves; a single-point group is a dot.
 * Like the original, replay does not re-apply the minDistance filter.
 */
export function replayGroup(group: PointGroup): {
  curves: Bezier[];
  dot: Circle | null;
} {
  if (group.points.length > 1) {
    const builder = new StrokeBuilder({
      minWidth: group.minWidth,
      maxWidth: group.maxWidth,
      dotSize: group.dotSize,
    });
    const curves: Bezier[] = [];
    for (const p of group.points) {
      const curve = builder.addPoint(new Point(p.x, p.y, p.time));
      if (curve) {
        curves.push(curve);
      }
    }
    return { curves, dot: null };
  }
  const p = group.points[0];
  return { curves: [], dot: p ? { x: p.x, y: p.y, r: group.dotSize } : null };
}

// --- SVG export (port of _toSVG) ---------------------------------------------

// btoa is not guaranteed on Hermes; SVG text is UTF-8-encoded then base64'd.
function toBase64(str: string): string {
  const bytes = encodeURIComponent(str).replace(
    /%([0-9A-F]{2})/g,
    (_, hex: string) => String.fromCharCode(parseInt(hex, 16))
  );
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes.charCodeAt(i);
    const b1 = i + 1 < bytes.length ? bytes.charCodeAt(i + 1) : NaN;
    const b2 = i + 2 < bytes.length ? bytes.charCodeAt(i + 2) : NaN;
    out += chars[b0 >> 2];
    out += chars[((b0 & 3) << 4) | (Number.isNaN(b1) ? 0 : b1 >> 4)];
    out += Number.isNaN(b1) ? "=" : chars[((b1 & 15) << 2) | (Number.isNaN(b2) ? 0 : b2 >> 6)];
    out += Number.isNaN(b2) ? "=" : chars[b2 & 63];
  }
  return out;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Serialize recorded point groups to a base64 SVG data URL. Matches the
 * WebView version's output (per-curve stroked paths, endWidth * 2.25 stroke
 * width, round caps). Erase groups are skipped — SVG has no erase operation.
 */
export function dataToSVG(
  groups: PointGroup[],
  width: number,
  height: number
): string {
  let body = "";
  for (const group of groups) {
    if (group.compositeOperation === "destination-out") {
      continue;
    }
    const color = escapeXml(group.color);
    const { curves, dot } = replayGroup(group);
    for (const curve of curves) {
      if (
        isNaN(curve.control1.x) ||
        isNaN(curve.control1.y) ||
        isNaN(curve.control2.x) ||
        isNaN(curve.control2.y)
      ) {
        continue;
      }
      const d =
        `M ${curve.startPoint.x.toFixed(3)},${curve.startPoint.y.toFixed(3)} ` +
        `C ${curve.control1.x.toFixed(3)},${curve.control1.y.toFixed(3)} ` +
        `${curve.control2.x.toFixed(3)},${curve.control2.y.toFixed(3)} ` +
        `${curve.endPoint.x.toFixed(3)},${curve.endPoint.y.toFixed(3)}`;
      body +=
        `<path d="${d}" stroke-width="${(curve.endWidth * 2.25).toFixed(3)}"` +
        ` stroke="${color}" fill="none" stroke-linecap="round"></path>`;
    }
    if (dot) {
      body += `<circle r="${dot.r}" cx="${dot.x}" cy="${dot.y}" fill="${color}"></circle>`;
    }
  }
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"' +
    ` viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">` +
    body +
    "</svg>";
  return "data:image/svg+xml;base64," + toBase64(svg);
}
