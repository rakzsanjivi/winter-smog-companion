import { useGuidance } from '../context/GuidanceContext.js';
import { getPm25Severity } from '../lib/locationUtils.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function ImpactComparisonBanner() {
  const { state, meta } = useGuidance();
  const { guidance, effectiveAfterSelection, committedLocation, selectedActionIds } =
    state;
  const { situationBrief, baseline } = guidance;
  const severity = getPm25Severity(committedLocation.pm25);

  const panelToneClass =
    severity.tone === 'clean'
      ? 'dispatch-panel situation-brief-panel situation-brief-panel--clean'
      : severity.tone === 'amber'
        ? 'dispatch-panel situation-brief-panel situation-brief-panel--amber'
        : 'dispatch-panel situation-brief-panel situation-brief-panel--severe';

  const statusBadgeClass =
    severity.tone === 'clean'
      ? 'status-badge status-badge--clean'
      : severity.tone === 'amber'
        ? 'status-badge status-badge--amber'
        : 'status-badge status-badge--severe';

  const indoorDelta = round1(
    baseline.indoorPm25UgM3 - effectiveAfterSelection.indoorPm25UgM3,
  );
  const afterEmittedPm25 = Math.max(
    0,
    round2(
      baseline.householdPm25GramsDay - effectiveAfterSelection.avoidedPm25GramsDay,
    ),
  );
  const afterCo2e = Math.max(
    0,
    round2(baseline.householdCo2eKgDay - effectiveAfterSelection.avoidedCo2eKgDay),
  );

  return (
    <section className={panelToneClass} aria-labelledby="brief-heading">
      <div className="brief-header">
        <div className="min-w-0">
          <h2 id="brief-heading" className="brief-headline">
            {situationBrief.headline}
          </h2>
        </div>
        <span className={statusBadgeClass}>{severity.label} risk</span>
      </div>

      <p className="brief-diagnosis prose-measure">{situationBrief.diagnosis}</p>

      <ul className="drivers-list" aria-label="Primary smog and exposure drivers">
        {situationBrief.primaryDrivers.map((driver, idx) => (
          <li key={`${idx}-${driver}`} className="driver-tag">
            {driver}
          </li>
        ))}
      </ul>

      <div className="impact-ledger-wrap">
        <div className="impact-ledger-header">
          <h3 className="impact-ledger-title">
            Before and after impact ledger ({selectedActionIds.length} active actions)
          </h3>
          <span className="field-hint" aria-live="polite">
            {meta.isReconcilingToggle
              ? 'Syncing plan…'
              : `Inhaled PM2.5 drops by ${effectiveAfterSelection.inhaledReductionPct}%`}
          </span>
        </div>

        <div aria-live="polite">
          <table className="impact-ledger-table">
            <thead>
              <tr>
                <th scope="col">Exposure or emission metric</th>
                <th scope="col" className="col-num">
                  Baseline
                </th>
                <th scope="col" className="col-num">
                  With selected plan
                </th>
                <th scope="col" className="col-num">
                  Net change
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row" className="impact-metric-name">
                  Inhaled PM2.5
                </th>
                <td className="col-num tabular-nums" data-label="Baseline">
                  {baseline.inhaledPm25UgDay} µg/day
                </td>
                <td className="col-num tabular-nums" data-label="With selected plan">
                  {effectiveAfterSelection.inhaledPm25UgDay} µg/day
                </td>
                <td
                  className="col-num tabular-nums impact-delta-positive"
                  data-label="Net change"
                >
                  {effectiveAfterSelection.inhaledReductionPct > 0
                    ? `-${effectiveAfterSelection.inhaledReductionPct}%`
                    : '0%'}
                </td>
              </tr>
              <tr>
                <th scope="row" className="impact-metric-name">
                  Indoor PM2.5
                </th>
                <td className="col-num tabular-nums" data-label="Baseline">
                  {baseline.indoorPm25UgM3} µg/m³
                </td>
                <td className="col-num tabular-nums" data-label="With selected plan">
                  {effectiveAfterSelection.indoorPm25UgM3} µg/m³
                </td>
                <td
                  className="col-num tabular-nums impact-delta-positive"
                  data-label="Net change"
                >
                  {indoorDelta > 0 ? `-${indoorDelta} µg/m³` : '0 µg/m³'}
                </td>
              </tr>
              <tr>
                <th scope="row" className="impact-metric-name">
                  Daily PM2.5 Emitted
                </th>
                <td className="col-num tabular-nums" data-label="Baseline">
                  {baseline.householdPm25GramsDay} g/day
                </td>
                <td className="col-num tabular-nums" data-label="With selected plan">
                  {afterEmittedPm25} g/day
                </td>
                <td
                  className="col-num tabular-nums impact-delta-positive"
                  data-label="Net change"
                >
                  {effectiveAfterSelection.avoidedPm25GramsDay > 0
                    ? `-${effectiveAfterSelection.avoidedPm25GramsDay} g/day`
                    : '0 g/day'}
                </td>
              </tr>
              <tr>
                <th scope="row" className="impact-metric-name">
                  Daily CO2e
                </th>
                <td className="col-num tabular-nums" data-label="Baseline">
                  {baseline.householdCo2eKgDay} kg/day
                </td>
                <td className="col-num tabular-nums" data-label="With selected plan">
                  {afterCo2e} kg/day
                </td>
                <td
                  className="col-num tabular-nums impact-delta-positive"
                  data-label="Net change"
                >
                  {effectiveAfterSelection.avoidedCo2eKgDay > 0
                    ? `-${effectiveAfterSelection.avoidedCo2eKgDay} kg/day`
                    : '0 kg/day'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
