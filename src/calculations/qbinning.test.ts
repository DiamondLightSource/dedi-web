import { expect, test } from "vitest";
import { unit } from "mathjs";
import {
  BinMode,
  MAX_BINS,
  binCoverage,
  defaultBinCount,
  makeBinEdges,
  pixelDeltaQ,
} from "./qbinning";
import { computeAzimuthalCoverage } from "./qrange";
import { calculateQValue } from "./qvalue";
import { createInternalDetector } from "../presets/presetManager";
import { AppBeamstop } from "../utils/types";

const options = (mode: BinMode, nBins = 1, binWidth = 0) => ({
  mode,
  nBins,
  binWidth,
});

// 100 mm × 100 mm with non-square pixels, beam in the middle.
const detector = createInternalDetector({
  resolution: { width: 1000, height: 500 },
  pixelSize: { width: 0.1, height: 0.2 },
});
const beamstop: AppBeamstop = {
  centre: { x: 500, y: 250 },
  diameter: unit(0, "mm"),
  clearance: 0,
};
const L = 1;
const lambda = 0.1e-9;
const qAt = (r: number) => calculateQValue(r, L, lambda)!;

test("makeBinEdges splits linearly", () => {
  expect(makeBinEdges(1, 2, options(BinMode.linear, 4))).toEqual([
    1, 1.25, 1.5, 1.75, 2,
  ]);
});

test("makeBinEdges splits logarithmically", () => {
  const edges = makeBinEdges(1, 100, options(BinMode.log, 2));
  expect(edges[0]).toBeCloseTo(1);
  expect(edges[1]).toBeCloseTo(10);
  expect(edges[2]).toBe(100);
});

test("makeBinEdges uses a fixed width, overrunning the top", () => {
  const edges = makeBinEdges(0, 1, options(BinMode.width, 1, 0.3));
  expect(edges).toHaveLength(5);
  expect(edges[4]).toBeCloseTo(1.2);
});

test("makeBinEdges caps the number of bins", () => {
  expect(makeBinEdges(0, 1, options(BinMode.linear, 1e6))).toHaveLength(
    MAX_BINS + 1,
  );
  expect(makeBinEdges(0, 1, options(BinMode.width, 1, 1e-9))).toHaveLength(
    MAX_BINS + 1,
  );
});

test("makeBinEdges is empty for an empty range", () => {
  expect(makeBinEdges(2, 1, options(BinMode.linear, 4))).toEqual([]);
  expect(makeBinEdges(NaN, 1, options(BinMode.linear, 4))).toEqual([]);
});

test("pixelDeltaQ matches the slope of q(r)", () => {
  const pixel = 1e-4;
  for (const r of [0.01, 0.1, 0.5]) {
    const h = 1e-7;
    const slope = (qAt(r + h) - qAt(r)) / h;
    expect(pixelDeltaQ(qAt(r), L, lambda, pixel) / (slope * pixel)).toBeCloseTo(
      1,
      4,
    );
  }
});

test("binCoverage is complete inside the inscribed circle", () => {
  const coverage = computeAzimuthalCoverage(detector, beamstop);
  const edges = makeBinEdges(0, qAt(0.05), options(BinMode.linear, 20));
  for (const bin of binCoverage(coverage, edges, L, lambda)) {
    expect(bin.coverage).toBeCloseTo(1, 6);
  }
});

test("binCoverage counts every live pixel once", () => {
  const coverage = computeAzimuthalCoverage(detector, beamstop);
  const edges = makeBinEdges(
    0,
    qAt(coverage.radialExtent!.max),
    options(BinMode.linear, 200),
  );
  const total = binCoverage(coverage, edges, L, lambda).reduce(
    (sum, bin) => sum + bin.pixelCount,
    0,
  );
  expect(total / (1000 * 500)).toBeCloseTo(1, 2);
});

test("binCoverage flags bins narrower than a pixel", () => {
  const coverage = computeAzimuthalCoverage(detector, beamstop);
  const qMax = qAt(coverage.radialExtent!.max);
  // Built directly, as makeBinEdges caps the count at MAX_BINS.
  const fine = binCoverage(
    coverage,
    Array.from({ length: 5001 }, (_, i) => (qMax * i) / 5000),
    L,
    lambda,
  );
  const coarse = binCoverage(
    coverage,
    makeBinEdges(0, qMax, options(BinMode.linear, 50)),
    L,
    lambda,
  );
  expect(fine.every((b) => b.subPixel)).toBe(true);
  expect(coarse.some((b) => b.subPixel)).toBe(false);
});

test("defaultBinCount gives about one pixel per bin, up to MAX_BINS", () => {
  // 0 to 50√2 mm at 0.1 mm per pixel would be ~707 bins.
  const coverage = computeAzimuthalCoverage(detector, beamstop);
  expect(defaultBinCount(coverage)).toBe(MAX_BINS);
});
