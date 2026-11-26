import {
  DataToHtml,
  DefaultInteractions,
  ResetZoomButton,
  SvgElement,
  SvgLine,
  SvgRect,
  VisCanvas,
} from "@h5web/lib";
import { Card, CardContent, Stack } from "@mui/material";
import Box from "@mui/material/Box";
import { type Unit, unit } from "mathjs";
import { Vector2, Vector3 } from "three";
import {
  computeAzimuthalCoverage,
  computeQrange,
} from "../calculations/qrange";
import { BinMode, defaultBinCount } from "../calculations/qbinning";
import NumericRange from "../calculations/numericRange";
import { getPointForQ } from "../calculations/qvalue";
import { pixelPosition } from "../calculations/pixels";
import { useBeamlineConfigStore } from "../data-entry/beamlineconfigStore";
import { useBeamstopStore } from "../data-entry/beamstopStore";
import { useCameraTubeStore } from "../data-entry/cameraTubeStore";
import { useDetectorStore } from "../data-entry/detectorStore";
import ResultsBar, { ResultsConfig } from "../results/resultsBar";
import LegendBar from "./legendBar";
import { usePlotStore } from "./plotStore";
import { color2String, getDomain } from "./plotUtils";
import SvgAxisAlignedEllipse from "./svgEllipse";
import SvgSegmentedLine from "./svgSegmentedLine";
import { remapSegmentsToSubRange } from "./segmentUtils";
import { useMemo, useState, useCallback } from "react";
import {
  ReciprocalWavelengthUnits,
  WavelengthUnits,
  formatLogMessage,
} from "../utils/units";
import SvgMask from "./svgMask";
import { createPlots } from "./plotter";
import UnitRange from "../calculations/unitRange";
import {
  ScatteringOptions,
  convertFromDtoQ,
  convertFromSToQ,
} from "../results/scatteringQuantities";
import SvgCalibrant from "./svgCalibrant";
import { AppDetector } from "../utils/types";

// The range is a single unbroken line; gaps now show up as reduced coverage.
const accessibleSegments: [number, number][] = [[0, 1]];

// Stable selector defined outside the component so its reference never changes
const detectorSelector = (state: { detector: AppDetector }) => state.detector;

/** Converts a scalar value to a mathjs Unit in q-space based on the current display config. */
function getUnit(value: number, config: ResultsConfig): Unit {
  if (config.requested === ScatteringOptions.d) {
    return convertFromDtoQ(unit(value, config.dUnits));
  }
  if (config.requested === ScatteringOptions.s) {
    return convertFromSToQ(unit(value, config.sUnits));
  }
  return unit(value, config.qUnits);
}

/**
 * A React component that plots a diagram of the system
 * @returns
 */
export default function CentrePlot(): React.JSX.Element {
  const plotConfig = usePlotStore();
  const beamlineConfig = useBeamlineConfigStore((s) => s.beamline);
  const detector = useDetectorStore(detectorSelector);
  const beamstop = useBeamstopStore((s) => s.beamstop);
  const cameraTube = useCameraTubeStore((s) => s.cameraTube);
  const [resultsConfig, setResultsConfig] = useState<ResultsConfig>({
    requested: ScatteringOptions.q,
    qUnits: ReciprocalWavelengthUnits.nanometres,
    sUnits: ReciprocalWavelengthUnits.nanometres,
    dUnits: WavelengthUnits.nanometres,
    requestedMin: null,
    requestedMax: null,
  });
  const updateResultsConfig = useCallback(
    (partial: Partial<ResultsConfig>) =>
      setResultsConfig((prev) => ({ ...prev, ...partial })),
    [],
  );
  const requestedRange = useMemo<UnitRange | null>(
    () =>
      resultsConfig.requestedMin != null && resultsConfig.requestedMax != null
        ? new UnitRange(
            getUnit(resultsConfig.requestedMin, resultsConfig),
            getUnit(resultsConfig.requestedMax, resultsConfig),
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      resultsConfig.requestedMin,
      resultsConfig.requestedMax,
      resultsConfig.requested,
      resultsConfig.qUnits,
      resultsConfig.sUnits,
      resultsConfig.dUnits,
    ],
  );
  const calibrant = plotConfig.calibrantRecord[plotConfig.currentCalibrant];

  // Purely geometric, so only recomputed when the detector layout changes.
  const coverage = useMemo(
    () => computeAzimuthalCoverage(detector, beamstop, cameraTube),
    [detector, beamstop, cameraTube],
  );

  const { visibleQRange, accessibleQRanges, radialRange } = useMemo(() => {
    console.info(formatLogMessage("Calculating Q range"));
    return computeQrange(
      coverage,
      beamlineConfig,
      {
        mode: BinMode.linear,
        nBins: defaultBinCount(coverage),
        binWidth: 0,
      },
      0,
    );
  }, [coverage, beamlineConfig]);

  // Draw the visible range as a line at the beamline angle.
  const { minPoint, maxPoint } = useMemo(() => {
    const centre = pixelPosition(beamstop.centre, detector).toSI().toVector2();
    const angle = beamlineConfig.angle.toSI().toNumber();
    const direction = new Vector2(Math.cos(angle), Math.sin(angle));
    const radii = radialRange ?? new NumericRange(0, 0);
    return {
      minPoint: direction.clone().multiplyScalar(radii.min).add(centre),
      maxPoint: direction.clone().multiplyScalar(radii.max).add(centre),
    };
  }, [radialRange, beamstop, detector, beamlineConfig]);

  // Compute gap segments for the requested range in detector-position space so
  // that gaps align with the mask regardless of the nonlinear q(r) mapping.
  const requestedSegments = useMemo((): [number, number][] => {
    if (!requestedRange) return [[0, 1]];
    const camLen = unit(beamlineConfig.cameraLength ?? NaN, "m");
    const beamstopCentre = pixelPosition(beamstop.centre, detector);
    const reqMinSI = getPointForQ(
      requestedRange.min,
      beamlineConfig.angle,
      camLen,
      beamlineConfig.wavelength,
      beamstopCentre,
    )
      .toSI()
      .toVector2();
    const reqMaxSI = getPointForQ(
      requestedRange.max,
      beamlineConfig.angle,
      camLen,
      beamlineConfig.wavelength,
      beamstopCentre,
    )
      .toSI()
      .toVector2();
    // Project requested endpoints onto the visible-range direction vector to
    // obtain fractions within the visible range.
    const dx = maxPoint.x - minPoint.x;
    const dy = maxPoint.y - minPoint.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return [];
    const reqMinFrac =
      ((reqMinSI.x - minPoint.x) * dx + (reqMinSI.y - minPoint.y) * dy) / len2;
    const reqMaxFrac =
      ((reqMaxSI.x - minPoint.x) * dx + (reqMaxSI.y - minPoint.y) * dy) / len2;
    return remapSegmentsToSubRange(accessibleSegments, reqMinFrac, reqMaxFrac);
  }, [
    requestedRange,
    minPoint,
    maxPoint,
    beamstop,
    beamlineConfig,
    detector,
  ]);

  const {
    plotBeamstop,
    plotCameraTube,
    plotDetector,
    plotClearance,
    plotVisibleRange,
    plotRequestedRange,
    plotCalibrant,
    domains,
  } = useMemo(() => {
    const {
      plotBeamstop,
      plotCameraTube,
      plotDetector,
      plotClearance,
      plotVisibleRange,
      plotRequestedRange,
      plotCalibrant,
    } = createPlots(
      beamstop,
      detector,
      beamlineConfig,
      calibrant,
      minPoint,
      maxPoint,
      requestedRange,
      plotConfig.plotAxes,
      cameraTube,
    );
    return {
      plotBeamstop,
      plotCameraTube,
      plotDetector,
      plotClearance,
      plotVisibleRange,
      plotRequestedRange,
      plotCalibrant,
      domains: getDomain(
        [
          plotDetector.lowerBound,
          plotDetector.upperBound,
          plotBeamstop.centre,
          plotBeamstop.endPointX,
          plotBeamstop.endPointY,
        ],
        [
          plotClearance.endPointX,
          plotClearance.endPointY,
          // plotVisibleRange.start,
          // plotVisibleRange.end,
          // plotRequestedRange.start,
          // plotRequestedRange.end,
        ],
      ),
    };
  }, [
    beamstop,
    detector,
    beamlineConfig,
    calibrant,
    minPoint,
    maxPoint,
    requestedRange,
    plotConfig.plotAxes,
    cameraTube,
  ]);
  return (
    <Stack
      direction="column"
      spacing={1}
      maxHeight={{ lg: "calc(98vh - 70px)" }}
      overflow={{ lg: "scroll" }}
      flexGrow={1}
    >
      <Stack direction={{ sm: "column", md: "row" }} spacing={1} flexGrow={1}>
        <Card variant="outlined" sx={{ aspectRatio: 1.07 / 1 }}>
          <CardContent sx={{ width: "100%", height: "100%" }}>
            <Box
              sx={{
                display: "grid",
                width: "100%",
                height: "100%",
                border: 1,
                borderColor: "divider",
                borderRadius: 1,
                overflow: "hidden",
              }}
            >
              <VisCanvas
                aspect={1}
                abscissaConfig={{
                  visDomain: [domains.xAxis.min, domains.xAxis.max],
                  showGrid: true,
                }}
                ordinateConfig={{
                  visDomain: [domains.yAxis.max, domains.yAxis.min],
                  showGrid: true,
                }}
              >
                <DefaultInteractions />
                <ResetZoomButton />
                <DataToHtml
                  points={[
                    plotBeamstop.centre,
                    plotBeamstop.endPointX,
                    plotBeamstop.endPointY,
                    plotClearance.centre,
                    plotClearance.endPointX,
                    plotClearance.endPointY,
                    plotCameraTube.centre,
                    plotCameraTube.endPointX,
                    plotCameraTube.endPointY,
                    plotDetector.lowerBound,
                    plotDetector.upperBound,
                    plotVisibleRange.start,
                    plotVisibleRange.end,
                    plotRequestedRange.start,
                    plotRequestedRange.end,
                    plotCalibrant.endPointX,
                    plotCalibrant.endPointY,
                  ]}
                >
                  {(
                    beamstopCentre,
                    beamstopEndPointX,
                    beamstopEndPointY,
                    clearanceCentre,
                    clearanceEndPointX,
                    clearanceEndPointY,
                    cameraTubeCentre,
                    cameraTubeEndPointX,
                    cameraTubeEndPointY,
                    detectorLower,
                    detectorUpper,
                    visibleRangeStart,
                    visibleRangeEnd,
                    requestedRangeStart,
                    requestedRangeEnd,
                    calibrantEndPointX,
                    calibrantEndPointY,
                  ) => (
                    <SvgElement>
                      {plotConfig.cameraTube && cameraTube && (
                        <SvgAxisAlignedEllipse
                          coords={[
                            cameraTubeCentre,
                            cameraTubeEndPointX,
                            cameraTubeEndPointY,
                          ]}
                          fill={color2String(plotConfig.cameraTubeColor)}
                          id="camera tube"
                        />
                      )}
                      {plotConfig.detector && (
                        <SvgRect
                          coords={[detectorLower, detectorUpper]}
                          fill={color2String(plotConfig.detectorColor)}
                          id="detector"
                        />
                      )}
                      {plotConfig.mask && detector.mask && (
                        <SvgMask
                          coords={[detectorLower, detectorUpper]}
                          fill={color2String(plotConfig.maskColor)}
                          numModules={
                            new Vector3(
                              detector.mask.horizontalModules,
                              detector.mask.verticalModules,
                            )
                          }
                          gapFraction={
                            new Vector3(
                              detector.mask.horizontalGap /
                                detector.resolution.width,
                              detector.mask.verticalGap /
                                detector.resolution.height,
                            )
                          }
                          missingSegments={detector.mask.missingModules ?? []}
                        />
                      )}
                      {plotConfig.calibrant && (
                        <SvgCalibrant
                          beamCentre={beamstopCentre}
                          endPointX={calibrantEndPointX}
                          endPointY={calibrantEndPointY}
                          ringFractions={plotCalibrant.ringFractions}
                          fill="transparent"
                          stroke={color2String(plotConfig.calibrantColor)}
                          strokeWidth="3"
                          id="calibrant"
                        />
                      )}
                      {plotConfig.inaccessibleRange && (
                        <SvgLine
                          coords={[beamstopCentre, visibleRangeStart]}
                          stroke={color2String(
                            plotConfig.inaccessibleRangeColor,
                          )}
                          strokeWidth={3}
                          id="inaccessible"
                        />
                      )}
                      {plotConfig.clearance && (
                        <SvgAxisAlignedEllipse
                          coords={[
                            clearanceCentre,
                            clearanceEndPointX,
                            clearanceEndPointY,
                          ]}
                          fill={color2String(plotConfig.clearanceColor)}
                          id="clearance"
                        />
                      )}
                      {plotConfig.visibleRange && visibleQRange && (
                        <SvgSegmentedLine
                          startPoint={visibleRangeStart}
                          endPoint={visibleRangeEnd}
                          segments={accessibleSegments}
                          stroke={color2String(plotConfig.visibleColor)}
                          strokeWidth={3}
                          id="visible"
                        />
                      )}
                      {plotConfig.requestedRange &&
                        requestedRange &&
                        visibleQRange && (
                          <SvgSegmentedLine
                            startPoint={requestedRangeStart}
                            endPoint={requestedRangeEnd}
                            segments={requestedSegments}
                            stroke={color2String(
                              plotConfig.requestedRangeColor,
                            )}
                            strokeWidth={3}
                            id="requested"
                          />
                        )}
                      {plotConfig.beamstop && (
                        <SvgAxisAlignedEllipse
                          coords={[
                            beamstopCentre,
                            beamstopEndPointX,
                            beamstopEndPointY,
                          ]}
                          fill={color2String(plotConfig.beamstopColor)}
                          id="beamstop"
                        />
                      )}
                    </SvgElement>
                  )}
                </DataToHtml>
              </VisCanvas>
            </Box>
          </CardContent>
        </Card>
        <LegendBar />
      </Stack>
      <ResultsBar
        visibleQRange={visibleQRange}
        accessibleQRanges={accessibleQRanges}
        config={resultsConfig}
        updateConfig={updateResultsConfig}
      />
    </Stack>
  );
}
