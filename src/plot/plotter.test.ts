import { expect, test } from "vitest";
import { unit } from "mathjs";
import { createPlots } from "./plotter";
import {
  calculateDistanceFromQValue,
  calculateQValue,
} from "../calculations/qvalue";
import NumericRange from "../calculations/numericRange";
import UnitRange from "../calculations/unitRange";
import { PlotAxes } from "./plotStore";
import { createInternalDetector } from "../presets/presetManager";
import { AppBeamline, AppBeamstop, Calibrant } from "../utils/types";

const detector = createInternalDetector({
  resolution: { width: 1000, height: 500 },
  pixelSize: { width: 0.1, height: 0.2 },
});

const beamstop: AppBeamstop = {
  centre: { x: 500, y: 250 },
  diameter: unit(4, "mm"),
  clearance: 10,
};

const beamline: AppBeamline = {
  wavelengthLimits: { min: unit(0.05, "nm"), max: unit(0.2, "nm") },
  cameraLimits: { min: unit(1, "m"), max: unit(10, "m"), step: unit(0.5, "m") },
  wavelength: unit(0.1, "nm"),
  angle: unit(0, "deg"),
  cameraLength: 1,
};

function plots(
  axes: PlotAxes,
  {
    calibrant = { d: [] } as Calibrant,
    beamlineConfig = beamline,
    radialRange = new NumericRange(0.01, 0.05) as NumericRange | null,
    requestedRange = null as UnitRange | null,
  } = {},
) {
  return createPlots(
    beamstop,
    detector,
    beamlineConfig,
    calibrant,
    radialRange,
    requestedRange,
    axes,
  );
}

// Camera length 5 cm: the +x detector edge (r = 50 mm) is at 2θ = 45°,
// where the small-angle approximation overestimates q by ~31%.
const wideAngle: AppBeamline = { ...beamline, cameraLength: 0.05 };

/** Exact q in nm⁻¹ at distance r (m) for L (m) and λ (m). */
const qNm = (r: number, L: number, lambda: number) =>
  calculateQValue(r, L, lambda)! * 1e-9;

test("pixel axes place the detector corner at its resolution", () => {
  const { plotDetector } = plots(PlotAxes.pixel);
  expect(plotDetector.upperBound.x).toBeCloseTo(1000);
  expect(plotDetector.upperBound.y).toBeCloseTo(500);
});

test("millimetre axes scale x and y by their own pixel sizes", () => {
  const { plotDetector, plotBeamstop } = plots(PlotAxes.millimetre);
  expect(plotDetector.upperBound.x).toBeCloseTo(100);
  expect(plotDetector.upperBound.y).toBeCloseTo(100);
  expect(plotBeamstop.centre.x).toBeCloseTo(50);
  expect(plotBeamstop.centre.y).toBeCloseTo(50);
});

test("pixel axes draw the visible range rings with each axis's pixel size", () => {
  // 10 mm = 100 px along x; 50 mm = 250 px along y
  const { plotVisibleRange } = plots(PlotAxes.pixel);
  const { inner, outer } = plotVisibleRange;
  expect(inner.endPointX.x - inner.centre.x).toBeCloseTo(100);
  expect(outer.endPointY.y - outer.centre.y).toBeCloseTo(250);
});

test("requested range rings sit at the detector radius of each q", () => {
  const q = (r: number) => unit(calculateQValue(r, 1, 0.1e-9)!, "m^-1");
  const { plotRequestedRange } = plots(PlotAxes.millimetre, {
    requestedRange: new UnitRange(q(0.02), q(0.04)),
  });
  const { inner, outer } = plotRequestedRange;
  expect(inner.endPointX.x - inner.centre.x).toBeCloseTo(20);
  expect(outer.endPointX.x - outer.centre.x).toBeCloseTo(40);
});

test("requested q beyond 2θ = 90° gives a ring that is not drawn", () => {
  // λ = 0.1 nm: 2θ = 90° at q = 4π·sin(45°)/λ ≈ 88.9 nm⁻¹
  const beyond = unit(100, "nm^-1");
  const { plotRequestedRange } = plots(PlotAxes.millimetre, {
    requestedRange: new UnitRange(beyond, beyond),
  });
  expect(
    calculateDistanceFromQValue(beyond.toSI().toNumber(), 1, 0.1e-9),
  ).toBeNull();
  expect(plotRequestedRange.outer.endPointX.x).toBeNaN();
});

test("clearance extends the beamstop radius by its pixel count on each axis", () => {
  // radius 2 mm + 10 px: x → 2 + 1 = 3 mm, y → 2 + 2 = 4 mm
  const { plotClearance } = plots(PlotAxes.millimetre);
  expect(plotClearance.endPointX.x - plotClearance.centre.x).toBeCloseTo(3);
  expect(plotClearance.endPointY.y - plotClearance.centre.y).toBeCloseTo(4);
});

test("calibrant rings beyond 2θ = 90° are not drawn", () => {
  // λ = 0.1 nm: rings need d > λ/√2 ≈ 0.071 nm, so d = 0.05 nm is unreachable
  const { plotCalibrant } = plots(PlotAxes.millimetre, {
    calibrant: { d: [1, 0.5, 0.05] },
  });
  expect(plotCalibrant.ringFractions).toHaveLength(2);
  expect(plotCalibrant.ringFractions.every((f) => f > 0)).toBe(true);
});

test("calibrant ring fractions are relative to the outermost reachable ring", () => {
  const { plotCalibrant } = plots(PlotAxes.millimetre, {
    calibrant: { d: [1, 0.5, 0.05] },
  });
  // The smallest reachable d (0.5 nm) is the outermost ring
  expect(Math.max(...plotCalibrant.ringFractions)).toBeCloseTo(1);
});

// --- reciprocal (q) axes ---

test("q axes put the beam centre at the origin", () => {
  const { plotBeamstop } = plots(PlotAxes.reciprocal, {
    beamlineConfig: wideAngle,
  });
  expect(plotBeamstop.centre.x).toBeCloseTo(0);
  expect(plotBeamstop.centre.y).toBeCloseTo(0);
});

test("q axes give the exact q of the visible range rings at wide angles", () => {
  // Outer ring at r = 50 mm
  const { plotVisibleRange } = plots(PlotAxes.reciprocal, {
    beamlineConfig: wideAngle,
  });
  const { outer } = plotVisibleRange;
  const q = qNm(0.05, 0.05, 0.1e-9);
  expect((outer.endPointX.x - outer.centre.x) / q).toBeCloseTo(1, 6);
  expect((outer.endPointY.y - outer.centre.y) / q).toBeCloseTo(1, 6);
});

test("on q axes, calibrant ring radii are proportional to q", () => {
  // q = 2π/d, so rings at d = 0.5 and 0.2 nm have radii in ratio 0.4 : 1
  const { plotCalibrant } = plots(PlotAxes.reciprocal, {
    beamlineConfig: wideAngle,
    calibrant: { d: [0.5, 0.2] },
  });
  expect(plotCalibrant.ringFractions[0]).toBeCloseTo(0.4, 6);
  expect(plotCalibrant.ringFractions[1]).toBeCloseTo(1, 6);
});

test("on mm axes, calibrant ring radii are proportional to detector distance", () => {
  // tan(2θ) ratio for d = 0.5 and 0.2 nm at λ = 0.1 nm, not the q ratio
  const tan2theta = (d: number) => Math.tan(2 * Math.asin(0.1 / (2 * d)));
  const { plotCalibrant } = plots(PlotAxes.millimetre, {
    beamlineConfig: wideAngle,
    calibrant: { d: [0.5, 0.2] },
  });
  expect(plotCalibrant.ringFractions[0]).toBeCloseTo(
    tan2theta(0.5) / tan2theta(0.2),
    6,
  );
});
