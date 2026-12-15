import {
  Box,
  Card,
  CardContent,
  FormControl,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Slider,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { BinMode, MAX_BINS } from "../calculations/qbinning";
import { parseNumericInput } from "../utils/units";
import { nonNegativeInputProps } from "../utils/numericInput";
import { sanitizeNumber } from "../utils/types";
import { ResultsConfig } from "./resultsBar";

const binModeLabels: Record<BinMode, string> = {
  [BinMode.linear]: "Linear, N bins",
  [BinMode.log]: "Logarithmic, N bins",
  [BinMode.width]: "Fixed width Δq",
};

/**
 * Controls for the azimuthal integration: how q is binned, and the minimum
 * azimuthal coverage a bin needs to count towards the visible range.
 */
export default function BinningControls({
  config,
  updateConfig,
  defaultBins,
  qUnitsLabel,
}: {
  config: ResultsConfig;
  updateConfig: (partial: Partial<ResultsConfig>) => void;
  /** Bin count used when the user leaves N empty. */
  defaultBins: number;
  /** Display label for the q units the bin width is entered in. */
  qUnitsLabel: string;
}): React.JSX.Element {
  const isWidth = config.binMode === BinMode.width;
  return (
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
          Azimuthal Integration
        </Typography>
      </Box>
      <CardContent>
        <Stack spacing={2} sx={{ minWidth: 220 }}>
          <FormControl size="small">
            <InputLabel>Binning</InputLabel>
            <Select
              label="Binning"
              value={config.binMode}
              onChange={(event) =>
                updateConfig({ binMode: event.target.value as BinMode })
              }
            >
              {Object.values(BinMode).map((mode) => (
                <MenuItem key={mode} value={mode}>
                  {binModeLabels[mode]}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          {isWidth ? (
            <TextField
              type="number"
              size="small"
              label="Bin width Δq"
              value={sanitizeNumber(config.binWidth)}
              placeholder="one pixel"
              onChange={(event) =>
                updateConfig({
                  binWidth: parseNumericInput(event.target.value),
                })
              }
              slotProps={{
                inputLabel: { shrink: true },
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      {qUnitsLabel}
                    </InputAdornment>
                  ),
                },
                htmlInput: nonNegativeInputProps,
              }}
            />
          ) : (
            <TextField
              type="number"
              size="small"
              label="Number of bins"
              value={sanitizeNumber(config.nBins)}
              placeholder={`auto (${defaultBins})`}
              onChange={(event) =>
                updateConfig({ nBins: parseNumericInput(event.target.value) })
              }
              slotProps={{
                inputLabel: { shrink: true },
                htmlInput: {
                  ...nonNegativeInputProps,
                  min: 1,
                  max: MAX_BINS,
                  step: 1,
                },
              }}
            />
          )}
          <Box>
            <Typography variant="body2" color="text.secondary">
              Minimum azimuthal coverage:{" "}
              {Math.round(config.coverageThreshold * 100)}%
            </Typography>
            <Slider
              size="small"
              min={0}
              max={100}
              step={5}
              value={Math.round(config.coverageThreshold * 100)}
              onChange={(_: Event, value: number | number[]) =>
                updateConfig({ coverageThreshold: (value as number) / 100 })
              }
              valueLabelDisplay="auto"
              valueLabelFormat={(v: number) => `${v}%`}
            />
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}
