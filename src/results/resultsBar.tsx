import {
  Box,
  Card,
  CardContent,
  FormControl,
  FormControlLabel,
  FormLabel,
  InputAdornment,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import { unit } from "mathjs";
import NumericRange from "../calculations/numericRange";
import UnitRange from "../calculations/unitRange";
import {
  AngstromSymbol,
  ReciprocalWavelengthUnits,
  WavelengthUnits,
  parseNumericInput,
} from "../utils/units";
import { MessageDiagram } from "./MessageDiagram";
import BinningControls from "./binningControls";
import { BinMode } from "../calculations/qbinning";
import { DiagramBin, RangeDiagram } from "./rangeDiagram";
import { QBin } from "../calculations/qbinning";
import { QResolution } from "../calculations/qrange";
import { useMemo } from "react";
import RangeTable from "./rangeTable";
import { ScatteringOptions } from "./scatteringQuantities";
import { convertFromQtoD, convertFromQToS } from "./scatteringQuantities";
import { sanitizeNumber } from "../utils/types";
import { nonNegativeInputProps } from "../utils/numericInput";

export interface ResultsConfig {
  requested: ScatteringOptions;
  qUnits: ReciprocalWavelengthUnits;
  sUnits: ReciprocalWavelengthUnits;
  dUnits: WavelengthUnits;
  requestedMin: number | null;
  requestedMax: number | null;
  binMode: BinMode;
  /** Number of bins for the linear and log modes; null for the default. */
  nBins: number | null;
  /** Bin width in `qUnits` for the width mode; null for the default. */
  binWidth: number | null;
  /** Minimum azimuthal coverage (0–1) for a bin to count as visible. */
  coverageThreshold: number;
}

interface VisibilitySettings {
  textBoxUnits: WavelengthUnits | ReciprocalWavelengthUnits | null;
  diagramVisible: UnitRange | null;
  diagramRequested: UnitRange | null;
}

function getVisibilitySettings(
  visibleQRange: UnitRange,
  requestedRange: NumericRange | null,
  config: ResultsConfig,
): VisibilitySettings {
  if (!(visibleQRange && requestedRange)) {
    return {
      textBoxUnits: null,
      diagramVisible: null,
      diagramRequested: null,
    };
  }

  if (config.requested === ScatteringOptions.d) {
    return {
      textBoxUnits: config.dUnits,
      diagramVisible: visibleQRange
        .apply(convertFromQtoD)
        .to(config.dUnits as string),
      diagramRequested: UnitRange.fromNumericRange(
        requestedRange,
        config.dUnits as string,
      ),
    };
  }

  if (config.requested === ScatteringOptions.s) {
    return {
      textBoxUnits: config.sUnits,
      diagramVisible: visibleQRange
        .apply(convertFromQToS)
        .to(config.sUnits as string),
      diagramRequested: UnitRange.fromNumericRange(
        requestedRange,
        config.sUnits as string,
      ),
    };
  }

  return {
    textBoxUnits: config.qUnits,
    diagramVisible: visibleQRange.to(config.qUnits as string),
    diagramRequested: UnitRange.fromNumericRange(
      requestedRange,
      config.qUnits as string,
    ),
  };
}

function RangeFormControl({
  config,
  updateConfig,
}: {
  config: ResultsConfig;
  updateConfig: (partial: Partial<ResultsConfig>) => void;
}): React.JSX.Element {
  return (
    <FormControl>
      <FormLabel>Requested Quantity</FormLabel>
      <RadioGroup
        row
        value={config.requested}
        onChange={(event) =>
          updateConfig({ requested: event.target.value as ScatteringOptions })
        }
      >
        <FormControlLabel
          value={ScatteringOptions.q}
          control={<Radio />}
          label={ScatteringOptions.q}
        />
        <FormControlLabel
          value={ScatteringOptions.s}
          control={<Radio />}
          label={ScatteringOptions.s}
        />
        <FormControlLabel
          value={ScatteringOptions.d}
          control={<Radio />}
          label={ScatteringOptions.d}
        />
      </RadioGroup>
    </FormControl>
  );
}

/**
 * Converts q in m⁻¹ to the displayed quantity (q, s or d) in its display units.
 */
function displayConversion(config: ResultsConfig): (q: number) => number {
  if (config.requested === ScatteringOptions.d) {
    const perMetre = unit(1, "m").toNumber(config.dUnits as string);
    return (q) => ((2 * Math.PI) / q) * perMetre;
  }
  const perInverseMetre = unit(1, "m^-1").toNumber(
    (config.requested === ScatteringOptions.s
      ? config.sUnits
      : config.qUnits) as string,
  );
  const scale =
    config.requested === ScatteringOptions.s ? 1 / (2 * Math.PI) : 1;
  return (q) => q * scale * perInverseMetre;
}

// NOTE when it's outside it's not redefined on every render
const displayUnits = (
  textBoxUnits: WavelengthUnits | ReciprocalWavelengthUnits | null,
): string => {
  if (textBoxUnits === null) return "";
  switch (textBoxUnits as string) {
    case "angstrom":
      return AngstromSymbol;
    case "angstrom^-1":
      return AngstromSymbol + "\u207b\u00b9";
    case "nm^-1":
      return "nm\u207b\u00b9";
    default:
      return textBoxUnits as string;
  }
};

interface ResultsBarProps {
  visibleQRange: NumericRange | null;
  /** Azimuthally integrated q bins, m⁻¹. */
  bins: QBin[];
  /** Bin and pixel q widths at each end of the visible range, m⁻¹. */
  resolution: { min: QResolution; max: QResolution } | null;
  /** Bin count used when the user leaves it empty. */
  defaultBins: number;
  config: ResultsConfig;
  updateConfig: (partial: Partial<ResultsConfig>) => void;
}

export default function ResultsBar({
  visibleQRange,
  bins,
  resolution,
  defaultBins,
  config,
  updateConfig,
}: ResultsBarProps) {
  const visibleQRangeUnits = UnitRange.fromNumericRange(
    visibleQRange,
    "m^-1",
  ).to(ReciprocalWavelengthUnits.nanometres);

  // Convert the bins to the displayed quantity and units. A scale factor is
  // used rather than mathjs units, as there can be thousands of bins.
  const diagramBins = useMemo((): DiagramBin[] => {
    const toDisplay = displayConversion(config);
    return bins.map((bin) => ({
      start: toDisplay(bin.qMin),
      end: toDisplay(bin.qMax),
      coverage: bin.coverage,
      pixelCount: bin.pixelCount,
      subPixel: bin.subPixel,
    }));
  }, [bins, config]);
  const hasSubPixelBins = bins.some((bin) => bin.subPixel);

  const requestedRange =
    config.requestedMax != null && config.requestedMin != null
      ? new NumericRange(config.requestedMin, config.requestedMax)
      : null;

  const handleRequestedMax = (event: React.ChangeEvent<HTMLInputElement>) => {
    updateConfig({ requestedMax: parseNumericInput(event.target.value) });
  };

  const handleRequestedMin = (event: React.ChangeEvent<HTMLInputElement>) => {
    updateConfig({ requestedMin: parseNumericInput(event.target.value) });
  };

  const { textBoxUnits, diagramVisible, diagramRequested } =
    getVisibilitySettings(visibleQRangeUnits, requestedRange, config);

  const units = displayUnits(textBoxUnits);
  const diagramUnits = displayUnits(
    config.requested === ScatteringOptions.d
      ? config.dUnits
      : config.requested === ScatteringOptions.s
        ? config.sUnits
        : config.qUnits,
  );
  return (
    <Stack spacing={1}>
      {/* Visible range and integration settings share a row, wrapping onto
          separate rows rather than squeezing when there is not enough width. */}
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
        <Box sx={{ flex: "1 1 auto" }}>
          <RangeTable
            qRange={visibleQRangeUnits}
            resolution={resolution}
            config={config}
            updateConfig={updateConfig}
          />
        </Box>
        <Box sx={{ flex: "1 1 auto" }}>
          <BinningControls
            config={config}
            updateConfig={updateConfig}
            defaultBins={defaultBins}
            qUnitsLabel={displayUnits(config.qUnits)}
          />
        </Box>
      </Stack>
      {/* Requested Range + Diagram, full width */}
      <Card variant="outlined" sx={{ p: 0, overflow: "hidden" }}>
        <Box
          sx={{
            px: 2,
            py: 0.75,
            bgcolor: "grey.100",
            borderBottom: 1,
            borderColor: "divider",
          }}
        >
          <Typography variant="subtitle1" fontWeight={600}>
            Requested Range
          </Typography>
        </Box>
        <CardContent>
          <Stack
            direction={{ md: "column", lg: "row" }}
            spacing={2}
            alignItems="center"
          >
            <Stack direction={"column"} spacing={1} sx={{ flexShrink: 0 }}>
              <RangeFormControl config={config} updateConfig={updateConfig} />
              <TextField
                type="number"
                label={`Min`}
                size="small"
                value={sanitizeNumber(config.requestedMin)}
                onChange={handleRequestedMin}
                slotProps={{
                  input: {
                    endAdornment: (
                      <InputAdornment position="end">
                        <Typography
                          variant="body2"
                          sx={{ minWidth: "4.5em", textAlign: "right" }}
                        >
                          {units}
                        </Typography>
                      </InputAdornment>
                    ),
                  },
                  htmlInput: nonNegativeInputProps,
                }}
              />
              <TextField
                type="number"
                label={`Max`}
                size="small"
                value={sanitizeNumber(config.requestedMax)}
                onChange={handleRequestedMax}
                slotProps={{
                  input: {
                    endAdornment: (
                      <InputAdornment position="end">
                        <Typography
                          variant="body2"
                          sx={{ minWidth: "4.5em", textAlign: "right" }}
                        >
                          {units}
                        </Typography>
                      </InputAdornment>
                    ),
                  },
                  htmlInput: nonNegativeInputProps,
                }}
              />
            </Stack>
            <Stack
              flexGrow={1}
              sx={{
                alignItems: "center",
                justifyContent: "center",
                width: "100%",
                minWidth: 0,
              }}
            >
              {diagramBins.length > 0 ? (
                <>
                  <RangeDiagram
                    bins={diagramBins}
                    visibleRange={diagramVisible}
                    requestedRange={diagramRequested}
                    threshold={config.coverageThreshold}
                    logScale={config.binMode === BinMode.log}
                    unitLabel={diagramUnits}
                  />
                  <Typography variant="caption" color="text.secondary">
                    Bar height: fraction of each q bin&apos;s ring on live
                    pixels.
                    {hasSubPixelBins &&
                      " Hatched bins are narrower than one pixel (oversampled)."}
                  </Typography>
                </>
              ) : (
                <MessageDiagram message="No solution" />
              )}
            </Stack>
          </Stack>
        </CardContent>
      </Card>
    </Stack>
  );
}
