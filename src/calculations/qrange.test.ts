import { expect, test } from "vitest";
import { unit } from "mathjs";
import {
  AzimuthalCoverage,
  computeAzimuthalCoverage,
  computeQrange,
} from "./qrange";
import { calculateQValue } from "./qvalue";
import { BinMode, pixelDeltaQ } from "./qbinning";
import { createInternalDetector } from "../presets/presetManager";
import { AppBeamline, AppBeamstop } from "../utils/types";

// A 100 mm × 100 mm detector with non-square pixels (0.1 mm wide, 0.2 mm
// tall), so mixing up the x and y pixel sizes changes the answer.
const detector = createInternalDetector({
  resolution: { width: 1000, height: 500 },
  pixelSize: { width: 0.1, height: 0.2 },
});

// Point beamstop (no diameter, no clearance) in the middle of the detector.
const beamstop: AppBeamstop = {
  centre: { x: 500, y: 250 },
  diameter: unit(0, "mm"),
  clearance: 0,
};

function beamline(): AppBeamline {
  return {
    wavelengthLimits: { min: unit(0.05, "nm"), max: unit(0.2, "nm") },
    cameraLimits: {
      min: unit(1, "m"),
      max: unit(10, "m"),
      step: unit(0.5, "m"),
    },
    wavelength: unit(0.1, "nm"),
    cameraLength: 1,
  };
}

/** q = 4π·sin(θ)/λ with tan(2θ) = r/L, in m⁻¹. */
const qAt = (r: number, L: number, lambda: number) =>
  calculateQValue(r, L, lambda)!;

const linear = (nBins: number) => ({
  mode: BinMode.linear,
  nBins,
  binWidth: 0,
});

/** Coverage and q-range for the test detector with a 10 px clearance. */
function qrange(threshold: number, nBins = 100) {
  const withClearance: AppBeamstop = { ...beamstop, clearance: 10 };
  const coverage = computeAzimuthalCoverage(detector, withClearance);
  return {
    coverage,
    ...computeQrange(coverage, beamline(), linear(nBins), threshold),
  };
}

test("computeQrange spans the nearest to the furthest live pixel", () => {
  // 10 px clearance × 0.1 mm = 1 mm along x; corners are 50√2 mm away.
  const { visibleQRange, coverage } = qrange(0);
  expect(visibleQRange!.min / qAt(0.001, 1, 0.1e-9)).toBeCloseTo(1, 4);
  expect(
    visibleQRange!.max / qAt(coverage.radialExtent!.max, 1, 0.1e-9),
  ).toBeCloseTo(1, 6);
});

test("computeQrange with full coverage stops at the inscribed circle", () => {
  // Rings are complete out to the 50 mm half-width.
  const { visibleQRange } = qrange(1);
  expect(visibleQRange!.max / qAt(0.05, 1, 0.1e-9)).toBeCloseTo(1, 1);
  expect(visibleQRange!.max).toBeLessThanOrEqual(qAt(0.05, 1, 0.1e-9));
});

test("computeQrange ranges shrink as the threshold rises", () => {
  const any = qrange(0).visibleQRange!;
  const half = qrange(0.5).visibleQRange!;
  const full = qrange(1).visibleQRange!;
  expect(any.containsRange(half)).toBe(true);
  expect(half.containsRange(full)).toBe(true);
  expect(half.max).toBeLessThan(any.max);
});

test("computeQrange gives the full q-range across the camera and wavelength limits", () => {
  // Max q: outer radius, shortest L (1 m), shortest λ (0.05 nm).
  // Min q: inner radius, longest L (10 m), longest λ (0.2 nm).
  const { fullQRange, radialRange } = qrange(0);
  expect(fullQRange!.max / qAt(radialRange!.max, 1, 0.05e-9)).toBeCloseTo(1, 6);
  expect(fullQRange!.min / qAt(radialRange!.min, 10, 0.2e-9)).toBeCloseTo(1, 6);
});

test("computeQrange's full q-range contains the visible q-range", () => {
  const { fullQRange, visibleQRange } = qrange(0);
  expect(fullQRange!.containsRange(visibleQRange!)).toBe(true);
});

test("computeQrange reports bin and pixel widths at each end", () => {
  const { resolution, visibleQRange, coverage } = qrange(0, 100);
  const qLo = qAt(coverage.radialExtent!.min, 1, 0.1e-9);
  const qHi = qAt(coverage.radialExtent!.max, 1, 0.1e-9);
  expect(resolution!.min.binWidth / ((qHi - qLo) / 100)).toBeCloseTo(1, 6);
  expect(resolution!.max.pixelWidth).toBeCloseTo(
    pixelDeltaQ(visibleQRange!.max, 1, 0.1e-9, 0.1e-3),
  );
});

test("computeQrange returns no range without a wavelength", () => {
  const coverage = computeAzimuthalCoverage(detector, beamstop);
  const noWavelength = { ...beamline(), wavelength: unit(NaN, "nm") };
  const { visibleQRange, bins } = computeQrange(
    coverage,
    noWavelength,
    linear(10),
    0,
  );
  expect(visibleQRange).toBeNull();
  expect(bins).toEqual([]);
});

test("computeQrange returns no range when the beam centre is unset", () => {
  const coverage = computeAzimuthalCoverage(detector, {
    ...beamstop,
    centre: { x: null, y: null },
  });
  expect(
    computeQrange(coverage, beamline(), linear(10), 0).visibleQRange,
  ).toBeNull();
});

/** Fraction of azimuths whose accessible intervals contain radius r. */
const fractionAt = (coverage: AzimuthalCoverage, r: number) =>
  coverage.intervals.filter((list) => list.some((i) => i.containsValue(r)))
    .length / coverage.nPhi;

test("computeAzimuthalCoverage spans the clearance edge to the far corner", () => {
  // Clearance 10 px: 1 mm along x, 2 mm along y. Corners are 50√2 mm away.
  const withClearance: AppBeamstop = { ...beamstop, clearance: 10 };
  const { radialExtent } = computeAzimuthalCoverage(detector, withClearance);
  expect(radialExtent!.min / 0.001).toBeCloseTo(1, 4);
  expect(radialExtent!.max / Math.hypot(0.05, 0.05)).toBeCloseTo(1, 2);
});

test("computeAzimuthalCoverage covers full rings inside the inscribed circle", () => {
  const coverage = computeAzimuthalCoverage(detector, beamstop);
  expect(fractionAt(coverage, 0.03)).toBe(1);
});

test("computeAzimuthalCoverage covers partial rings beyond the detector edge", () => {
  // Beyond the 50 mm half-width, four arcs of 2·acos(h/r) fall off the detector.
  const coverage = computeAzimuthalCoverage(detector, beamstop);
  const expected = 1 - (4 / Math.PI) * Math.acos(0.05 / 0.06);
  expect(Math.abs(fractionAt(coverage, 0.06) - expected)).toBeLessThan(
    2 / coverage.nPhi,
  );
});

test("computeAzimuthalCoverage does not depend on which side the beam is", () => {
  const left = computeAzimuthalCoverage(detector, {
    ...beamstop,
    centre: { x: 300, y: 250 },
  });
  const right = computeAzimuthalCoverage(detector, {
    ...beamstop,
    centre: { x: 700, y: 250 },
  });
  expect(left.radialExtent!.min).toBeCloseTo(right.radialExtent!.min, 6);
  expect(left.radialExtent!.max).toBeCloseTo(right.radialExtent!.max, 6);
  for (const r of [0.01, 0.03, 0.05, 0.07]) {
    expect(Math.abs(fractionAt(left, r) - fractionAt(right, r))).toBeLessThan(
      2 / left.nPhi,
    );
  }
});

test("computeAzimuthalCoverage removes a module gap from each ring", () => {
  // Two modules side by side with a 10 px (1 mm) gap from x = 49.5 to 50.5 mm.
  // With the beam at x = 30 mm the gap is d = 19.5 mm away and w = 1 mm wide,
  // so a ring of radius r loses two arcs of acos(d/r) − acos((d+w)/r).
  const masked = createInternalDetector({
    resolution: { width: 1000, height: 500 },
    pixelSize: { width: 0.1, height: 0.2 },
    mask: {
      horizontalModules: 2,
      verticalModules: 1,
      horizontalGap: 10,
      verticalGap: 0,
    },
  });
  const coverage = computeAzimuthalCoverage(masked, {
    ...beamstop,
    centre: { x: 300, y: 250 },
  });
  const r = 0.025;
  const lost = Math.acos(0.0195 / r) - Math.acos(0.0205 / r);
  const expected = 1 - (2 * lost) / (2 * Math.PI);
  expect(Math.abs(fractionAt(coverage, r) - expected)).toBeLessThan(
    2 / coverage.nPhi,
  );
});

test("computeAzimuthalCoverage is empty without a beam centre", () => {
  const coverage = computeAzimuthalCoverage(detector, {
    ...beamstop,
    centre: { x: null, y: null },
  });
  expect(coverage.radialExtent).toBeNull();
  expect(coverage.intervals).toEqual([]);
});
