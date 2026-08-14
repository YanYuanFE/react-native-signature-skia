/**
 * Reference implementation for the port tests: Point, Bezier and the
 * width-calculation methods copied VERBATIM (modulo `var`->class syntax) from
 * signature_pad v3.0.0-beta.3 as vendored in
 * react-native-signature-canvas/h5/js/signature_pad.js.
 * Do not "improve" this file — it is the golden reference the TS port is
 * compared against.
 */

export class Point {
  constructor(x, y, time) {
    this.x = x;
    this.y = y;
    this.time = time || Date.now();
  }
  distanceTo(start) {
    return Math.sqrt(
      Math.pow(this.x - start.x, 2) + Math.pow(this.y - start.y, 2)
    );
  }
  velocityFrom(start) {
    return this.time !== start.time
      ? this.distanceTo(start) / (this.time - start.time)
      : 0;
  }
}

export class Bezier {
  constructor(startPoint, control2, control1, endPoint, startWidth, endWidth) {
    this.startPoint = startPoint;
    this.control2 = control2;
    this.control1 = control1;
    this.endPoint = endPoint;
    this.startWidth = startWidth;
    this.endWidth = endWidth;
  }
  static fromPoints(points, widths) {
    var c2 = this.calculateControlPoints(points[0], points[1], points[2]).c2;
    var c3 = this.calculateControlPoints(points[1], points[2], points[3]).c1;
    return new Bezier(points[1], c2, c3, points[2], widths.start, widths.end);
  }
  static calculateControlPoints(s1, s2, s3) {
    var dx1 = s1.x - s2.x;
    var dy1 = s1.y - s2.y;
    var dx2 = s2.x - s3.x;
    var dy2 = s2.y - s3.y;
    var m1 = { x: (s1.x + s2.x) / 2.0, y: (s1.y + s2.y) / 2.0 };
    var m2 = { x: (s2.x + s3.x) / 2.0, y: (s2.y + s3.y) / 2.0 };
    var l1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
    var l2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);
    var dxm = m1.x - m2.x;
    var dym = m1.y - m2.y;
    var k = l2 / (l1 + l2);
    var cm = { x: m2.x + dxm * k, y: m2.y + dym * k };
    var tx = s2.x - cm.x;
    var ty = s2.y - cm.y;
    return {
      c1: new Point(m1.x + tx, m1.y + ty, 1),
      c2: new Point(m2.x + tx, m2.y + ty, 1),
    };
  }
  length() {
    var steps = 10;
    var length = 0;
    var px;
    var py;
    for (var i = 0; i <= steps; i += 1) {
      var t = i / steps;
      var cx = this.point(
        t,
        this.startPoint.x,
        this.control1.x,
        this.control2.x,
        this.endPoint.x
      );
      var cy = this.point(
        t,
        this.startPoint.y,
        this.control1.y,
        this.control2.y,
        this.endPoint.y
      );
      if (i > 0) {
        var xdiff = cx - px;
        var ydiff = cy - py;
        length += Math.sqrt(xdiff * xdiff + ydiff * ydiff);
      }
      px = cx;
      py = cy;
    }
    return length;
  }
  point(t, start, c1, c2, end) {
    return (
      start * (1.0 - t) * (1.0 - t) * (1.0 - t) +
      3.0 * c1 * (1.0 - t) * (1.0 - t) * t +
      3.0 * c2 * (1.0 - t) * t * t +
      end * t * t * t
    );
  }
}

/**
 * Mirror of SignaturePad's stroke state (_reset/_addPoint/_calculateCurveWidths/
 * _strokeWidth) plus the per-group replay loop from _fromData.
 */
export class ReferencePad {
  constructor(options = {}) {
    this.velocityFilterWeight = options.velocityFilterWeight || 0.7;
    this.minWidth = options.minWidth || 0.5;
    this.maxWidth = options.maxWidth || 2.5;
    this.dotSize =
      options.dotSize ||
      function dotSize() {
        return (this.minWidth + this.maxWidth) / 2;
      };
    this._reset();
  }
  _reset() {
    this._lastPoints = [];
    this._lastVelocity = 0;
    this._lastWidth =
      typeof this.dotSize === "function" ? this.dotSize.call(this) : this.dotSize;
  }
  _addPoint(point, minWidth = this.minWidth, maxWidth = this.maxWidth) {
    var _lastPoints = this._lastPoints;
    _lastPoints.push(point);
    if (_lastPoints.length > 2) {
      if (_lastPoints.length === 3) {
        _lastPoints.unshift(_lastPoints[0]);
      }
      var widths = this._calculateCurveWidths(
        _lastPoints[1],
        _lastPoints[2],
        minWidth,
        maxWidth
      );
      var curve = Bezier.fromPoints(_lastPoints, widths);
      _lastPoints.shift();
      return curve;
    }
    return null;
  }
  _calculateCurveWidths(startPoint, endPoint, minWidth, maxWidth) {
    var velocity =
      this.velocityFilterWeight * endPoint.velocityFrom(startPoint) +
      (1 - this.velocityFilterWeight) * this._lastVelocity;
    var newWidth = this._strokeWidth(velocity, minWidth, maxWidth);
    var widths = { end: newWidth, start: this._lastWidth };
    this._lastVelocity = velocity;
    this._lastWidth = newWidth;
    return widths;
  }
  _strokeWidth(velocity, minWidth, maxWidth) {
    return Math.max(maxWidth / (velocity + 1), minWidth);
  }
  /** Per-group section of _fromData. */
  replayGroup(group) {
    var out = { curves: [], dot: null };
    this._reset();
    this._lastWidth = group.dotSize;
    if (group.points.length > 1) {
      for (var j = 0; j < group.points.length; j++) {
        var p = group.points[j];
        var curve = this._addPoint(
          new Point(p.x, p.y, p.time),
          group.minWidth,
          group.maxWidth
        );
        if (curve) out.curves.push(curve);
      }
    } else {
      out.dot = {
        x: group.points[0].x,
        y: group.points[0].y,
        r: group.dotSize,
      };
    }
    return out;
  }
}
