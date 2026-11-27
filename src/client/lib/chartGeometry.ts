import { deriveExposureWindows } from '../../shared/exposureEngine.js';
import type { HourlyDispersionPoint, RiskLevel } from '../../shared/types.js';

export interface ChartPointGeometry {
  hour: number;
  label: string;
  outdoorPm25: number;
  riskLevel: RiskLevel;
  x: number;
  y: number;
}

export interface WindowBandGeometry {
  x: number;
  width: number;
}

export interface ThresholdLineGeometry {
  value: number;
  label: string;
  y: number;
  tone: 'amber' | 'severe';
}

export interface InversionChartGeometry {
  viewBoxWidth: number;
  viewBoxHeight: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  yMax: number;
  yTicks: Array<{ value: number; y: number }>;
  xTicks: Array<{ hour: number; label: string; x: number }>;
  points: ChartPointGeometry[];
  linePath: string;
  areaPath: string;
  bestBands: WindowBandGeometry[];
  peakBands: WindowBandGeometry[];
  thresholds: ThresholdLineGeometry[];
}

export function round1(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}

function buildWindowBands(
  startHour: number,
  durationHours: number,
  plotLeft: number,
  plotWidth: number,
): WindowBandGeometry[] {
  const slotWidth = plotWidth / 23;
  const plotRight = plotLeft + plotWidth;
  const normalizedStart = ((startHour % 24) + 24) % 24;
  const endHour = normalizedStart + durationHours;

  if (endHour <= 23) {
    const x = round1(plotLeft + normalizedStart * slotWidth);
    const width = round1(Math.min(durationHours * slotWidth, Math.max(0, plotRight - x)));
    return width > 0 ? [{ x, width }] : [];
  }

  const firstHours = 23 - normalizedStart;
  const wrapHours = Math.max(0, endHour - 24);
  const bands: WindowBandGeometry[] = [];

  if (firstHours > 0) {
    const x = round1(plotLeft + normalizedStart * slotWidth);
    const width = round1(Math.min(firstHours * slotWidth, Math.max(0, plotRight - x)));
    if (width > 0) {
      bands.push({ x, width });
    }
  }

  if (wrapHours > 0) {
    const x = round1(plotLeft);
    const clampedWrap = Math.min(23, Math.max(0.5, wrapHours));
    const width = round1(Math.min(clampedWrap * slotWidth, Math.max(0, plotRight - x)));
    if (width > 0) {
      bands.push({ x, width });
    }
  }

  return bands;
}

export function buildInversionChartGeometry(
  hourlyCurve: HourlyDispersionPoint[],
): InversionChartGeometry {
  const viewBoxWidth = 640;
  const viewBoxHeight = 220;
  const plotLeft = 48;
  const plotRight = 622;
  const plotTop = 18;
  const plotBottom = 186;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;

  const safeCurve =
    hourlyCurve.length > 0
      ? hourlyCurve
      : Array.from({ length: 24 }, (_, hour) => ({
          hour,
          label: `${String(hour).padStart(2, '0')}:00`,
          outdoorPm25: 0,
          riskLevel: 'moderate' as RiskLevel,
        }));

  let maxVal = 50;
  for (const pt of safeCurve) {
    if (pt.outdoorPm25 > maxVal) {
      maxVal = pt.outdoorPm25;
    }
  }
  const yMax = Math.max(50, Math.ceil((maxVal * 1.15) / 25) * 25);

  const mapX = (hour: number): number =>
    round1(plotLeft + (hour / Math.max(1, safeCurve.length - 1)) * plotWidth);
  const mapY = (pm25: number): number =>
    round1(plotBottom - (Math.max(0, pm25) / yMax) * plotHeight);

  const points: ChartPointGeometry[] = safeCurve.map((pt, idx) => ({
    hour: pt.hour,
    label: pt.label,
    outdoorPm25: round1(pt.outdoorPm25),
    riskLevel: pt.riskLevel,
    x: mapX(idx),
    y: mapY(pt.outdoorPm25),
  }));

  const linePath = points
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
    .join(' ');

  const firstX = points[0]?.x ?? plotLeft;
  const lastX = points[points.length - 1]?.x ?? plotRight;
  const areaPath = `${linePath} L ${lastX} ${plotBottom} L ${firstX} ${plotBottom} Z`;

  const windows = deriveExposureWindows(safeCurve);
  const bestBands = buildWindowBands(windows.bestStartHour, 3, plotLeft, plotWidth);
  const peakBands = buildWindowBands(windows.peakStartHour, 3, plotLeft, plotWidth);

  const yTicks = [0, 0.5, 1].map((ratio) => {
    const value = Math.round(yMax * ratio);
    return {
      value,
      y: mapY(value),
    };
  });

  const xTickHours = [0, 4, 8, 12, 16, 20, 23];
  const xTicks = xTickHours
    .filter((h) => h < safeCurve.length)
    .map((h) => ({
      hour: h,
      label: safeCurve[h]?.label ?? `${String(h).padStart(2, '0')}:00`,
      x: mapX(h),
    }));

  const candidateThresholds: Array<{ value: number; label: string; tone: 'amber' | 'severe' }> = [
    { value: 35, label: '35 High', tone: 'amber' },
    { value: 90, label: '90 Severe', tone: 'severe' },
    { value: 200, label: '200 Hazardous', tone: 'severe' },
  ];

  const thresholds: ThresholdLineGeometry[] = candidateThresholds
    .filter((t) => t.value <= yMax * 0.94)
    .map((t) => ({
      value: t.value,
      label: t.label,
      y: mapY(t.value),
      tone: t.tone,
    }));

  return {
    viewBoxWidth,
    viewBoxHeight,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    yMax,
    yTicks,
    xTicks,
    points,
    linePath,
    areaPath,
    bestBands,
    peakBands,
    thresholds,
  };
}
