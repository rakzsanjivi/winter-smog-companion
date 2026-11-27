import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowLeft, Check, Plus, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import {
  computeCommunityImpact,
  getPlaybooksForLocation,
} from '../../shared/communityEngine.js';
import type {
  ApiErrorResponse,
  CommunityHub,
  LocationContext,
} from '../../shared/types.js';
import { useGuidance } from '../context/GuidanceContext.js';
import { sanitizeLocationForRequest } from '../lib/locationUtils.js';

export function CommunityHubWorkspace() {
  const { state, actions } = useGuidance();
  const { committedLocation } = state;

  const [hubs, setHubs] = useState<CommunityHub[]>([]);
  const [isLoadingHubs, setIsLoadingHubs] = useState<boolean>(true);
  const [hubsError, setHubsError] = useState<string | null>(null);
  const [selectedHubId, setSelectedHubId] = useState<string | null>(null);

  const [modelLocation, setModelLocation] = useState<LocationContext>(
    () => committedLocation,
  );
  const [householdsN, setHouseholdsN] = useState<number>(80);

  const rankedPlaybooks = useMemo(
    () => getPlaybooksForLocation(modelLocation),
    [modelLocation],
  );

  const [selectedPlaybookIds, setSelectedPlaybookIds] = useState<string[]>(() =>
    getPlaybooksForLocation(committedLocation)
      .slice(0, 3)
      .map((pb) => pb.id),
  );

  // Create Hub form state
  const [hubName, setHubName] = useState<string>('');
  const [hubCity, setHubCity] = useState<string>(committedLocation.city);
  const [hubNeighborhood, setHubNeighborhood] = useState<string>(
    committedLocation.neighborhood,
  );
  const [hubHouseholds, setHubHouseholds] = useState<string>('40');
  const [hubTagsText, setHubTagsText] = useState<string>(
    'clean-air, school-corridor, neighborhood-watch',
  );
  const [isCreatingHub, setIsCreatingHub] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createFieldErrors, setCreateFieldErrors] = useState<
    Record<string, string>
  >({});
  const [createNotice, setCreateNotice] = useState<string | null>(null);

  const loadHubs = useCallback(async (signal?: AbortSignal) => {
    setIsLoadingHubs(true);
    setHubsError(null);
    try {
      const res = await fetch('/api/community/hubs', { signal });
      if (!res.ok) {
        throw new Error(`Unable to load community hubs (status ${res.status}).`);
      }
      const data = (await res.json()) as { hubs: CommunityHub[] };
      setHubs(Array.isArray(data.hubs) ? data.hubs : []);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setHubsError(
        err instanceof Error
          ? err.message
          : 'Unable to load community hubs right now.',
      );
    } finally {
      setIsLoadingHubs(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadHubs(controller.signal);
    return () => controller.abort();
  }, [loadHubs]);

  const collectiveImpact = useMemo(
    () =>
      computeCommunityImpact(modelLocation, householdsN, selectedPlaybookIds),
    [householdsN, modelLocation, selectedPlaybookIds],
  );

  const handleSelectHub = (hub: CommunityHub) => {
    setSelectedHubId(hub.id);
    setModelLocation(hub.location);
    setHouseholdsN(hub.householdsParticipating);
    const nextPlaybooks =
      hub.selectedPlaybookIds.length > 0
        ? hub.selectedPlaybookIds
        : getPlaybooksForLocation(hub.location)
            .slice(0, 3)
            .map((p) => p.id);
    setSelectedPlaybookIds(nextPlaybooks);
  };

  const handleSyncToMyLocation = () => {
    setSelectedHubId(null);
    setModelLocation(committedLocation);
    setSelectedPlaybookIds(
      getPlaybooksForLocation(committedLocation)
        .slice(0, 3)
        .map((p) => p.id),
    );
    setHubCity(committedLocation.city);
    setHubNeighborhood(committedLocation.neighborhood);
  };

  const togglePlaybook = (playbookId: string) => {
    setSelectedPlaybookIds((prev) =>
      prev.includes(playbookId)
        ? prev.filter((id) => id !== playbookId)
        : [...prev, playbookId],
    );
  };

  const handleCreateHub = async (event: FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    setCreateFieldErrors({});
    setCreateNotice(null);

    const trimmedName = hubName.trim();
    const trimmedCity = hubCity.trim();
    const trimmedNeighborhood = hubNeighborhood.trim();
    const parsedHouseholds = Number(hubHouseholds);
    const focusTags = hubTagsText
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .slice(0, 12);

    const localErrors: Record<string, string> = {};
    if (!trimmedName) localErrors.name = 'Community hub name is required.';
    if (!trimmedCity) localErrors.city = 'City is required.';
    if (!trimmedNeighborhood) {
      localErrors.neighborhood = 'Neighborhood or district is required.';
    }
    if (
      !Number.isInteger(parsedHouseholds) ||
      parsedHouseholds < 1 ||
      parsedHouseholds > 100000
    ) {
      localErrors.householdsParticipating =
        'Enter a whole number of households between 1 and 100,000.';
    }

    if (Object.keys(localErrors).length > 0) {
      setCreateFieldErrors(localErrors);
      setCreateError('Please review the highlighted fields.');
      return;
    }

    const playbooksForHub =
      selectedPlaybookIds.length > 0
        ? selectedPlaybookIds
        : rankedPlaybooks.slice(0, 2).map((p) => p.id);

    const sourceLoc =
      trimmedCity.toLowerCase() === committedLocation.city.toLowerCase()
        ? committedLocation
        : modelLocation;

    const baseLoc = sanitizeLocationForRequest({
      ...sourceLoc,
      city: trimmedCity,
      neighborhood: trimmedNeighborhood,
      sourceProvenance:
        trimmedCity.toLowerCase() === committedLocation.city.toLowerCase()
          ? committedLocation.sourceProvenance
          : 'custom',
    });

    setIsCreatingHub(true);
    try {
      const res = await fetch('/api/community/hubs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          city: trimmedCity,
          neighborhood: trimmedNeighborhood,
          householdsParticipating: parsedHouseholds,
          focusTags: focusTags.length > 0 ? focusTags : ['clean-air'],
          location: baseLoc,
          selectedPlaybookIds: playbooksForHub,
        }),
      });

      if (!res.ok) {
        let errData: ApiErrorResponse | null = null;
        try {
          errData = (await res.json()) as ApiErrorResponse;
        } catch {
          errData = null;
        }
        if (errData?.fieldErrors) {
          setCreateFieldErrors(errData.fieldErrors);
        }
        setCreateError(
          errData?.error ?? `Unable to create hub (status ${res.status}).`,
        );
        return;
      }

      const data = (await res.json()) as { hub: CommunityHub };
      setHubs((prev) => [data.hub, ...prev]);
      handleSelectHub(data.hub);
      setHubName('');
      setCreateNotice(
        `Created community hub in ${data.hub.neighborhood}, ${data.hub.city}.`,
      );
    } catch {
      setCreateError('Unable to reach server to create community hub.');
    } finally {
      setIsCreatingHub(false);
    }
  };

  return (
    <div className="community-workspace">
      <section className="dispatch-panel" aria-labelledby="community-hub-heading">
        <div className="community-header-row">
          <div className="min-w-0">
            <h2 id="community-hub-heading" className="section-heading">
              Community Smog Action Hub
            </h2>
            <p className="section-subheading prose-measure">
              Coordinate neighborhood-scale playbooks and model collective PM2.5
              and CO₂e reductions across {modelLocation.neighborhood},{' '}
              {modelLocation.city}.
            </p>
          </div>
          <div className="community-header-actions">
            <button
              type="button"
              className="btn"
              onClick={handleSyncToMyLocation}
            >
              Use Active Household Location ({committedLocation.city})
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => actions.setActiveView('assistant')}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>Back to Family Assistant</span>
            </button>
          </div>
        </div>
      </section>

      <div className="community-grid">
        {/* Left column: Active Hubs Directory + Create Hub Form */}
        <div className="community-column min-w-0">
          <section
            className="dispatch-panel"
            aria-labelledby="hubs-directory-heading"
          >
            <div className="section-title-row">
              <div>
                <h3 id="hubs-directory-heading" className="section-heading">
                  Active Community Circles
                </h3>
                <p className="section-subheading">
                  Select a circle to inspect its collective impact or model your
                  own block.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-subtle"
                onClick={() => void loadHubs()}
                disabled={isLoadingHubs}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </div>

            {hubsError ? (
              <div className="inline-alert inline-alert--error" role="alert">
                <span>{hubsError}</span>
              </div>
            ) : null}

            {isLoadingHubs && hubs.length === 0 ? (
              <p className="section-subheading">Loading neighborhood hubs…</p>
            ) : (
              <div className="hub-list" role="list">
                {hubs.map((hub) => {
                  const isActive = hub.id === selectedHubId;
                  const summary =
                    hub.impactSummary ??
                    computeCommunityImpact(
                      hub.location,
                      hub.householdsParticipating,
                      hub.selectedPlaybookIds,
                    );
                  return (
                    <article
                      key={hub.id}
                      role="listitem"
                      className={
                        isActive ? 'hub-card hub-card--active' : 'hub-card'
                      }
                    >
                      <div className="hub-card-top">
                        <div className="min-w-0">
                          <h4 className="hub-card-title">{hub.name}</h4>
                          <p className="hub-card-meta">
                            {hub.neighborhood}, {hub.city} ·{' '}
                            <span className="tabular-nums">
                              {hub.householdsParticipating}
                            </span>{' '}
                            households
                          </p>
                        </div>
                        <button
                          type="button"
                          className={isActive ? 'btn btn-primary' : 'btn'}
                          aria-pressed={isActive}
                          onClick={() => handleSelectHub(hub)}
                        >
                          {isActive ? 'Modeling' : 'Load Hub'}
                        </button>
                      </div>

                      <div className="hub-tags-row">
                        {hub.focusTags.map((tag) => (
                          <span key={tag} className="tag-chip">
                            {tag}
                          </span>
                        ))}
                      </div>

                      <div className="hub-mini-metrics tabular-nums">
                        <span>
                          <strong>{summary.monthlyPm25AvoidedKg} kg/mo</strong>{' '}
                          PM2.5 avoided
                        </span>
                        <span>
                          <strong>
                            ~{summary.estimatedCorridorPm25DropPct}%
                          </strong>{' '}
                          corridor drop
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section
            className="dispatch-panel"
            aria-labelledby="create-hub-heading"
          >
            <h3 id="create-hub-heading" className="section-heading">
              Launch a Community Smog Circle
            </h3>
            <p className="section-subheading">
              Save a persistent action hub for your street, school corridor, or
              residents association.
            </p>

            <form
              className="create-hub-form"
              onSubmit={(e) => void handleCreateHub(e)}
              noValidate
            >
              <div className="field-group">
                <label className="field-label" htmlFor="hub-name-input">
                  Hub Name
                </label>
                <input
                  id="hub-name-input"
                  name="name"
                  type="text"
                  value={hubName}
                  onChange={(e) => setHubName(e.target.value)}
                  placeholder="e.g., Oakwood School-Gate Clean Air Circle"
                  aria-invalid={Boolean(createFieldErrors.name)}
                />
                {createFieldErrors.name ? (
                  <p className="field-error" role="alert">
                    {createFieldErrors.name}
                  </p>
                ) : null}
              </div>

              <div className="field-row-2">
                <div className="field-group">
                  <label className="field-label" htmlFor="hub-city-input">
                    City
                  </label>
                  <input
                    id="hub-city-input"
                    name="city"
                    type="text"
                    value={hubCity}
                    onChange={(e) => setHubCity(e.target.value)}
                    aria-invalid={Boolean(createFieldErrors.city)}
                  />
                  {createFieldErrors.city ? (
                    <p className="field-error" role="alert">
                      {createFieldErrors.city}
                    </p>
                  ) : null}
                </div>

                <div className="field-group">
                  <label
                    className="field-label"
                    htmlFor="hub-neighborhood-input"
                  >
                    Neighborhood / District
                  </label>
                  <input
                    id="hub-neighborhood-input"
                    name="neighborhood"
                    type="text"
                    value={hubNeighborhood}
                    onChange={(e) => setHubNeighborhood(e.target.value)}
                    aria-invalid={Boolean(createFieldErrors.neighborhood)}
                  />
                  {createFieldErrors.neighborhood ? (
                    <p className="field-error" role="alert">
                      {createFieldErrors.neighborhood}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="field-row-2">
                <div className="field-group">
                  <label
                    className="field-label"
                    htmlFor="hub-households-input"
                  >
                    Participating Households
                  </label>
                  <input
                    id="hub-households-input"
                    name="householdsParticipating"
                    type="number"
                    min={1}
                    max={100000}
                    step={1}
                    value={hubHouseholds}
                    onChange={(e) => setHubHouseholds(e.target.value)}
                    aria-invalid={Boolean(
                      createFieldErrors.householdsParticipating,
                    )}
                  />
                  {createFieldErrors.householdsParticipating ? (
                    <p className="field-error" role="alert">
                      {createFieldErrors.householdsParticipating}
                    </p>
                  ) : null}
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="hub-tags-input">
                    Focus Tags (comma-separated)
                  </label>
                  <input
                    id="hub-tags-input"
                    name="focusTags"
                    type="text"
                    value={hubTagsText}
                    onChange={(e) => setHubTagsText(e.target.value)}
                  />
                </div>
              </div>

              {createError ? (
                <div className="inline-alert inline-alert--error" role="alert">
                  <span>{createError}</span>
                </div>
              ) : null}

              {createNotice ? (
                <div
                  className="inline-alert inline-alert--clean"
                  role="status"
                  aria-live="polite"
                >
                  <span>{createNotice}</span>
                </div>
              ) : null}

              <div className="create-hub-actions">
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={isCreatingHub}
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>
                    {isCreatingHub ? 'Creating Hub…' : 'Create Hub'}
                  </span>
                </button>
              </div>
            </form>
          </section>
        </div>

        {/* Right column: Collective Impact Modeler + Playbooks */}
        <div className="community-column min-w-0">
          <section
            className="dispatch-panel"
            aria-labelledby="collective-impact-heading"
          >
            <div className="section-title-row">
              <div>
                <h3 id="collective-impact-heading" className="section-heading">
                  Collective Impact Modeler
                </h3>
                <p className="section-subheading">
                  Scale participating households (N) and active playbooks for{' '}
                  {modelLocation.neighborhood}, {modelLocation.city}.
                </p>
              </div>
              <span className="status-badge status-badge--neutral tabular-nums">
                <Users size={14} aria-hidden="true" />
                <span>{householdsN} households</span>
              </span>
            </div>

            <div className="slider-control">
              <div className="slider-label-row">
                <label className="field-label" htmlFor="community-n-slider">
                  Participating households (N)
                </label>
                <strong className="tabular-nums">{householdsN} homes</strong>
              </div>
              <input
                id="community-n-slider"
                type="range"
                min={1}
                max={Math.max(500, householdsN)}
                step={1}
                value={householdsN}
                onChange={(e) => setHouseholdsN(Number(e.target.value))}
              />
              <div className="slider-scale-hints tabular-nums">
                <span>1 home</span>
                <span>100 homes</span>
                <span>250 homes</span>
                <span>{Math.max(500, householdsN)} homes</span>
              </div>
            </div>

            <div className="impact-stat-grid" aria-live="polite">
              <div className="impact-stat-card">
                <span className="impact-stat-label">Monthly PM2.5 Avoided</span>
                <strong className="impact-stat-value tabular-nums">
                  {collectiveImpact.monthlyPm25AvoidedKg} kg/mo
                </strong>
                <span className="impact-stat-sub tabular-nums">
                  {collectiveImpact.dailyPm25AvoidedGrams} g/day
                </span>
              </div>

              <div className="impact-stat-card">
                <span className="impact-stat-label">Monthly CO₂e Avoided</span>
                <strong className="impact-stat-value tabular-nums">
                  {collectiveImpact.monthlyCo2eAvoidedTonnes} t/mo
                </strong>
                <span className="impact-stat-sub tabular-nums">
                  {collectiveImpact.dailyCo2eAvoidedKg} kg/day
                </span>
              </div>

              <div className="impact-stat-card">
                <span className="impact-stat-label">
                  Corridor Exposure Drop
                </span>
                <strong className="impact-stat-value tabular-nums">
                  ~{collectiveImpact.estimatedCorridorPm25DropPct}%
                </strong>
                <span className="impact-stat-sub tabular-nums">
                  ~{collectiveImpact.equivalentCarsOffRoadPerDay} cars/day eq.
                </span>
              </div>

              <div className="impact-stat-card">
                <span className="impact-stat-label">
                  Vulnerable Residents Shielded
                </span>
                <strong className="impact-stat-value tabular-nums">
                  {collectiveImpact.vulnerableResidentsProtectedEstimate}
                </strong>
                <span className="impact-stat-sub">
                  children, seniors &amp; sensitive
                </span>
              </div>
            </div>

            <p className="collective-narrative prose-measure">
              {collectiveImpact.collectiveNarrative}
            </p>
          </section>

          <section
            className="dispatch-panel"
            aria-labelledby="playbooks-heading"
          >
            <div className="section-title-row">
              <div>
                <h3 id="playbooks-heading" className="section-heading">
                  Tailored Neighborhood Playbooks
                </h3>
                <p className="section-subheading">
                  Ranked for {modelLocation.dominantSource.replaceAll('_', ' ')}{' '}
                  and {modelLocation.inversionPattern.replaceAll('_', ' ')}.
                </p>
              </div>
              <span className="status-badge status-badge--clean tabular-nums">
                <ShieldCheck size={14} aria-hidden="true" />
                <span>{selectedPlaybookIds.length} active</span>
              </span>
            </div>

            <div className="playbook-list">
              {rankedPlaybooks.map((pb) => {
                const isSelected = selectedPlaybookIds.includes(pb.id);
                return (
                  <article
                    key={pb.id}
                    className={
                      isSelected
                        ? 'playbook-card playbook-card--selected'
                        : 'playbook-card'
                    }
                  >
                    <div className="playbook-card-header">
                      <div className="min-w-0">
                        <div className="playbook-badges">
                          <span
                            className={
                              pb.matchTier === 'primary'
                                ? 'status-badge status-badge--clean'
                                : 'status-badge status-badge--neutral'
                            }
                          >
                            {pb.matchTier === 'primary'
                              ? 'Primary Match'
                              : pb.matchTier === 'secondary'
                                ? 'Secondary Match'
                                : 'General'}
                          </span>
                          <span className="status-badge status-badge--neutral">
                            {pb.difficulty.replaceAll('_', ' ')}
                          </span>
                        </div>
                        <h4 className="playbook-title">{pb.title}</h4>
                      </div>

                      <button
                        type="button"
                        className={isSelected ? 'btn btn-primary' : 'btn'}
                        aria-pressed={isSelected}
                        onClick={() => togglePlaybook(pb.id)}
                      >
                        {isSelected ? (
                          <>
                            <Check size={15} aria-hidden="true" />
                            <span>Included</span>
                          </>
                        ) : (
                          <span>Include</span>
                        )}
                      </button>
                    </div>

                    <p className="playbook-summary prose-measure">
                      {pb.summary}
                    </p>
                    <p className="playbook-rationale prose-measure">
                      <strong>Why it fits:</strong> {pb.matchRationale}
                    </p>
                    <div className="playbook-metrics tabular-nums">
                      <span>
                        +{pb.pm25GramsPerHouseholdDay} g PM2.5/home/day
                      </span>
                      <span>+{pb.co2eKgPerHouseholdDay} kg CO₂e/home/day</span>
                      <span>
                        Up to {pb.corridorExposureDropPct}% corridor drop
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
