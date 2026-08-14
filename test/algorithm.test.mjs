import assert from "node:assert/strict";
import { test } from "node:test";

import {
  Point,
  StrokeBuilder,
  curveCircles,
  replayGroup,
  dataToSVG,
} from "../src/algorithm.ts";
import { ReferencePad } from "./reference.mjs";

const EPS = 1e-9;

const assertClose = (actual, expected, label) => {
  assert.ok(
    Math.abs(actual - expected) < EPS,
    `${label}: ${actual} !== ${expected}`
  );
};

const assertCurveEqual = (actual, expected, label) => {
  for (const key of ["startPoint", "control1", "control2", "endPoint"]) {
    assertClose(actual[key].x, expected[key].x, `${label}.${key}.x`);
    assertClose(actual[key].y, expected[key].y, `${label}.${key}.y`);
  }
  assertClose(actual.startWidth, expected.startWidth, `${label}.startWidth`);
  assertClose(actual.endWidth, expected.endWidth, `${label}.endWidth`);
};

// Deterministic LCG so the fuzz comparison is reproducible.
const makeRandom = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
};

const straightGroup = {
  color: "black",
  dotSize: 1.5,
  minWidth: 0.5,
  maxWidth: 2.5,
  compositeOperation: "source-over",
  points: [
    { x: 0, y: 0, time: 1000 },
    { x: 10, y: 0, time: 1100 },
    { x: 20, y: 0, time: 1200 },
    { x: 30, y: 0, time: 1300 },
  ],
};

test("golden values: straight stroke, 10px per 100ms", () => {
  const builder = new StrokeBuilder({ minWidth: 0.5, maxWidth: 2.5, dotSize: 1.5 });
  const curves = straightGroup.points
    .map((p) => builder.addPoint(new Point(p.x, p.y, p.time)))
    .filter(Boolean);

  assert.equal(curves.length, 2);
  // velocity = 0.7 * (10px / 100ms) = 0.07 → width = 2.5 / 1.07
  assertClose(curves[0].startWidth, 1.5, "first curve starts at dotSize");
  assertClose(curves[0].endWidth, 2.5 / 1.07, "first curve endWidth");
  // velocity = 0.7 * 0.1 + 0.3 * 0.07 = 0.091 → width = 2.5 / 1.091
  assertClose(curves[1].startWidth, 2.5 / 1.07, "second curve startWidth chains");
  assertClose(curves[1].endWidth, 2.5 / 1.091, "second curve endWidth");
  // Colinear points → control points on the same line, first span 0→10
  assertClose(curves[0].startPoint.x, 0, "start x");
  assertClose(curves[0].endPoint.x, 10, "end x");
  assertClose(curves[0].control1.x, 5, "control1 x");
  assertClose(curves[0].control2.x, 5, "control2 x");
  assertClose(curves[0].control1.y, 0, "control1 y");
});

test("curveCircles matches _drawCurve sampling", () => {
  const builder = new StrokeBuilder({ minWidth: 0.5, maxWidth: 2.5, dotSize: 1.5 });
  const curves = straightGroup.points
    .map((p) => builder.addPoint(new Point(p.x, p.y, p.time)))
    .filter(Boolean);
  const circles = curveCircles(curves[0]);

  // Straight 10px curve → length 10 → floor(10) * 2 = 20 steps
  assert.equal(circles.length, 20);
  assertClose(circles[0].x, 0, "first circle at curve start");
  assertClose(circles[0].r, 1.5, "first radius = startWidth (t=0)");
  const t = 19 / 20;
  assertClose(
    circles[19].r,
    1.5 + t * t * t * (2.5 / 1.07 - 1.5),
    "radius eases with t^3"
  );
});

test("fuzz: port replay matches verbatim reference implementation", () => {
  const random = makeRandom(0xc0ffee);
  for (let g = 0; g < 25; g += 1) {
    const pointCount = 2 + Math.floor(random() * 40);
    let x = random() * 300;
    let y = random() * 200;
    let time = 1_700_000_000_000 + Math.floor(random() * 1000);
    const points = [];
    for (let i = 0; i < pointCount; i += 1) {
      x += (random() - 0.5) * 40;
      y += (random() - 0.5) * 40;
      time += 1 + Math.floor(random() * 50); // includes dt=1 fast flicks
      points.push({ x, y, time });
    }
    const group = {
      color: "blue",
      dotSize: 0.5 + random() * 3,
      minWidth: 0.2 + random(),
      maxWidth: 2 + random() * 3,
      compositeOperation: g % 4 === 0 ? "destination-out" : "source-over",
      points,
    };

    const ported = replayGroup(group);
    const reference = new ReferencePad().replayGroup(group);

    assert.equal(
      ported.curves.length,
      reference.curves.length,
      `group ${g}: curve count`
    );
    ported.curves.forEach((curve, i) => {
      assertCurveEqual(curve, reference.curves[i], `group ${g} curve ${i}`);
    });
  }
});

test("single-point group replays as a dot", () => {
  const group = {
    color: "black",
    dotSize: 2,
    minWidth: 0.5,
    maxWidth: 2.5,
    compositeOperation: "source-over",
    points: [{ x: 7, y: 9, time: 1000 }],
  };
  const { curves, dot } = replayGroup(group);
  assert.equal(curves.length, 0);
  assert.deepEqual(dot, { x: 7, y: 9, r: 2 });
});

test("dataToSVG serializes curves like the WebView _toSVG", () => {
  const url = dataToSVG([straightGroup], 300, 200);
  assert.ok(url.startsWith("data:image/svg+xml;base64,"));
  const svg = Buffer.from(url.split(",")[1], "base64").toString("utf8");

  assert.ok(svg.includes('viewBox="0 0 300 200"'), "viewBox uses logical size");
  assert.ok(
    svg.includes('d="M 0.000,0.000 C 5.000,0.000 5.000,0.000 10.000,0.000"'),
    `first curve path missing in: ${svg}`
  );
  // stroke-width = endWidth * 2.25 = (2.5 / 1.07) * 2.25
  assert.ok(
    svg.includes(`stroke-width="${((2.5 / 1.07) * 2.25).toFixed(3)}"`),
    "stroke width scaled by 2.25"
  );
  assert.ok(svg.includes('stroke="black"'), "stroke color");
});

test("dataToSVG skips erase groups and renders dots", () => {
  const eraseGroup = {
    ...straightGroup,
    compositeOperation: "destination-out",
  };
  const dotGroup = {
    color: "red",
    dotSize: 2,
    minWidth: 0.5,
    maxWidth: 2.5,
    compositeOperation: "source-over",
    points: [{ x: 5, y: 6, time: 1000 }],
  };
  const svg = Buffer.from(
    dataToSVG([eraseGroup, dotGroup], 100, 100).split(",")[1],
    "base64"
  ).toString("utf8");

  assert.ok(!svg.includes("<path"), "erase strokes must not appear in SVG");
  assert.ok(
    svg.includes('<circle r="2" cx="5" cy="6" fill="red">'),
    "dot rendered as circle"
  );
});
