import type { AzimuthalCoverage } from "./qrange";
import { calculateDistanceFromQValue } from "./qvalue";

/** How the q axis is divided into bins. */
export enum BinMode {
  /** A fixed number of bins, evenly spaced in q. */
  linear = "linear",
  /** A fixed number of bins, evenly spaced in log q. */
  log = "log",
  /** Bins of a fixed width Δq. */
  width = "width",
}

export interface BinningOptions {
  mode: BinMode;
  /** Number of bins, for the linear and log modes. */
  nBins: number;
  /** Bin width in m⁻¹, for the width mode. */
  binWidth: number;
}

/**
 * Upper limit on the number of bins. Binning is redone in the browser on every
 * change, and the range diagram draws a bar per bin; beyond a few hundred the
 * bars are narrower than a screen pixel, so more bins cost time without
 * showing anything.
 */
export const MAX_BINS = 350;

/** One azimuthally integrated q bin. */
export interface QBin {
  /** Lower bin edge, m⁻¹. */
  qMin: number;
  /** Upper bin edge, m⁻¹. */
  qMax: number;
  /** Fraction of the bin's annulus that lands on live pixels, 0–1. */
  coverage: number;
  /** Approximate number of live pixels contributing to the bin. */
  pixelCount: number;
  /** The bin is narrower in q than one pixel, so it is oversampled. */
  subPixel: boolean;
}

const clampCount = (n: number) =>
  Number.isFinite(n) ? Math.min(MAX_BINS, Math.max(1, Math.floor(n))) : 1;

/**
 * Bin edges covering [qLo, qHi]. Returns an empty list if the range is empty.
 * In width mode the last bin may extend past qHi; if more than MAX_BINS bins
 * would be needed, MAX_BINS linear bins are used instead.
 */
export function makeBinEdges(
  qLo: number,
  qHi: number,
  options: BinningOptions,
): number[] {
  if (!Number.isFinite(qLo) || !Number.isFinite(qHi) || !(qHi > qLo)) {
    return [];
  }

  if (options.mode === BinMode.width && options.binWidth > 0) {
    const n = Math.ceil((qHi - qLo) / options.binWidth);
    if (n <= MAX_BINS) {
      return Array.from(
        { length: n + 1 },
        (_, i) => qLo + i * options.binWidth,
      );
    }
    return linearEdges(qLo, qHi, MAX_BINS);
  }

  const n = clampCount(options.nBins);
  if (options.mode === BinMode.log) {
    // A beam centre on a live pixel gives q = 0, which has no logarithm.
    const lo = qLo > 0 ? qLo : qHi * 1e-4;
    const ratio = Math.log(qHi / lo);
    return Array.from({ length: n + 1 }, (_, i) =>
      i === n ? qHi : lo * Math.exp((ratio * i) / n),
    );
  }
  return linearEdges(qLo, qHi, n);
}

function linearEdges(qLo: number, qHi: number, n: number): number[] {
  return Array.from({ length: n + 1 }, (_, i) =>
    i === n ? qHi : qLo + ((qHi - qLo) * i) / n,
  );
}

/**
 * Radial width in q of one pixel of size `pixelSize` at scattering vector q:
 * dq/dr = (2π/λ)·cos θ·cos²2θ / L, from q = 4π·sin θ/λ and tan 2θ = r/L.
 */
export function pixelDeltaQ(
  q: number,
  cameraLength: number,
  wavelength: number,
  pixelSize: number,
): number {
  const theta = Math.asin((q * wavelength) / (4 * Math.PI));
  return (
    ((2 * Math.PI) / wavelength) *
    Math.cos(theta) *
    Math.cos(2 * theta) ** 2 *
    (pixelSize / cameraLength)
  );
}

/**
 * Number of bins giving about one pixel per bin across the radial extent,
 * capped at MAX_BINS.
 */
export function defaultBinCount(coverage: AzimuthalCoverage): number {
  if (!coverage.radialExtent) return 1;
  const { min, max } = coverage.radialExtent;
  const pixel = Math.min(coverage.pixelSizeX, coverage.pixelSizeY);
  return clampCount(Math.round((max - min) / pixel));
}

/**
 * Azimuthally integrates the live detector area into q bins.
 *
 * Each bin edge is mapped to a radius on the detector. For every azimuth, the
 * accessible radial intervals are split across the bins they overlap, adding
 * the area of each annular sector, Δφ·(r₁² − r₀²)/2. A bin's coverage is that
 * area over the full annulus, π·(r_b² − r_a²), i.e. the average over all
 * azimuths of the fraction of the ring that is live.
 */
export function binCoverage(
  coverage: AzimuthalCoverage,
  edges: number[],
  cameraLength: number,
  wavelength: number,
): QBin[] {
  const nBins = edges.length - 1;
  if (nBins < 1 || coverage.nPhi === 0) return [];

  // Edges beyond 2θ = 90° never reach a flat detector.
  const radii = edges.map(
    (q) => calculateDistanceFromQValue(q, cameraLength, wavelength) ?? Infinity,
  );
  const area = new Array<number>(nBins).fill(0);
  const dPhi = (2 * Math.PI) / coverage.nPhi;

  for (const intervals of coverage.intervals) {
    for (const { min: r0, max: r1 } of intervals) {
      let j = firstBinEndingAfter(radii, r0);
      while (j < nBins && radii[j] < r1) {
        const a = Math.max(r0, radii[j]);
        const b = Math.min(r1, radii[j + 1]);
        if (b > a) area[j] += (dPhi * (b * b - a * a)) / 2;
        j++;
      }
    }
  }

  const pixelArea = coverage.pixelSizeX * coverage.pixelSizeY;
  const pixelSize = Math.min(coverage.pixelSizeX, coverage.pixelSizeY);
  return area.map((binArea, j) => {
    const [ra, rb] = [radii[j], radii[j + 1]];
    const annulus = Math.PI * (rb * rb - ra * ra);
    const qMin = edges[j];
    const qMax = edges[j + 1];
    return {
      qMin,
      qMax,
      coverage: Number.isFinite(annulus) && annulus > 0 ? binArea / annulus : 0,
      pixelCount: binArea / pixelArea,
      subPixel:
        qMax - qMin <
        pixelDeltaQ((qMin + qMax) / 2, cameraLength, wavelength, pixelSize),
    };
  });
}

/** Index of the first bin [radii[j], radii[j+1]] whose upper edge is above r. */
function firstBinEndingAfter(radii: number[], r: number): number {
  let lo = 0;
  let hi = radii.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (radii[mid + 1] > r) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
