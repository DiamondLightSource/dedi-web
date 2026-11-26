import * as mathjs from "mathjs";
import { Vector2 } from "three";
import { Ray } from "../calculations/ray";
import {
  AppBeamstop,
  AppCircularDevice,
  AppDetector,
  AppBeamline,
} from "../utils/types";
import NumericRange from "./numericRange";
import { formatLogMessage } from "../utils/units";
import { pixelPosition } from "./pixels";
import {
  BinningOptions,
  QBin,
  binCoverage,
  makeBinEdges,
  pixelDeltaQ,
} from "./qbinning";
import { calculateDistanceFromQValue, calculateQValue } from "./qvalue";

/** q resolution at one end of the visible range, m⁻¹. */
export interface QResolution {
  /** Width of the bin at that end. */
  binWidth: number;
  /** Radial width of one pixel there. */
  pixelWidth: number;
}

export interface QRangeResult {
  /** Detector radii (m from the beam centre) spanning the visible q-range. */
  radialRange: NumericRange | null;
  /** First to last bin passing the coverage threshold, m⁻¹. */
  visibleQRange: NumericRange | null;
  /** The radial range at the extremes of camera length and wavelength, m⁻¹. */
  fullQRange: NumericRange | null;
  /** Every bin between the nearest and furthest live pixel. */
  bins: QBin[];
  /** Contiguous runs of bins passing the coverage threshold, m⁻¹. */
  accessibleQRanges: NumericRange[];
  /** Bin and pixel widths at each end of the visible range. */
  resolution: { min: QResolution; max: QResolution } | null;
}

const emptyResult: QRangeResult = {
  radialRange: null,
  visibleQRange: null,
  fullQRange: null,
  bins: [],
  accessibleQRanges: [],
  resolution: null,
};

/**
 * Computes the azimuthally integrated q-range.
 *
 *   1. Bin q between the nearest and furthest live pixel at the current
 *      camera length and wavelength, and find each bin's azimuthal coverage.
 *   2. Visible q-range — the first to last bin whose coverage is non-zero
 *      and at least `threshold` (0–1).
 *   3. Full q-range — the radii of the visible range evaluated at the
 *      extreme (L, λ) settings:
 *      - max q  →  shortest L,  shortest λ,  outer radius
 *      - min q  →  longest  L,  longest  λ,  inner radius
 */
export function computeQrange(
  coverage: AzimuthalCoverage,
  beamline: AppBeamline,
  binning: BinningOptions,
  threshold: number,
): QRangeResult {
  const L = beamline.cameraLength ?? NaN;
  const lambda = beamline.wavelength.toSI().toNumber();
  if (!coverage.radialExtent || !(L > 0) || !(lambda > 0)) {
    return emptyResult;
  }

  const qLo = calculateQValue(coverage.radialExtent.min, L, lambda);
  const qHi = calculateQValue(coverage.radialExtent.max, L, lambda);
  if (qLo === null || qHi === null) return emptyResult;

  const bins = binCoverage(
    coverage,
    makeBinEdges(qLo, qHi, binning),
    L,
    lambda,
  );

  // Merge neighbouring passing bins into runs, clamped to the live q extent
  // (a fixed-width last bin may overrun it).
  const accessibleQRanges: NumericRange[] = [];
  let run: NumericRange | null = null;
  for (const bin of bins) {
    if (bin.coverage > 0 && bin.coverage >= threshold) {
      const max = Math.min(bin.qMax, qHi);
      if (run) run.max = max;
      else run = new NumericRange(bin.qMin, max);
    } else if (run) {
      accessibleQRanges.push(run);
      run = null;
    }
  }
  if (run) accessibleQRanges.push(run);
  if (accessibleQRanges.length === 0) return { ...emptyResult, bins };

  const visibleQRange = new NumericRange(
    accessibleQRanges[0].min,
    accessibleQRanges[accessibleQRanges.length - 1].max,
  );
  const radialRange = new NumericRange(
    calculateDistanceFromQValue(visibleQRange.min, L, lambda) ?? NaN,
    calculateDistanceFromQValue(visibleQRange.max, L, lambda) ?? NaN,
  );

  const qAt = (r: number, camLen: mathjs.Unit, wavelength: mathjs.Unit) =>
    calculateQValue(r, camLen.toSI().toNumber(), wavelength.toSI().toNumber());
  const qFullMax = qAt(
    radialRange.max,
    beamline.cameraLimits.min,
    beamline.wavelengthLimits.min,
  );
  const qFullMin = qAt(
    radialRange.min,
    beamline.cameraLimits.max,
    beamline.wavelengthLimits.max,
  );
  const fullQRange =
    qFullMin !== null && qFullMax !== null
      ? new NumericRange(qFullMin, qFullMax)
      : null;

  const passing = bins.filter(
    (bin) => bin.coverage > 0 && bin.coverage >= threshold,
  );
  const pixelSize = Math.min(coverage.pixelSizeX, coverage.pixelSizeY);
  const resolutionAt = (bin: QBin, q: number): QResolution => ({
    binWidth: bin.qMax - bin.qMin,
    pixelWidth: pixelDeltaQ(q, L, lambda, pixelSize),
  });
  const resolution = {
    min: resolutionAt(passing[0], visibleQRange.min),
    max: resolutionAt(passing[passing.length - 1], visibleQRange.max),
  };

  console.info(
    formatLogMessage(`Visible q range: ${visibleQRange.toString()}`),
  );

  return {
    radialRange,
    visibleQRange,
    fullQRange,
    bins,
    accessibleQRanges,
    resolution,
  };
}

/**
 * The accessible detector area around the beam centre, sampled azimuthally.
 * Purely geometric: radii are in metres from the beam centre, so the result
 * does not depend on camera length or wavelength.
 */
export interface AzimuthalCoverage {
  /** Number of azimuthal samples, evenly spaced over 2π. */
  nPhi: number;
  /** Accessible radial intervals for each azimuth, sorted ascending. */
  intervals: NumericRange[][];
  /** Smallest and largest accessible radius over all azimuths, or null. */
  radialExtent: NumericRange | null;
  pixelSizeX: number;
  pixelSizeY: number;
}

const MIN_AZIMUTHS = 720;
const MAX_AZIMUTHS = 4096;

/**
 * Casts a ray from the beam centre at each of `nPhi` azimuths and records the
 * radial intervals that land on live pixels: inside the detector and the
 * camera tube, outside the beamstop clearance, and not in a module gap or
 * missing module.
 *
 * The number of azimuths is chosen so that the arc between neighbouring rays
 * at the furthest detector corner is no wider than the narrowest module gap.
 */
export function computeAzimuthalCoverage(
  detector: AppDetector,
  beamstop: AppBeamstop,
  cameraTube?: AppCircularDevice,
): AzimuthalCoverage {
  const pixelSizeX = detector.pixelSize.width.toSI().toNumber();
  const pixelSizeY = detector.pixelSize.height.toSI().toNumber();
  const centre = pixelPosition(beamstop.centre, detector).toSI().toVector2();
  const width = detector.resolution.width * pixelSizeX;
  const height = detector.resolution.height * pixelSizeY;

  if (!Number.isFinite(centre.x) || !Number.isFinite(centre.y)) {
    return {
      nPhi: 0,
      intervals: [],
      radialExtent: null,
      pixelSizeX,
      pixelSizeY,
    };
  }

  // The clearance is given in pixels, so it is elliptical for non-square pixels.
  const beamstopRadius = beamstop.diameter.toSI().toNumber() / 2;
  const clearancePx = beamstop.clearance ?? 0;
  const clearanceX = beamstopRadius + clearancePx * pixelSizeX;
  const clearanceY = beamstopRadius + clearancePx * pixelSizeY;

  let tube: { centre: Vector2; radius: number } | null = null;
  if (cameraTube && cameraTube.diameter.toSI().toNumber() !== 0) {
    tube = {
      centre: pixelPosition(cameraTube.centre, detector).toSI().toVector2(),
      radius: cameraTube.diameter.toSI().toNumber() / 2,
    };
  }

  const deadZones = computeDeadZones(detector, pixelSizeX, pixelSizeY);
  const nPhi = azimuthCount(detector, centre, width, height);

  const detectorTopLeft = new Vector2(0, height);
  const detectorDimensions = new Vector2(width, height);
  const intervals: NumericRange[][] = [];
  let rMin = Infinity;
  let rMax = -Infinity;

  for (let k = 0; k < nPhi; k++) {
    const phi = ((k + 0.5) * 2 * Math.PI) / nPhi;
    // Unit direction, so the ray parameter is the radius from the beam centre.
    const ray = new Ray(new Vector2(Math.cos(phi), Math.sin(phi)), centre);

    let range = ray.getRectangleIntersectionRange(
      detectorTopLeft,
      detectorDimensions,
    );
    if (range && tube) {
      range = range.intersect(
        ray.getCircleIntersectionRange(tube.radius, tube.centre),
      );
    }
    if (!range) {
      intervals.push([]);
      continue;
    }

    const blocked = [
      new NumericRange(0, ellipseRadius(clearanceX, clearanceY, phi)),
      ...deadZones
        .map(({ topLeft, dimensions }) =>
          ray.getRectangleIntersectionRange(topLeft, dimensions),
        )
        .filter((r): r is NumericRange => r !== null),
    ];
    const accessible = subtractIntervals(range, blocked).filter(
      (r) => r.max > r.min,
    );
    intervals.push(accessible);
    if (accessible.length > 0) {
      rMin = Math.min(rMin, accessible[0].min);
      rMax = Math.max(rMax, accessible[accessible.length - 1].max);
    }
  }

  return {
    nPhi,
    intervals,
    radialExtent: rMin <= rMax ? new NumericRange(rMin, rMax) : null,
    pixelSizeX,
    pixelSizeY,
  };
}

/**
 * Number of azimuths needed so that, at the furthest detector corner, the arc
 * between neighbouring rays is no wider than the narrowest module gap (or one
 * pixel when there is no mask).
 */
function azimuthCount(
  detector: AppDetector,
  centre: Vector2,
  width: number,
  height: number,
): number {
  const pixelSizeX = detector.pixelSize.width.toSI().toNumber();
  const pixelSizeY = detector.pixelSize.height.toSI().toNumber();
  const farthest = Math.max(
    ...[
      [0, 0],
      [width, 0],
      [0, height],
      [width, height],
    ].map(([x, y]) => Math.hypot(x - centre.x, y - centre.y)),
  );
  const features = detector.mask
    ? [
        detector.mask.horizontalGap * pixelSizeX,
        detector.mask.verticalGap * pixelSizeY,
      ].filter((g) => g > 0)
    : [];
  const finest =
    features.length > 0
      ? Math.min(...features)
      : Math.min(pixelSizeX, pixelSizeY);
  const n = Math.ceil((2 * Math.PI * farthest) / finest);
  if (!Number.isFinite(n)) return MIN_AZIMUTHS;
  return Math.min(MAX_AZIMUTHS, Math.max(MIN_AZIMUTHS, n));
}

/** Radius of an axis-aligned ellipse with semi-axes (a, b) at angle phi. */
function ellipseRadius(a: number, b: number, phi: number): number {
  if (a <= 0 || b <= 0) return 0;
  return 1 / Math.hypot(Math.cos(phi) / a, Math.sin(phi) / b);
}

/**
 * Returns an axis-aligned bounding box for each dead pixel region of the
 * detector mask, expressed in SI metres in the same coordinate system as the
 * scatter ray (x right, y downward, origin at detector top-left — matching
 * image/screen coordinates where pixel row 0 is at the top).
 *
 * Each bounding box is expressed as the pair (topLeft, dimensions) where
 * topLeft.y is the BOTTOM edge of the zone (maximum y, since y increases
 * downward), matching the convention of getRectangleIntersectionRange.
 *
 * Three types of dead region are enumerated:
 *   - Vertical gap strips between column modules (nH − 1 of them)
 *   - Horizontal gap strips between row modules  (nV − 1 of them)
 *   - Missing modules referenced by row-major index
 */
function computeDeadZones(
  detector: AppDetector,
  pixelSizeX: number,
  pixelSizeY: number,
): { topLeft: Vector2; dimensions: Vector2 }[] {
  if (!detector.mask) return [];

  const {
    horizontalModules: nH,
    verticalModules: nV,
    horizontalGap: gx,
    verticalGap: gy,
    missingModules,
  } = detector.mask;
  const W = detector.resolution.width;
  const H = detector.resolution.height;

  // Module dimensions in pixels (gaps are not part of a module)
  const mW = (W - (nH - 1) * gx) / nH;
  const mH = (H - (nV - 1) * gy) / nV;

  // Convert a pixel-space rectangle (col, row from top-left, y increases
  // downward) to the SI bounding box expected by getRectangleIntersectionRange.
  // topLeft.y is the MAXIMUM y in that function (i.e. the bottom edge of the
  // zone in screen/image space, since y increases downward).
  const toZone = (colPx: number, rowPx: number, wPx: number, hPx: number) => ({
    topLeft: new Vector2(colPx * pixelSizeX, (rowPx + hPx) * pixelSizeY),
    dimensions: new Vector2(wPx * pixelSizeX, hPx * pixelSizeY),
  });

  const zones: { topLeft: Vector2; dimensions: Vector2 }[] = [];

  // Vertical gap strips — one per inter-column boundary
  for (let i = 0; i < nH - 1; i++) {
    zones.push(toZone((i + 1) * mW + i * gx, 0, gx, H));
  }

  // Horizontal gap strips — one per inter-row boundary
  for (let j = 0; j < nV - 1; j++) {
    zones.push(toZone(0, (j + 1) * mH + j * gy, W, gy));
  }

  // Missing modules — row-major index k → (row, col)
  for (const k of missingModules ?? []) {
    const row = Math.floor(k / nH);
    const col = k % nH;
    zones.push(toZone(col * (mW + gx), row * (mH + gy), mW, mH));
  }

  return zones;
}

/**
 * Subtracts a set of blocked intervals from a full range, returning
 * the remaining accessible sub-intervals in ascending order.
 */
function subtractIntervals(
  full: NumericRange,
  blocked: NumericRange[],
): NumericRange[] {
  const sorted = blocked
    .filter((b) => b.max > full.min && b.min < full.max)
    .map(
      (b) =>
        new NumericRange(Math.max(b.min, full.min), Math.min(b.max, full.max)),
    )
    .sort((a, b) => a.min - b.min);

  const result: NumericRange[] = [];
  let cursor = full.min;

  for (const interval of sorted) {
    if (interval.min > cursor) {
      result.push(new NumericRange(cursor, interval.min));
    }
    cursor = Math.max(cursor, interval.max);
  }

  if (cursor < full.max) {
    result.push(new NumericRange(cursor, full.max));
  }

  return result;
}
