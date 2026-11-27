import { MessageSquare, Share2 } from 'lucide-react';
import { useGuidance } from '../context/GuidanceContext.js';
import { getPm25Severity } from '../lib/locationUtils.js';

export function HeaderTelemetryBar() {
  const { state, actions } = useGuidance();
  const { committedLocation, guidance, activeView, isAssistantOpen } = state;
  const severity = getPm25Severity(committedLocation.pm25);

  const severityBadgeClass =
    severity.tone === 'clean'
      ? 'status-badge status-badge--clean'
      : severity.tone === 'amber'
        ? 'status-badge status-badge--amber'
        : 'status-badge status-badge--severe';

  const provenanceLabel =
    committedLocation.sourceProvenance === 'live'
      ? 'Live AQI'
      : committedLocation.sourceProvenance === 'curated'
        ? 'Curated'
        : 'Custom';

  const engineLabel =
    guidance.providerMeta.engine === 'live-llm'
      ? guidance.providerMeta.model
        ? `Live LLM (${guidance.providerMeta.model})`
        : 'Live LLM'
      : 'Local Reasoning';

  return (
    <header className="telemetry-header">
      <div className="telemetry-header-inner">
        <div className="brand-block">
          <h1 className="brand-title">Winter Smog Companion</h1>
          <p className="brand-subtitle">
            Civic air quality dispatch for families and neighborhoods
          </p>
        </div>

        <div className="telemetry-readout-strip" aria-label="Active air quality telemetry">
          <div className="telemetry-location">
            <span className="telemetry-city">{committedLocation.city}</span>
            <span className="telemetry-neighborhood">
              {committedLocation.neighborhood}
            </span>
          </div>

          <div className="telemetry-metrics">
            <span className="telemetry-pill">
              <span>AQI</span>
              <strong className="tabular-nums">{Math.round(committedLocation.aqi)}</strong>
            </span>
            <span className="telemetry-pill">
              <span>PM2.5</span>
              <strong className="tabular-nums">
                {committedLocation.pm25} µg/m³
              </strong>
            </span>
            <span className="telemetry-pill">
              <strong className="tabular-nums">{committedLocation.tempC}°C</strong>
              <span className="tabular-nums">
                {Math.round(committedLocation.humidityPct)}% RH
              </span>
            </span>
            <span className={severityBadgeClass}>{severity.label} smog</span>
            <span className="status-badge status-badge--neutral">{provenanceLabel}</span>
            <span className="status-badge status-badge--neutral">{engineLabel}</span>
          </div>
        </div>

        <div className="header-controls">
          <nav className="primary-nav" aria-label="Primary">
            <button
              type="button"
              className="nav-tab-btn"
              aria-current={activeView === 'assistant' ? 'page' : undefined}
              onClick={() => actions.setActiveView('assistant')}
            >
              Household Guide
            </button>
            <button
              type="button"
              className="nav-tab-btn"
              aria-current={activeView === 'community' ? 'page' : undefined}
              onClick={() => actions.setActiveView('community')}
            >
              Community Hub
            </button>
          </nav>

          <button
            type="button"
            className="btn btn-primary"
            aria-expanded={isAssistantOpen}
            aria-controls="assistant-drawer"
            onClick={() => actions.setAssistantOpen(!isAssistantOpen)}
          >
            <MessageSquare size={16} aria-hidden="true" />
            <span>Open Assistant</span>
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => actions.setShareModalOpen(true)}
          >
            <Share2 size={16} aria-hidden="true" />
            <span>Share Plan</span>
          </button>
        </div>
      </div>
    </header>
  );
}
