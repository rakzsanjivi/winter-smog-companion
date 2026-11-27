import { createContext, use, useMemo, type ReactNode } from 'react';
import type {
  BudgetTier,
  RecommendationCategory,
  RecommendationItem,
} from '../../shared/types.js';
import {
  useGuidance,
  type CategoryFilter,
  type GuidanceContextValue,
} from '../context/GuidanceContext.js';

interface CategoryMetadata {
  key: RecommendationCategory;
  label: string;
  description: string;
}

const CATEGORY_METADATA: readonly CategoryMetadata[] = [
  {
    key: 'low_emission_routine',
    label: 'Low-Emission Daily Routines',
    description:
      'Schedule shifts and travel timing habits that cut exposure during inversion peaks and lower corridor emissions.',
  },
  {
    key: 'indoor_air_hack',
    label: 'Indoor Air Quality Hacks',
    description:
      'Practical ventilation, filtration, and envelope steps that keep indoor PM2.5 low while cooking or heating.',
  },
  {
    key: 'sustainable_alternative',
    label: 'Sustainable Alternatives',
    description:
      'Cleaner fuel, transport, and equipment switches with lasting PM2.5 and carbon reductions.',
  },
];

function formatCostTier(tier: BudgetTier): string {
  switch (tier) {
    case 'zero_cost':
      return 'Zero cost';
    case 'low_cost_diy':
      return 'Low-cost DIY';
    case 'moderate_upgrade':
      return 'Moderate upgrade';
  }
}

interface WorkspaceInternalContextValue {
  guidanceState: GuidanceContextValue['state'];
  guidanceActions: GuidanceContextValue['actions'];
  grouped: Map<RecommendationCategory, RecommendationItem[]>;
  visibleCategories: readonly CategoryMetadata[];
}

const WorkspaceContext = createContext<WorkspaceInternalContextValue | null>(null);

function useWorkspaceInternal(): WorkspaceInternalContextValue {
  const ctx = use(WorkspaceContext);
  if (!ctx) {
    throw new Error(
      'RecommendationsWorkspace subcomponents must be rendered inside RecommendationsWorkspace.Root',
    );
  }
  return ctx;
}

function Root({ children }: { children?: ReactNode }) {
  const { state, actions } = useGuidance();

  const grouped = useMemo(() => {
    const map = new Map<RecommendationCategory, RecommendationItem[]>([
      ['low_emission_routine', []],
      ['indoor_air_hack', []],
      ['sustainable_alternative', []],
    ]);
    for (const item of state.guidance.recommendations) {
      map.get(item.category)?.push(item);
    }
    return map;
  }, [state.guidance.recommendations]);

  const visibleCategories = useMemo(() => {
    if (state.categoryFilter === 'all') {
      return CATEGORY_METADATA;
    }
    return CATEGORY_METADATA.filter((cat) => cat.key === state.categoryFilter);
  }, [state.categoryFilter]);

  const contextValue = useMemo<WorkspaceInternalContextValue>(
    () => ({
      guidanceState: state,
      guidanceActions: actions,
      grouped,
      visibleCategories,
    }),
    [actions, grouped, state, visibleCategories],
  );

  if (children !== undefined) {
    return (
      <WorkspaceContext value={contextValue}>
        <section className="dispatch-panel" aria-labelledby="recs-heading">
          {children}
        </section>
      </WorkspaceContext>
    );
  }

  return (
    <WorkspaceContext value={contextValue}>
      <section className="dispatch-panel" aria-labelledby="recs-heading">
        <Header />
        <Tabs />
        <Summary />
        <div className="recs-categories-stack" role="tabpanel">
          {visibleCategories.map((cat) => (
            <CategorySection
              key={cat.key}
              category={cat.key}
              title={cat.label}
              description={cat.description}
              items={grouped.get(cat.key) ?? []}
            />
          ))}
        </div>
      </section>
    </WorkspaceContext>
  );
}

function Header() {
  const { guidanceState, guidanceActions } = useWorkspaceInternal();
  const totalCount = guidanceState.guidance.recommendations.length;
  const activeCount = guidanceState.selectedActionIds.length;

  return (
    <div className="recs-header">
      <div className="min-w-0">
        <h2 id="recs-heading" className="section-heading">
          Tailored household action plan
        </h2>
        <p className="section-subheading">
          Toggle actions on or off to test live What-If exposure and emission impacts.
        </p>
      </div>

      <div className="recs-header-actions">
        <span className="telemetry-pill">
          <strong className="tabular-nums">{activeCount}</strong>
          <span>of</span>
          <strong className="tabular-nums">{totalCount}</strong>
          <span>active</span>
        </span>
        <button
          type="button"
          className="btn btn-subtle"
          onClick={() => void guidanceActions.selectTopThreeRecommendations()}
        >
          Select top 3
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => void guidanceActions.clearAllRecommendations()}
        >
          Clear all
        </button>
      </div>
    </div>
  );
}

function Tabs() {
  const { guidanceState, guidanceActions, grouped } = useWorkspaceInternal();
  const totalCount = guidanceState.guidance.recommendations.length;

  const tabs: Array<{ key: CategoryFilter; label: string; count: number }> = [
    { key: 'all', label: 'All Categories', count: totalCount },
    ...CATEGORY_METADATA.map((cat) => ({
      key: cat.key as CategoryFilter,
      label: cat.label,
      count: grouped.get(cat.key)?.length ?? 0,
    })),
  ];

  return (
    <div className="recs-tablist" role="tablist" aria-label="Recommendation categories">
      {tabs.map((tab) => {
        const isSelected = guidanceState.categoryFilter === tab.key;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            className="recs-tab"
            aria-selected={isSelected}
            onClick={() => guidanceActions.setCategoryFilter(tab.key)}
          >
            <span>{tab.label}</span>
            <span className="recs-tab-count tabular-nums">{tab.count}</span>
          </button>
        );
      })}
    </div>
  );
}

function Summary() {
  const { guidanceState, visibleCategories, grouped } = useWorkspaceInternal();
  const visibleCount = visibleCategories.reduce(
    (sum, cat) => sum + (grouped.get(cat.key)?.length ?? 0),
    0,
  );
  const filterLabel =
    guidanceState.categoryFilter === 'all'
      ? 'all 3 recommendation categories'
      : CATEGORY_METADATA.find((c) => c.key === guidanceState.categoryFilter)?.label ??
        'selected category';

  return (
    <p className="recs-summary-bar" aria-live="polite">
      Showing <span className="tabular-nums">{visibleCount}</span> tailored actions across{' '}
      {filterLabel}.
    </p>
  );
}

function CategorySection({
  category,
  title,
  description,
  items,
}: {
  category: RecommendationCategory;
  title: string;
  description: string;
  items: RecommendationItem[];
}) {
  const headingId = `cat-heading-${category}`;

  return (
    <section className="category-section" aria-labelledby={headingId}>
      <div className="category-section-header">
        <h3 id={headingId} className="category-section-title">
          {title}
        </h3>
        <span className="action-meta-pill">
          <span className="tabular-nums">{items.length}</span> actions
        </span>
      </div>
      <p className="category-section-desc">{description}</p>

      {items.length > 0 ? (
        <div className="action-rows-list">
          {items.map((item) => (
            <ActionCard key={item.id} item={item} />
          ))}
        </div>
      ) : (
        <p className="recs-summary-bar">
          No extra actions needed in this category for the current household setup.
        </p>
      )}
    </section>
  );
}

function ActionCard({ item }: { item: RecommendationItem }) {
  const { guidanceState, guidanceActions } = useWorkspaceInternal();
  const isSelected = guidanceState.selectedActionIds.includes(item.id);
  const { directImpact } = item;

  return (
    <article
      className={isSelected ? 'action-row action-row--selected' : 'action-row'}
      aria-label={item.title}
    >
      <div className="action-row-top">
        <label className="action-toggle-label">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => void guidanceActions.toggleAction(item.id)}
          />
          <span className="action-title-wrap">
            <span className="action-title">{item.title}</span>
            <span className="action-timing">{item.timingOrTrigger}</span>
          </span>
        </label>

        <div className="action-meta-pills">
          <span className="action-meta-pill">{item.feasibilityTag}</span>
          <span className="action-meta-pill">{formatCostTier(item.costTier)}</span>
        </div>
      </div>

      <p className="action-summary prose-measure">{item.summary}</p>

      <div className="action-impact-strip">
        <div className="action-impact-metric">
          <span className="action-impact-label">Inhaled PM2.5 change</span>
          <span className="action-impact-val tabular-nums">
            -{directImpact.inhaledPm25ReductionPct}% (-{directImpact.inhaledPm25SavedUgDay}{' '}
            µg/day)
          </span>
        </div>
        <div className="action-impact-metric">
          <span className="action-impact-label">Indoor PM2.5 after</span>
          <span className="action-impact-val tabular-nums">
            {directImpact.indoorPm25AfterUgM3} µg/m³
          </span>
        </div>
        <div className="action-impact-metric">
          <span className="action-impact-label">Avoided PM2.5 emitted</span>
          <span className="action-impact-val tabular-nums">
            {directImpact.avoidedPm25GramsDay} g/day
          </span>
        </div>
        <div className="action-impact-metric">
          <span className="action-impact-label">Avoided CO2e</span>
          <span className="action-impact-val tabular-nums">
            {directImpact.avoidedCo2eKgDay} kg/day
          </span>
        </div>
      </div>

      <div className="action-causal-box prose-measure">
        <span className="action-causal-title">Direct impact:</span>
        <span>{directImpact.causalExplanation}</span>
      </div>

      {item.steps.length > 0 ? (
        <ol className="action-steps-list">
          {item.steps.map((step, idx) => (
            <li key={`${item.id}-step-${idx}`}>{step}</li>
          ))}
        </ol>
      ) : null}
    </article>
  );
}

export const RecommendationsWorkspace = {
  Root,
  Header,
  Tabs,
  Summary,
  CategorySection,
  ActionCard,
};
