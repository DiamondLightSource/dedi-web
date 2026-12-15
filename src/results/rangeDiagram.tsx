import { useTheme } from "@mui/material";
import { useId } from "react";
import UnitRange from "../calculations/unitRange";
import { AngstromSymbol } from "../utils/units";

const formatUnit = (u: import("mathjs").Unit): string =>
  u
    .format({ precision: 3 })
    .replace("angstrom^-1", `${AngstromSymbol}⁻¹`)
    .replace("angstrom", AngstromSymbol)
    .replace("nm^-1", "nm⁻¹");

/** A q bin with its edges converted to the displayed quantity and units. */
export interface DiagramBin {
  /** One bin edge (for d the edges are reversed relative to q). */
  start: number;
  /** The other bin edge. */
  end: number;
  coverage: number;
  pixelCount: number;
  subPixel: boolean;
}

interface RangeDiagramProps {
  /** Every bin between the nearest and furthest live pixel. */
  bins: DiagramBin[];
  /** The visible range, in the same units as the bins. */
  visibleRange: UnitRange | null;
  /** The requested range, in the same units as the bins, if any. */
  requestedRange: UnitRange | null;
  /** Minimum coverage (0–1) for a bin to count as visible. */
  threshold: number;
  /** Draw the x axis logarithmically, e.g. for log-spaced bins. */
  logScale: boolean;
  /** Unit label for the axis and tooltips. */
  unitLabel: string;
}

// Layout of the 1000 × 220 viewBox: bars stand on BAR_BASE, up to BAR_HEIGHT.
const BAR_TOP = 40;
const BAR_HEIGHT = 70;
const BAR_BASE = BAR_TOP + BAR_HEIGHT;

/**
 * Switch which side of the line text appears
 * depending on which side of 50% the value is
 * @param requestedValue - how far on the diagram to plot
 * @returns
 */
const getTextAnchor = (requestedValue: number): "start" | "end" => {
  return requestedValue < 500 ? "start" : "end";
};

const formatNumber = (v: number) => v.toPrecision(4);

/**
 * The azimuthal coverage of each q bin, as a bar chart over the range from
 * the nearest to the furthest live pixel. Bars that pass the coverage
 * threshold are coloured (green when the requested range is visible, red
 * when it is not); the rest are grey. Bins narrower than a pixel are hatched.
 */
export function RangeDiagram({
  bins,
  visibleRange,
  requestedRange,
  threshold,
  logScale,
  unitLabel,
}: RangeDiagramProps): React.JSX.Element | null {
  const theme = useTheme();
  const hatchId = useId();

  const edges = bins.flatMap((b) => [b.start, b.end]).filter(isFinite);
  if (edges.length === 0) return null;
  const lo = Math.min(...edges);
  const hi = Math.max(...edges);
  if (!(hi > lo)) return null;

  // Map a value in the bins' units to SVG x in [0, 1000].
  const useLog = logScale && lo > 0;
  const toSVG = useLog
    ? (v: number) => ((Math.log(v) - Math.log(lo)) / Math.log(hi / lo)) * 1000
    : (v: number) => ((v - lo) / (hi - lo)) * 1000;
  const clamp = (v: number) => Math.max(0, Math.min(1000, toSVG(v)));

  const passColour =
    requestedRange &&
    visibleRange &&
    !visibleRange.containsRange(requestedRange)
      ? theme.palette.error.main
      : theme.palette.success.main;
  const lineStyle = { stroke: theme.palette.text.primary, strokeWidth: 4 };
  const textStyle = {
    fontFamily: theme.typography.fontFamily,
    fontSize: "24px",
    fill: theme.palette.text.primary,
  };
  const axisTextStyle = {
    ...textStyle,
    fontSize: "20px",
    fill: theme.palette.text.secondary,
  };

  const markers = requestedRange
    ? [
        { label: "min", unit: requestedRange.min },
        { label: "max", unit: requestedRange.max },
      ].map(({ label, unit }) => {
        const v = unit.toNumber();
        return { label, value: formatUnit(unit), x: clamp(v), raw: toSVG(v) };
      })
    : [];

  const thresholdY = BAR_BASE - threshold * BAR_HEIGHT;

  return (
    <svg
      viewBox="0 0 1000 220"
      style={{
        display: "block",
        maxHeight: "160px",
        width: "100%",
        border: `1px solid ${theme.palette.divider}`,
        borderRadius: theme.shape.borderRadius,
      }}
    >
      <defs>
        <pattern
          id={hatchId}
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="8"
            stroke={theme.palette.warning.main}
            strokeWidth="4"
          />
        </pattern>
      </defs>

      {/* 100% coverage guide */}
      <rect
        x={0}
        y={BAR_TOP}
        width={1000}
        height={BAR_HEIGHT}
        fill={theme.palette.action.hover}
      />

      {/* One bar per bin, height = azimuthal coverage */}
      {bins.map((bin, i) => {
        const x0 = clamp(Math.min(bin.start, bin.end));
        const x1 = clamp(Math.max(bin.start, bin.end));
        const width = x1 - x0;
        const height = bin.coverage * BAR_HEIGHT;
        const passes = bin.coverage > 0 && bin.coverage >= threshold;
        const separated = width > 3;
        const title =
          `${formatNumber(Math.min(bin.start, bin.end))}–` +
          `${formatNumber(Math.max(bin.start, bin.end))} ${unitLabel}: ` +
          `${(bin.coverage * 100).toFixed(1)}% coverage, ` +
          `~${Math.round(bin.pixelCount)} pixels` +
          (bin.subPixel ? ", narrower than a pixel" : "");
        return (
          <g key={i}>
            <rect
              x={x0}
              y={BAR_BASE - height}
              width={width}
              height={height}
              fill={passes ? passColour : theme.palette.grey[500]}
              stroke={separated ? theme.palette.background.paper : "none"}
              strokeWidth={separated ? 1 : 0}
            />
            {bin.subPixel && (
              <rect
                x={x0}
                y={BAR_BASE - height}
                width={width}
                height={height}
                fill={`url(#${hatchId})`}
                opacity={0.6}
              />
            )}
            {/* Full-height hit area so empty bins still show a tooltip */}
            <rect
              x={x0}
              y={BAR_TOP}
              width={width}
              height={BAR_HEIGHT}
              fill="transparent"
            >
              <title>{title}</title>
            </rect>
          </g>
        );
      })}

      {/* Coverage threshold */}
      {threshold > 0 && (
        <line
          x1={0}
          y1={thresholdY}
          x2={1000}
          y2={thresholdY}
          style={{
            stroke: theme.palette.text.primary,
            strokeWidth: 2,
            strokeDasharray: "10 6",
          }}
        />
      )}

      {/* Requested range markers — line + label above bar */}
      {markers.map(({ label, x, raw }) => (
        <g key={label}>
          <line x1={x} y1={8} x2={x} y2={124} style={lineStyle} />
          <text x={x} y={30} textAnchor={getTextAnchor(raw)} style={textStyle}>
            {label}
          </text>
        </g>
      ))}

      {/* Axis baseline and end ticks */}
      <line
        x1={0}
        y1={124}
        x2={1000}
        y2={124}
        style={{ stroke: theme.palette.text.disabled, strokeWidth: 2 }}
      />
      {[0, 1000].map((x) => (
        <line
          key={x}
          x1={x}
          y1={124}
          x2={x}
          y2={140}
          style={{ stroke: theme.palette.text.disabled, strokeWidth: 2 }}
        />
      ))}

      {/* Axis end labels: nearest and furthest live pixel */}
      <text x={8} y={168} textAnchor="start" style={axisTextStyle}>
        {`${formatNumber(lo)} ${unitLabel}`}
      </text>
      <text x={992} y={168} textAnchor="end" style={axisTextStyle}>
        {`${formatNumber(hi)} ${unitLabel}`}
      </text>

      {/* Requested range formatted values */}
      {markers.map(({ label, value, x, raw }) => (
        <text
          key={label}
          x={x}
          y={205}
          textAnchor={getTextAnchor(raw)}
          style={{ ...axisTextStyle, fill: theme.palette.text.primary }}
        >
          {value}
        </text>
      ))}
    </svg>
  );
}
