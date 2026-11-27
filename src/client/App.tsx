import { AssistantDrawer } from './components/AssistantDrawer.js';
import { CommunityHubWorkspace } from './components/CommunityHubWorkspace.js';
import { ContextIntakePanel } from './components/ContextIntakePanel.js';
import { HeaderTelemetryBar } from './components/HeaderTelemetryBar.js';
import { ImpactComparisonBanner } from './components/ImpactComparisonBanner.js';
import { InversionWindowChart } from './components/InversionWindowChart.js';
import { RecommendationsWorkspace } from './components/RecommendationsWorkspace.js';
import { SharePlanModal } from './components/SharePlanModal.js';
import { useGuidance } from './context/GuidanceContext.js';

function FamilyAssistantWorkspace() {
  return (
    <div className="dispatch-grid">
      <ContextIntakePanel />
      <div className="dispatch-stream">
        <ImpactComparisonBanner />
        <InversionWindowChart />
        <RecommendationsWorkspace.Root />
      </div>
    </div>
  );
}

export function App() {
  const { state, actions, meta } = useGuidance();
  const { activeView, planBanner } = state;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <HeaderTelemetryBar />

      <main id="main-content" className="workspace-main" tabIndex={-1}>
        {meta.isHydratingPlan ? (
          <div className="plan-banner plan-banner--info" role="status" aria-live="polite">
            <span>Loading shared plan…</span>
          </div>
        ) : null}

        {planBanner ? (
          <div
            className={
              planBanner.kind === 'error'
                ? 'plan-banner plan-banner--error'
                : 'plan-banner plan-banner--info'
            }
            role={planBanner.kind === 'error' ? 'alert' : 'status'}
            aria-live="polite"
          >
            <span className="prose-measure">{planBanner.message}</span>
            <div className="plan-banner-actions">
              <button
                type="button"
                className="btn btn-subtle"
                onClick={() => void actions.resetToDefaultPlan()}
              >
                Reset to default plan
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => actions.dismissPlanBanner()}
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        {activeView === 'assistant' ? (
          <FamilyAssistantWorkspace />
        ) : (
          <CommunityHubWorkspace />
        )}
      </main>

      <AssistantDrawer />
      <SharePlanModal />
    </div>
  );
}
