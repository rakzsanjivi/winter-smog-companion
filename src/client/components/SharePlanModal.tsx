import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, Link2, Printer, X } from 'lucide-react';
import { encodePlanPayload } from '../../shared/communityEngine.js';
import type {
  ApiErrorResponse,
  CommunityHub,
  HouseholdProfile,
  SavedPlan,
} from '../../shared/types.js';
import { useGuidance } from '../context/GuidanceContext.js';
import { sanitizeLocationForRequest } from '../lib/locationUtils.js';

function cleanHousehold(household: HouseholdProfile): HouseholdProfile {
  const notes = household.customNotes?.trim();
  if (!notes) {
    const { customNotes: _omitted, ...rest } = household;
    return rest;
  }
  return { ...household, customNotes: notes };
}

function buildMarkdownBrief(params: {
  title: string;
  city: string;
  neighborhood: string;
  pm25: number;
  aqi: number;
  baselineInhaled: number;
  afterInhaled: number;
  reductionPct: number;
  indoorBaseline: number;
  indoorAfter: number;
  avoidedPm25GramsDay: number;
  avoidedCo2eKgDay: number;
  bestWindow: string;
  peakWindow: string;
  selectedActions: Array<{
    title: string;
    category: string;
    timingOrTrigger: string;
    causalExplanation: string;
  }>;
}): string {
  const lines: string[] = [
    `# ${params.title}`,
    '',
    `**Location:** ${params.neighborhood}, ${params.city} (PM2.5: ${Math.round(params.pm25)} µg/m³, AQI: ${Math.round(params.aqi)})`,
    `**Best Outdoor Window:** ${params.bestWindow}`,
    `**Peak Risk Window:** ${params.peakWindow}`,
    '',
    '## Household Exposure Impact',
    `- **Inhaled PM2.5:** ${params.baselineInhaled} µg/day → **${params.afterInhaled} µg/day** (${params.reductionPct}% reduction)`,
    `- **Estimated Indoor PM2.5:** ${params.indoorBaseline} µg/m³ → **${params.indoorAfter} µg/m³**`,
    `- **Daily Avoided Emissions:** ${params.avoidedPm25GramsDay} g PM2.5/day · ${params.avoidedCo2eKgDay} kg CO₂e/day`,
    '',
    `## Active Actions (${params.selectedActions.length})`,
  ];

  if (params.selectedActions.length === 0) {
    lines.push('- No actions currently selected.');
  } else {
    for (const action of params.selectedActions) {
      lines.push(
        `- **${action.title}** (${action.category.replaceAll('_', ' ')}) — _${action.timingOrTrigger}_`,
      );
      lines.push(`  - Direct impact: ${action.causalExplanation}`);
    }
  }

  return lines.join('\n');
}

export function SharePlanModal() {
  const { state, actions } = useGuidance();
  const {
    isShareModalOpen,
    committedLocation,
    committedHousehold,
    guidance,
    selectedActionIds,
    effectiveAfterSelection,
  } = state;

  const [planTitle, setPlanTitle] = useState<string>(
    () => `${committedLocation.city} Winter Smog Plan`,
  );
  const [selectedHubId, setSelectedHubId] = useState<string>('');
  const [hubs, setHubs] = useState<CommunityHub[]>([]);

  const [savedShortPath, setSavedShortPath] = useState<string | null>(null);
  const [isSavingShortLink, setIsSavingShortLink] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<
    'url' | 'short' | 'markdown' | null
  >(null);

  useEffect(() => {
    if (!isShareModalOpen) return;
    setPlanTitle(`${committedLocation.city} Winter Smog Plan`);
    setSavedShortPath(null);
    setSaveError(null);
    setCopiedTarget(null);

    const controller = new AbortController();
    fetch('/api/community/hubs', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { hubs?: CommunityHub[] } | null) => {
        if (data?.hubs) setHubs(data.hubs);
      })
      .catch(() => {
        // Non-critical hub list for optional linking
      });

    return () => controller.abort();
  }, [committedLocation.city, isShareModalOpen]);

  useEffect(() => {
    if (!isShareModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        actions.setShareModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actions, isShareModalOpen]);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const sanitizedLocation = useMemo(
    () => sanitizeLocationForRequest(committedLocation),
    [committedLocation],
  );
  const cleanedHousehold = useMemo(
    () => cleanHousehold(committedHousehold),
    [committedHousehold],
  );

  const normalizedTitle =
    planTitle.trim() || `${committedLocation.city} Winter Smog Plan`;

  const encodedUrl = useMemo(() => {
    try {
      const token = encodePlanPayload({
        v: 1,
        title: normalizedTitle,
        location: sanitizedLocation,
        household: cleanedHousehold,
        selectedActionIds,
        ...(selectedHubId ? { hubId: selectedHubId } : {}),
      });
      return `${origin}/?plan=${token}`;
    } catch {
      return `${origin}/`;
    }
  }, [
    cleanedHousehold,
    normalizedTitle,
    origin,
    sanitizedLocation,
    selectedActionIds,
    selectedHubId,
  ]);

  const markdownBrief = useMemo(() => {
    const selectedItems = guidance.recommendations
      .filter((r) => selectedActionIds.includes(r.id))
      .map((r) => ({
        title: r.title,
        category: r.category,
        timingOrTrigger: r.timingOrTrigger,
        causalExplanation: r.directImpact.causalExplanation,
      }));

    return buildMarkdownBrief({
      title: normalizedTitle,
      city: committedLocation.city,
      neighborhood: committedLocation.neighborhood,
      pm25: committedLocation.pm25,
      aqi: committedLocation.aqi,
      baselineInhaled: guidance.baseline.inhaledPm25UgDay,
      afterInhaled: effectiveAfterSelection.inhaledPm25UgDay,
      reductionPct: effectiveAfterSelection.inhaledReductionPct,
      indoorBaseline: guidance.baseline.indoorPm25UgM3,
      indoorAfter: effectiveAfterSelection.indoorPm25UgM3,
      avoidedPm25GramsDay: effectiveAfterSelection.avoidedPm25GramsDay,
      avoidedCo2eKgDay: effectiveAfterSelection.avoidedCo2eKgDay,
      bestWindow: guidance.situationBrief.bestOutdoorWindow,
      peakWindow: guidance.situationBrief.peakRiskWindow,
      selectedActions: selectedItems,
    });
  }, [
    committedLocation.aqi,
    committedLocation.city,
    committedLocation.neighborhood,
    committedLocation.pm25,
    effectiveAfterSelection,
    guidance,
    normalizedTitle,
    selectedActionIds,
  ]);

  if (!isShareModalOpen) {
    return null;
  }

  const copyText = async (
    text: string,
    target: 'url' | 'short' | 'markdown',
  ) => {
    try {
      let copied = false;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      } else if (typeof document !== 'undefined') {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        textarea.remove();
      }
      if (!copied) {
        setCopiedTarget(null);
        return;
      }
      setCopiedTarget(target);
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev));
      }, 2200);
    } catch {
      setCopiedTarget(null);
    }
  };

  const handleSaveShortLink = async () => {
    setIsSavingShortLink(true);
    setSaveError(null);
    try {
      const res = await fetch('/api/plans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: normalizedTitle,
          location: sanitizedLocation,
          household: cleanedHousehold,
          selectedActionIds,
          ...(selectedHubId ? { hubId: selectedHubId } : {}),
        }),
      });

      if (!res.ok) {
        let errData: ApiErrorResponse | null = null;
        try {
          errData = (await res.json()) as ApiErrorResponse;
        } catch {
          errData = null;
        }
        setSaveError(
          errData?.error ?? `Unable to save short link (status ${res.status}).`,
        );
        return;
      }

      const data = (await res.json()) as {
        id: string;
        sharePath: string;
        plan: SavedPlan;
      };
      setSavedShortPath(data.sharePath ?? `/plan/${data.id}`);
    } catch {
      setSaveError('Unable to reach server to generate a short link.');
    } finally {
      setIsSavingShortLink(false);
    }
  };

  const handleDownloadJson = () => {
    const exportPayload = {
      title: normalizedTitle,
      exportedAt: new Date().toISOString(),
      location: sanitizedLocation,
      household: cleanedHousehold,
      selectedActionIds,
      ...(selectedHubId ? { hubId: selectedHubId } : {}),
      baseline: guidance.baseline,
      afterSelection: effectiveAfterSelection,
      recommendations: guidance.recommendations.filter((r) =>
        selectedActionIds.includes(r.id),
      ),
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${normalizedTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const shortFullUrl = savedShortPath ? `${origin}${savedShortPath}` : null;

  return (
    <div
      className="modal-backdrop no-print"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          actions.setShareModalOpen(false);
        }
      }}
    >
      <div
        className="modal-panel share-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-modal-title"
      >
        <div className="modal-header-row">
          <div>
            <h2 id="share-modal-title" className="section-heading">
              Share Household Smog Plan
            </h2>
            <p className="section-subheading prose-measure">
              Share a self-contained link, generate a short server URL, or
              export a Markdown/JSON brief for {committedLocation.city}.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-subtle"
            aria-label="Close share dialog"
            onClick={() => actions.setShareModalOpen(false)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="share-modal-body">
          <div className="field-row-2">
            <div className="field-group">
              <label className="field-label" htmlFor="share-plan-title">
                Plan Title
              </label>
              <input
                id="share-plan-title"
                type="text"
                value={planTitle}
                onChange={(e) => {
                  setPlanTitle(e.target.value);
                  setSavedShortPath(null);
                  setSaveError(null);
                }}
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="share-plan-hub">
                Link to Community Hub (optional)
              </label>
              <select
                id="share-plan-hub"
                value={selectedHubId}
                onChange={(e) => {
                  setSelectedHubId(e.target.value);
                  setSavedShortPath(null);
                  setSaveError(null);
                }}
              >
                <option value="">None (household only)</option>
                {hubs.map((hub) => (
                  <option key={hub.id} value={hub.id}>
                    {hub.name} ({hub.city})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Instant URL share link */}
          <div className="share-section">
            <label className="field-label" htmlFor="share-url-input">
              Instant Share URL (no server storage required)
            </label>
            <div className="share-link-row">
              <input
                id="share-url-input"
                type="text"
                readOnly
                value={encodedUrl}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                className="btn"
                onClick={() => void copyText(encodedUrl, 'url')}
              >
                {copiedTarget === 'url' ? (
                  <>
                    <Check size={15} aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={15} aria-hidden="true" />
                    <span>Copy URL</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Server short link */}
          <div className="share-section">
            <div className="share-section-header">
              <span className="field-label">Saved Short Link (/plan/:id)</span>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleSaveShortLink()}
                disabled={isSavingShortLink}
              >
                <Link2 size={15} aria-hidden="true" />
                <span>
                  {isSavingShortLink ? 'Saving…' : 'Generate Short Link'}
                </span>
              </button>
            </div>

            {saveError ? (
              <div className="inline-alert inline-alert--error" role="alert">
                <span>{saveError}</span>
              </div>
            ) : null}

            {savedShortPath && shortFullUrl ? (
              <div className="share-link-row">
                <input
                  aria-label="Generated short plan URL"
                  type="text"
                  readOnly
                  value={shortFullUrl}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => void copyText(shortFullUrl, 'short')}
                >
                  {copiedTarget === 'short' ? (
                    <>
                      <Check size={15} aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={15} aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <a className="btn btn-subtle" href={savedShortPath}>
                  Open
                </a>
              </div>
            ) : null}
          </div>

          {/* Markdown Brief */}
          <div className="share-section">
            <div className="share-section-header">
              <label className="field-label" htmlFor="share-markdown-preview">
                Markdown Plan Brief
              </label>
              <button
                type="button"
                className="btn btn-subtle"
                onClick={() => void copyText(markdownBrief, 'markdown')}
              >
                {copiedTarget === 'markdown' ? (
                  <>
                    <Check size={15} aria-hidden="true" />
                    <span>Copied Markdown</span>
                  </>
                ) : (
                  <>
                    <Copy size={15} aria-hidden="true" />
                    <span>Copy Markdown</span>
                  </>
                )}
              </button>
            </div>
            <textarea
              id="share-markdown-preview"
              className="markdown-preview"
              readOnly
              rows={7}
              value={markdownBrief}
            />
          </div>
        </div>

        <div className="modal-footer-row">
          <button
            type="button"
            className="btn"
            onClick={handleDownloadJson}
          >
            <Download size={15} aria-hidden="true" />
            <span>Export JSON</span>
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => window.print()}
          >
            <Printer size={15} aria-hidden="true" />
            <span>Print Brief</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => actions.setShareModalOpen(false)}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
