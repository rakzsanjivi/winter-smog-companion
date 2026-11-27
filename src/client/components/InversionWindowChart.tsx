import { useMemo, useState } from 'react';
import { useGuidance } from '../context/GuidanceContext.js';
import { buildInversionChartGeometry } from '../lib/chartGeometry.js';

function formatRiskLabel(level: string): string {
  switch (level) {
    case 'moderate':
      return 'Moderate';
    case 'high':
      return 'High';
    case 'severe':
      return 'Severe';
    case 'hazardous':
      return 'Hazardous';
    default:
      return level;
  }
}

export function InversionWindowChart() {
  const { state } = useGuidance();
  const { guidance, committedLocation } = state;
  const { hourlyCurve, situationBrief } = guidance;

  const geometry = useMemo(
    () => buildInversionChartGeometry(hourlyCurve),
    [hourlyCurve],
  );

  const [inspectedHour, setInspectedHour] = useState<number | null>(null);

  const activePoint =
    inspectedHour !== null
      ? geometry.points.find((p) => p.hour === inspectedHour) ?? geometry.points[0]
      : geometry.points.reduce(
          (best, pt) => (pt.outdoorPm25 > best.outdoorPm25 ? pt : best),
          geometry.points[0],
        );

  const pointFillColor = (risk: string): string => {
    if (risk === 'moderate') return 'var(--status-clean)';
    if (risk === 'high') return 'var(--status-amber)';
    return 'var(--status-severe)';
  };

  return (
    <section className="dispatch-panel" aria-labelledby="chart-heading">
      <div className="brief-header">
        <div className="min-w-0">
          <h2 id="chart-heading" className="section-heading">
            24-hour boundary-layer inversion curve
          </h2>
          <p className="section-subheading">
            Hourly outdoor PM2.5 dispersion profile for {committedLocation.city}.
          </p>
        </div>
      </div>

      <div className="chart-callout-strip">
        <div className="chart-callout-box chart-callout-box--best">
          <span className="chart-callout-label">Best outdoor window</span>
          <span className="chart-callout-value tabular-nums">
            {situationBrief.bestOutdoorWindow}
          </span>
        </div>
        <div className="chart-callout-box chart-callout-box--peak">
          <span className="chart-callout-label">Peak inversion risk</span>
          <span className="chart-callout-value tabular-nums">
            {situationBrief.peakRiskWindow}
          </span>
        </div>
        <div className="chart-callout-box" aria-live="polite">
          <span className="chart-callout-label">
            {inspectedHour !== null ? 'Inspected hour' : 'Daily peak hour'}
          </span>
          <span className="chart-callout-value tabular-nums">
            {activePoint
              ? `${activePoint.label}: ${activePoint.outdoorPm25} µg/m³ (${formatRiskLabel(activePoint.riskLevel)})`
              : 'No hourly data'}
          </span>
        </div>
      </div>

      <figure className="chart-figure">
        <svg
          className="chart-svg"
          role="img"
          aria-labelledby="chart-svg-title chart-svg-desc"
          viewBox={`0 0 ${geometry.viewBoxWidth} ${geometry.viewBoxHeight}`}
        >
          <title id="chart-svg-title">
            {`24-hour outdoor PM2.5 curve for ${committedLocation.city}`}
          </title>
          <desc id="chart-svg-desc">
            {`Best outdoor window is ${situationBrief.bestOutdoorWindow}. Peak risk window is ${situationBrief.peakRiskWindow}.`}
          </desc>

          {/* Shaded Best Outdoor Window bands */}
          {geometry.bestBands.map((band, idx) => (
            <rect
              key={`best-${idx}`}
              x={band.x}
              y={geometry.plotTop}
              width={band.width}
              height={geometry.plotBottom - geometry.plotTop}
              fill="var(--status-clean-bg)"
              opacity={0.9}
            />
          ))}

          {/* Shaded Peak Risk Window bands */}
          {geometry.peakBands.map((band, idx) => (
            <rect
              key={`peak-${idx}`}
              x={band.x}
              y={geometry.plotTop}
              width={band.width}
              height={geometry.plotBottom - geometry.plotTop}
              fill="var(--status-severe-bg)"
              opacity={0.75}
            />
          ))}

          {/* Horizontal Y-gridlines */}
          {geometry.yTicks.map((tick) => (
            <g key={`ytick-${tick.value}`}>
              <line
                x1={geometry.plotLeft}
                y1={tick.y}
                x2={geometry.plotRight}
                y2={tick.y}
                stroke="var(--border-hairline)"
                strokeWidth={1}
              />
              <text
                x={geometry.plotLeft - 8}
                y={tick.y + 4}
                textAnchor="end"
                fontSize={11}
                fill="var(--text-secondary)"
                fontFamily="var(--font-mono)"
              >
                {tick.value}
              </text>
            </g>
          ))}

          {/* Risk Threshold Lines */}
          {geometry.thresholds.map((t) => (
            <g key={`threshold-${t.value}`}>
              <line
                x1={geometry.plotLeft}
                y1={t.y}
                x2={geometry.plotRight}
                y2={t.y}
                stroke={
                  t.tone === 'amber' ? 'var(--status-amber)' : 'var(--status-severe)'
                }
                strokeWidth={1}
                strokeDasharray="4 4"
                opacity={0.8}
              />
              <text
                x={geometry.plotRight - 4}
                y={t.y - 4}
                textAnchor="end"
                fontSize={10}
                fontWeight={600}
                fill={
                  t.tone === 'amber'
                    ? 'var(--status-amber-text)'
                    : 'var(--status-severe)'
                }
              >
                {t.label}
              </text>
            </g>
          ))}

          {/* Curve area and line */}
          <path d={geometry.areaPath} fill="var(--accent-teal)" opacity={0.1} />
          <path
            d={geometry.linePath}
            fill="none"
            stroke="var(--accent-teal)"
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* X-axis ticks */}
          {geometry.xTicks.map((tick) => (
            <text
              key={`xtick-${tick.hour}`}
              x={tick.x}
              y={geometry.plotBottom + 18}
              textAnchor="middle"
              fontSize={11}
              fill="var(--text-secondary)"
              fontFamily="var(--font-mono)"
            >
              {tick.label}
            </text>
          ))}

          {/* Keyboard-focusable hourly data points */}
          {geometry.points.map((pt) => {
            const isActive = activePoint?.hour === pt.hour;
            return (
              <circle
                key={`pt-${pt.hour}`}
                className="chart-hour-focus"
                cx={pt.x}
                cy={pt.y}
                r={isActive ? 5 : 3.2}
                fill={pointFillColor(pt.riskLevel)}
                stroke="#FFFFFF"
                strokeWidth={isActive ? 2 : 1.2}
                tabIndex={0}
                role="button"
                aria-label={`${pt.label}: ${pt.outdoorPm25} µg/m³, ${formatRiskLabel(pt.riskLevel)} risk`}
                onFocus={() => setInspectedHour(pt.hour)}
                onMouseEnter={() => setInspectedHour(pt.hour)}
                onClick={() => setInspectedHour(pt.hour)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setInspectedHour(pt.hour);
                  }
                }}
              />
            );
          })}
        </svg>

        <figcaption className="chart-figcaption">
          <span>
            Shaded sage band indicates lowest outdoor PM2.5; shaded crimson band indicates
            peak inversion accumulation.
          </span>
          <span>Tab or hover hourly points to inspect values.</span>
        </figcaption>
      </figure>
    </section>
  );
}
