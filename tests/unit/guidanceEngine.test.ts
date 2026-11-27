import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookupCityAqi } from '../../src/server/services/aqiLookup.js';
import {
  generateAssistantReply,
  generateAssistantReplyWithOptionalLlm,
  synthesizeGuidance,
  synthesizeGuidanceWithOptionalLlm,
} from '../../src/server/services/guidanceEngine.js';
import {
  DEMO_PERSONAS,
  LOCATION_PRESETS,
  getLocationPresetById,
} from '../../src/shared/presets.js';
import type {
  HouseholdProfile,
  LocationContext,
  RecommendationCategory,
} from '../../src/shared/types.js';

const ALL_CATEGORIES: readonly RecommendationCategory[] = [
  'low_emission_routine',
  'indoor_air_hack',
  'sustainable_alternative',
];

describe('Suite 1: Guidance Contract & 3-Category Coverage', () => {
  it('returns complete GuidanceResponse and all 3 categories across presets and personas', () => {
    for (const preset of LOCATION_PRESETS) {
      for (const persona of DEMO_PERSONAS) {
        const res = synthesizeGuidance({
          location: preset,
          household: persona.profile,
        });

        expect(res.situationBrief.headline.length).toBeGreaterThan(10);
        expect(res.situationBrief.diagnosis.length).toBeGreaterThan(20);
        expect(res.situationBrief.bestOutdoorWindow).toBeTruthy();
        expect(res.situationBrief.peakRiskWindow).toBeTruthy();
        expect(res.situationBrief.bestOutdoorWindow).not.toBe(
          res.situationBrief.peakRiskWindow,
        );
        expect(res.situationBrief.primaryDrivers.length).toBeGreaterThanOrEqual(
          2,
        );

        expect(res.hourlyCurve).toHaveLength(24);
        expect(res.selectedActionIds.length).toBe(3);
        expect(res.providerMeta.engine).toBe('local-reasoning');
        expect(Number.isNaN(Date.parse(res.providerMeta.generatedAt))).toBe(
          false,
        );

        for (const cat of ALL_CATEGORIES) {
          const inCat = res.recommendations.filter((r) => r.category === cat);
          expect(inCat.length).toBeGreaterThanOrEqual(2);
          for (const item of inCat) {
            expect(item.steps.length).toBeGreaterThanOrEqual(2);
            expect(item.directImpact.causalExplanation).toContain(preset.city);
            if (persona.profile.budgetTier === 'zero_cost') {
              expect(item.costTier).toBe('zero_cost');
            }
          }
        }
      }
    }
  });
});

describe('Suite 2: Contrasting Locations & Lifestyles Tailoring', () => {
  it('diverges across Delhi NCR, Salt Lake Basin, and London for a fixed household', () => {
    const fixedHousehold = DEMO_PERSONAS[0].profile;
    const delhi = getLocationPresetById('delhi-ncr')!;
    const saltLake = getLocationPresetById('salt-lake-basin')!;
    const london = getLocationPresetById('london')!;

    const rDelhi = synthesizeGuidance({
      location: delhi,
      household: fixedHousehold,
    });
    const rSalt = synthesizeGuidance({
      location: saltLake,
      household: fixedHousehold,
    });
    const rLondon = synthesizeGuidance({
      location: london,
      household: fixedHousehold,
    });

    expect(rDelhi.situationBrief.headline).not.toBe(
      rSalt.situationBrief.headline,
    );
    expect(rSalt.situationBrief.headline).not.toBe(
      rLondon.situationBrief.headline,
    );
    expect(rDelhi.situationBrief.diagnosis).toContain('Delhi NCR');
    expect(rSalt.situationBrief.diagnosis).toContain('Salt Lake City');
    expect(rLondon.situationBrief.diagnosis).toContain('London');

    expect(rDelhi.situationBrief.diagnosis).toMatch(/biomass|nocturnal/i);
    expect(rSalt.situationBrief.diagnosis).toMatch(/wood|coal|basin/i);
    expect(rLondon.situationBrief.diagnosis).toMatch(/traffic|NOx|canyon/i);

    const delhiFirst = rDelhi.recommendations[0];
    const londonSameId = rLondon.recommendations.find(
      (r) => r.id === delhiFirst.id,
    );
    expect(londonSameId).toBeDefined();
    expect(delhiFirst.directImpact.causalExplanation).not.toBe(
      londonSameId!.directImpact.causalExplanation,
    );
    expect(delhiFirst.directImpact.causalExplanation).toContain('Delhi NCR');
    expect(londonSameId!.directImpact.causalExplanation).toContain('London');
  });

  it('diverges across contrasting household lifestyles at the same location', () => {
    const saltLake = getLocationPresetById('salt-lake-basin')!;
    const asthmaWoodCar = DEMO_PERSONAS[0].profile;
    const seniorZeroCost = DEMO_PERSONAS[1].profile;
    const wfhRoadsideGas = DEMO_PERSONAS[2].profile;

    const rAsthma = synthesizeGuidance({
      location: saltLake,
      household: asthmaWoodCar,
    });
    const rSenior = synthesizeGuidance({
      location: saltLake,
      household: seniorZeroCost,
    });
    const rWfh = synthesizeGuidance({
      location: saltLake,
      household: wfhRoadsideGas,
    });

    expect(rAsthma.situationBrief.diagnosis).toMatch(/asthma|wood/i);
    expect(rSenior.situationBrief.diagnosis).toMatch(/cardiovascular|senior/i);
    expect(rWfh.situationBrief.diagnosis).toMatch(/remote|roadside|gas/i);

    expect(rAsthma.recommendations.map((r) => r.id)).not.toEqual(
      rSenior.recommendations.map((r) => r.id),
    );
    expect(rSenior.recommendations.every((r) => r.costTier === 'zero_cost')).toBe(
      true,
    );
    expect(rAsthma.baseline.inhaledPm25UgDay).not.toBe(
      rWfh.baseline.inhaledPm25UgDay,
    );
  });
});

describe('Suite 3: Ultra-Low PM2.5 (0–12 µg/m³) Resilience', () => {
  const cleanLocationBase: Omit<LocationContext, 'pm25' | 'aqi'> = {
    city: 'Reykjavik',
    neighborhood: 'Harbor West',
    dominantSource: 'traffic_nox',
    tempC: 2,
    humidityPct: 72,
    inversionPattern: 'mild_stagnant',
    sourceProvenance: 'custom',
  };

  const cleanElectricHome: HouseholdProfile = {
    householdSize: 2,
    hasChildren: false,
    hasElderly: false,
    sensitivity: 'none',
    commuteMode: 'electric_metro_rail',
    commuteKmOneWay: 5,
    scheduleFlexibility: 'flexible_offpeak',
    heatingFuel: 'electric_heat_pump',
    cookingFuel: 'induction_electric',
    kitchenExhaust: 'ducted_hood',
    housingType: 'modern_sealed_home',
    filtration: 'central_merv13',
    budgetTier: 'moderate_upgrade',
  };

  it('produces distinct windows, zero NaN/undefined, and non-alarmist framing at pm25 = 0, 1, 5, 12', () => {
    for (const pm25 of [0, 1, 5, 12]) {
      const loc: LocationContext = {
        ...cleanLocationBase,
        pm25,
        aqi: Math.round(pm25 * 4),
      };

      const guidance = synthesizeGuidance({
        location: loc,
        household: cleanElectricHome,
      });

      const serialized = JSON.stringify(guidance);
      expect(serialized).not.toContain('NaN');
      expect(serialized).not.toContain('Infinity');
      expect(serialized).not.toContain('undefined');

      expect(guidance.situationBrief.bestOutdoorWindow).not.toBe(
        guidance.situationBrief.peakRiskWindow,
      );
      expect(guidance.situationBrief.headline.toLowerCase()).not.toContain(
        'hazardous',
      );
      expect(guidance.situationBrief.headline.toLowerCase()).not.toContain(
        'severe winter smog',
      );

      const reply = generateAssistantReply({
        question: 'When is it safest to walk outside today?',
        location: loc,
        household: cleanElectricHome,
        activeActionIds: guidance.selectedActionIds,
      });
      expect(reply.answer).toContain('Reykjavik');
      expect(reply.answer).not.toContain('NaN');
    }
  });

  it('diagnoses indoor source dominance when outdoor air is clean (pm25 = 4) but indoor biomass/wood is high', () => {
    const loc: LocationContext = {
      ...cleanLocationBase,
      pm25: 4,
      aqi: 17,
    };
    const smokyHome: HouseholdProfile = {
      ...DEMO_PERSONAS[0].profile,
      cookingFuel: 'solid_biomass',
      kitchenExhaust: 'none',
    };

    const guidance = synthesizeGuidance({
      location: loc,
      household: smokyHome,
    });
    expect(guidance.baseline.indoorPm25UgM3).toBeGreaterThan(loc.pm25);
    expect(guidance.situationBrief.headline.toLowerCase()).toMatch(
      /indoor|clean/,
    );
    expect(guidance.situationBrief.diagnosis).toMatch(
      /exceeding outdoor|above outdoor/i,
    );
  });

  it('never emits 00:00-03:00 Mixing Window title at pm25 = 0, 0.1, 1 when bestOutdoorWindow is All daytime hours', () => {
    for (const pm25 of [0, 0.1, 1]) {
      for (const inversionPattern of [
        'nocturnal_morning',
        'persistent_basin',
        'mild_stagnant',
      ] as const) {
        const loc: LocationContext = {
          ...cleanLocationBase,
          inversionPattern,
          pm25,
          aqi: Math.round(pm25 * 4),
        };
        const guidance = synthesizeGuidance({
          location: loc,
          household: cleanElectricHome,
        });
        const errandsCard = guidance.recommendations.find(
          (r) => r.id === 'shift-errands-to-mixing-window',
        );
        expect(errandsCard).toBeDefined();
        if (
          guidance.situationBrief.bestOutdoorWindow.startsWith(
            'All daytime hours',
          )
        ) {
          expect(errandsCard!.title).not.toContain('00:00');
          expect(errandsCard!.title).toBe(
            'Keep Outdoor Errands in Clean Daytime Hours (08:00–18:00)',
          );
        }
      }
    }
  });
});

describe('Suite 4: Edge-Case Copy & Grounded Q&A Across Intents', () => {
  it('never recommends thermostat adjustments for unheated_drafty homes and adapts low-PM2.5 N95 copy', () => {
    const london = getLocationPresetById('london')!;
    const unheatedProfile: HouseholdProfile = {
      ...DEMO_PERSONAS[1].profile,
      heatingFuel: 'unheated_drafty',
      commuteMode: 'car_solo',
      commuteKmOneWay: 10,
      budgetTier: 'low_cost_diy',
    };

    const guidance = synthesizeGuidance({
      location: london,
      household: unheatedProfile,
    });

    const thermal = guidance.recommendations.find(
      (r) => r.id === 'passive-thermal-zoning-and-draft-curtains',
    );
    expect(thermal).toBeDefined();
    expect(JSON.stringify(thermal).toLowerCase()).not.toContain('thermostat');

    const mask = guidance.recommendations.find(
      (r) => r.id === 'n95-commute-mask-protocol',
    );
    expect(mask).toBeDefined();
    expect(mask!.timingOrTrigger.toLowerCase()).not.toContain(
      'mandatory outdoors whenever pm2.5 >= 75',
    );
  });

  it('includes indoor combustion safety rule on inversion-window-seal-and-purge when unvented stoves run', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const guidance = synthesizeGuidance({
      location: delhi,
      household: DEMO_PERSONAS[0].profile,
    });
    const seal = guidance.recommendations.find(
      (r) => r.id === 'inversion-window-seal-and-purge',
    );
    expect(seal).toBeDefined();
    expect(seal!.steps.join(' ')).toMatch(/SAFETY RULE|never airtight-seal/i);
  });

  it('answers all 7 intents with grounded location/household metrics, impactHighlight, and multi-turn history', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const london = getLocationPresetById('london')!;
    const asthmaHousehold = DEMO_PERSONAS[0].profile;
    const baseGuidance = synthesizeGuidance({
      location: delhi,
      household: asthmaHousehold,
    });

    const intentQuestions = [
      'How can I cut pollution during my daily car commute?',
      'Does my wood stove and LPG cooking hurt indoor air?',
      'How do I build a HEPA or Corsi-Rosenthal purifier for my leaky bedroom?',
      'When can my asthmatic child safely walk to school outside?',
      'What is the best outdoor window and peak inversion risk hour?',
      'What zero-cost actions and 50-household community playbooks help our RWA?',
      'Compare my overall baseline vs active impact savings.',
    ];

    for (const question of intentQuestions) {
      const reply = generateAssistantReply({
        question,
        location: delhi,
        household: asthmaHousehold,
        activeActionIds: baseGuidance.selectedActionIds,
        history: [
          {
            role: 'user',
            content: 'We live in a leaky home with an asthmatic child.',
          },
          {
            role: 'assistant',
            content: 'Noted — prioritizing indoor sealing and clean-air sleep.',
          },
        ],
      });

      expect(reply.answer).toContain('Delhi NCR');
      expect(reply.answer.length).toBeGreaterThan(80);
      expect(reply.impactHighlight).toBeDefined();
      expect(reply.impactHighlight!.metric).toBeTruthy();
      expect(reply.impactHighlight!.delta).toBeTruthy();
      expect(reply.followUpSuggestions.length).toBe(3);
      expect(reply.providerMeta.engine).toBe('local-reasoning');
    }

    // Same question across contrasting locations yields distinct answers & numbers
    const londonReply = generateAssistantReply({
      question: 'When is it safest to walk outside today?',
      location: london,
      household: asthmaHousehold,
      activeActionIds: [],
    });
    const delhiReply = generateAssistantReply({
      question: 'When is it safest to walk outside today?',
      location: delhi,
      household: asthmaHousehold,
      activeActionIds: [],
    });
    expect(londonReply.answer).toContain('London');
    expect(delhiReply.answer).toContain('Delhi NCR');
    expect(londonReply.answer).not.toBe(delhiReply.answer);
  });

  it('routes short topic-switch questions cleanly while letting zero-keyword anaphoric follow-ups inherit prior context', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const household = DEMO_PERSONAS[0].profile;
    const denseCommuteHistory = [
      {
        role: 'user' as const,
        content:
          'Should I drive my car or take the metro or bus or two-wheeler on my commute route during morning traffic?',
      },
      {
        role: 'assistant' as const,
        content: 'Here is your commute exposure breakdown.',
      },
    ];

    const topicSwitchReply = generateAssistantReply({
      question: 'What about indoor air?',
      location: delhi,
      household,
      activeActionIds: [],
      history: denseCommuteHistory,
    });
    expect(topicSwitchReply.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(topicSwitchReply.answer).toMatch(/indoor PM2\.5/i);

    const anaphoricReply = generateAssistantReply({
      question: 'Does that really help?',
      location: delhi,
      household,
      activeActionIds: [],
      history: denseCommuteHistory,
    });
    expect(anaphoricReply.impactHighlight?.metric).toBe(
      'Daily Inhaled Dose & Avoided Emissions',
    );
    expect(anaphoricReply.answer).toMatch(/commute/i);

    const maskSwitchAfterCooking = generateAssistantReply({
      question: 'Mask advice?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [
        {
          role: 'user',
          content: 'How bad is my gas cook stove and wood fireplace?',
        },
      ],
    });
    expect(maskSwitchAfterCooking.impactHighlight?.metric).toBe(
      'Daily Inhaled Dose & Avoided Emissions',
    );
    expect(maskSwitchAfterCooking.answer).toMatch(/commute|N95\/FFP2/i);

    const cookSwitchAfterCommute = generateAssistantReply({
      question: 'Cook stove?',
      location: delhi,
      household,
      activeActionIds: [],
      history: denseCommuteHistory,
    });
    expect(cookSwitchAfterCommute.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(cookSwitchAfterCommute.answer).toMatch(/exhaust|cook|stove/i);

    const costSwitchAfterCommute = generateAssistantReply({
      question: 'What about cost?',
      location: delhi,
      household,
      activeActionIds: [],
      history: denseCommuteHistory,
    });
    expect(costSwitchAfterCommute.impactHighlight?.metric).toBe(
      '50-Household Neighborhood Impact',
    );
    expect(costSwitchAfterCommute.answer).toMatch(/budget tier|zero-cost/i);

    const saveSwitchAfterCommute = generateAssistantReply({
      question: 'How much does that save?',
      location: delhi,
      household,
      activeActionIds: [],
      history: denseCommuteHistory,
    });
    expect(saveSwitchAfterCommute.answer).toMatch(/your baseline is/i);
  });

  it('inherits prior turn intent on "Why?" / "Why" follow-ups while routing empty-history "Why?" and topic-tagged "Why ..." questions accurately', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const household = DEMO_PERSONAS[0].profile;

    // 1. "Why?" after indoor_air
    const whyIndoor = generateAssistantReply({
      question: 'Why?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [
        {
          role: 'user',
          content:
            'Should I run a HEPA purifier or MERV-13 box fan inside my bedroom?',
        },
      ],
    });
    expect(whyIndoor.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(whyIndoor.answer).toMatch(/^Inside your /);

    // 2. "Why" (no question mark) after cooking_heating
    const whyCooking = generateAssistantReply({
      question: 'Why',
      location: delhi,
      household,
      activeActionIds: [],
      history: [
        {
          role: 'user',
          content: 'How bad is my gas cook stove and wood fireplace?',
        },
      ],
    });
    expect(whyCooking.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(whyCooking.answer).toMatch(/exhaust:|indoor PM2\.5/i);
    expect(whyCooking.answer).not.toMatch(/your baseline is/i);

    // 3. "Why?" after outdoor_timing
    const whyOutdoor = generateAssistantReply({
      question: 'Why?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [
        {
          role: 'user',
          content: 'When is the safest afternoon window to walk outside?',
        },
      ],
    });
    expect(whyOutdoor.answer).toMatch(/lowest outdoor concentration falls inside/i);
    expect(whyOutdoor.answer).not.toMatch(/your baseline is/i);

    // 4. "Why?" after commute (including chained after an earlier anaphoric turn)
    const whyCommute = generateAssistantReply({
      question: 'Why?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [
        {
          role: 'user',
          content: 'Should I drive my car or take the metro on my commute route?',
        },
        {
          role: 'assistant',
          content: 'Your commute crosses peak rush corridors.',
        },
        {
          role: 'user',
          content: 'Does that really help?',
        },
      ],
    });
    expect(whyCommute.answer).toMatch(/commute in Delhi NCR/i);
    expect(whyCommute.answer).not.toMatch(/your baseline is/i);

    // 5. "Why?" with empty history defaults cleanly to general_comparison
    const whyEmptyHistory = generateAssistantReply({
      question: 'Why?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [],
    });
    expect(whyEmptyHistory.impactHighlight?.metric).toBe(
      'Daily Inhaled Dose & Avoided Emissions',
    );
    expect(whyEmptyHistory.answer).toMatch(/your baseline is/i);

    // 6. Topic-tagged "Why ..." questions route to their own matched topic despite prior commute history
    const priorCommuteHistory = [
      {
        role: 'user' as const,
        content: 'Should I drive my car or take the metro on my commute route?',
      },
    ];
    const whyCookingTopic = generateAssistantReply({
      question: 'Why does cooking raise indoor PM2.5?',
      location: delhi,
      household,
      activeActionIds: [],
      history: priorCommuteHistory,
    });
    expect(whyCookingTopic.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(whyCookingTopic.answer).toMatch(/exhaust:/i);

    const whyMorningTopic = generateAssistantReply({
      question: 'Why is morning smog worse?',
      location: delhi,
      household,
      activeActionIds: [],
      history: priorCommuteHistory,
    });
    expect(whyMorningTopic.answer).toMatch(
      /lowest outdoor concentration falls inside/i,
    );
  });

  it('prevents mid-word substring collisions in intent scoring while preserving valid inflections', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const household = DEMO_PERSONAS[0].profile;

    // "Why should I care?" must NOT match 'car' -> commute
    const careAfterIndoor = generateAssistantReply({
      question: 'Why should I care?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [
        {
          role: 'user',
          content:
            'Should I run a HEPA purifier or MERV-13 box fan inside my bedroom?',
        },
      ],
    });
    expect(careAfterIndoor.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(careAfterIndoor.answer).toMatch(/^Inside your /);
    expect(careAfterIndoor.answer).not.toMatch(/km\/day .* commute/i);

    const careAfterCooking = generateAssistantReply({
      question: 'Why should I care?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [
        {
          role: 'user',
          content: 'How bad is my gas cook stove and wood fireplace?',
        },
      ],
    });
    expect(careAfterCooking.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(careAfterCooking.answer).toMatch(/exhaust:/i);
    expect(careAfterCooking.answer).not.toMatch(/km\/day .* commute/i);

    const careEmptyHistory = generateAssistantReply({
      question: 'Why should I care?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [],
    });
    expect(careEmptyHistory.impactHighlight?.metric).toBe(
      'Daily Inhaled Dose & Avoided Emissions',
    );
    expect(careEmptyHistory.answer).toMatch(/your baseline is/i);
    expect(careEmptyHistory.answer).not.toMatch(/km\/day .* commute/i);

    // "combustion" must NOT match 'bus' -> commute; "stop" must NOT match 'top' -> general_comparison
    const combustionGeneral = generateAssistantReply({
      question: 'Is combustion dangerous?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [],
    });
    expect(combustionGeneral.answer).not.toMatch(/km\/day .* commute/i);
    expect(combustionGeneral.answer).toMatch(/your baseline is/i);

    const stopIndoorCombustion = generateAssistantReply({
      question: 'How do I stop indoor combustion?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [],
    });
    expect(stopIndoorCombustion.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(stopIndoorCombustion.answer).toMatch(/^Inside your /);
    expect(stopIndoorCombustion.answer).not.toMatch(/km\/day .* commute/i);

    // "carbon" must NOT match 'car' -> commute
    const carbonStove = generateAssistantReply({
      question: 'Is carbon monoxide from my stove dangerous?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [],
    });
    expect(carbonStove.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(carbonStove.answer).toMatch(/exhaust:/i);
    expect(carbonStove.answer).not.toMatch(/km\/day .* commute/i);

    // "cardiac" must NOT match 'car' -> commute
    const cardiacFather = generateAssistantReply({
      question: 'Is cardiac risk higher for my father?',
      location: delhi,
      household,
      activeActionIds: [],
      history: [],
    });
    expect(cardiacFather.answer).toMatch(/respiratory sensitivity raises/i);
    expect(cardiacFather.answer).not.toMatch(/km\/day .* commute/i);

    // Valid inflections and hyphenated/multi-word forms still route accurately
    const carpoolMasks = generateAssistantReply({
      question: 'Should cars carpool and wear masks?',
      location: delhi,
      household,
      activeActionIds: [],
    });
    expect(carpoolMasks.answer).toMatch(/commute in Delhi NCR/i);

    const mervFilters = generateAssistantReply({
      question: 'Do merv-13 filters in box fans help?',
      location: delhi,
      household,
      activeActionIds: [],
    });
    expect(mervFilters.impactHighlight?.metric).toBe(
      'Indoor PM2.5 Concentration',
    );
    expect(mervFilters.answer).toMatch(/^Inside your /);

    const neighborhoodCost = generateAssistantReply({
      question: 'How can our neighborhood cut costs?',
      location: delhi,
      household,
      activeActionIds: [],
    });
    expect(neighborhoodCost.impactHighlight?.metric).toBe(
      '50-Household Neighborhood Impact',
    );
  });

  it('does not claim respiratory sensitivity raises dose for healthy adult households without children or seniors', () => {
    const delhi = getLocationPresetById('delhi-ncr')!;
    const healthyAdultHousehold: HouseholdProfile = {
      ...DEMO_PERSONAS[2].profile,
      householdSize: 2,
      hasChildren: false,
      hasElderly: false,
      sensitivity: 'none',
    };

    const reply = generateAssistantReply({
      question: 'Is it safe to breathe outside for my lung health?',
      location: delhi,
      household: healthyAdultHousehold,
      activeActionIds: [],
    });
    expect(reply.answer.toLowerCase()).not.toContain(
      'respiratory sensitivity raises',
    );
    expect(reply.answer.toLowerCase()).toContain(
      'baseline respiratory exposure',
    );
  });
});

describe('Suite 5: Optional LLM Adapter Fallback, Numeric Preservation & Zero Secret Leakage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('uses local-reasoning immediately with zero network calls when no keys are configured', async () => {
    const fetchMock = vi.fn();
    const res = await synthesizeGuidanceWithOptionalLlm(
      {
        location: LOCATION_PRESETS[0],
        household: DEMO_PERSONAS[0].profile,
      },
      { env: {}, fetchFn: fetchMock as unknown as typeof fetch },
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.providerMeta.engine).toBe('local-reasoning');
  });

  it('enriches narrative via Gemini header auth (key never in URL) while preserving Layer 1 numeric metrics', async () => {
    const geminiSecret = 'AIzaFakeGeminiHeaderSecret999';
    const localRef = synthesizeGuidance({
      location: LOCATION_PRESETS[0],
      household: DEMO_PERSONAS[0].profile,
    });

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const urlStr = String(url);
      expect(urlStr).not.toContain(geminiSecret);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers['x-goog-api-key']).toBe(geminiSecret);

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text:
                      '```json\n' +
                      JSON.stringify({
                        headline:
                          'Delhi NCR severe nocturnal inversion demands tight indoor sealing',
                        diagnosis:
                          'Severe 245 µg/m³ nocturnal trapping in Delhi NCR combines with leaky housing and wood stove use.',
                        primaryDrivers: [
                          'Regional biomass haze under nocturnal inversion',
                          'Older leaky house + evening wood stove smoke',
                        ],
                        causalExplanations: {
                          [localRef.recommendations[0].id]:
                            'Targeted live narrative explanation for Delhi NCR first action.',
                        },
                      }) +
                      '\n```',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const res = await synthesizeGuidanceWithOptionalLlm(
      {
        location: LOCATION_PRESETS[0],
        household: DEMO_PERSONAS[0].profile,
      },
      {
        env: { GEMINI_API_KEY: geminiSecret },
        fetchFn: fetchMock as unknown as typeof fetch,
      },
    );

    expect(res.providerMeta.engine).toBe('live-llm');
    expect(res.providerMeta.model).toContain('gemini:');
    expect(res.situationBrief.headline).toContain('Delhi NCR');
    expect(res.baseline).toEqual(localRef.baseline);
    expect(res.afterSelection).toEqual(localRef.afterSelection);
    expect(res.hourlyCurve).toEqual(localRef.hourlyCurve);
    expect(res.recommendations[0].directImpact.inhaledPm25SavedUgDay).toBe(
      localRef.recommendations[0].directImpact.inhaledPm25SavedUgDay,
    );
    expect(JSON.stringify(res)).not.toContain(geminiSecret);
  });

  it('supports OpenAI and Ollama live enrichment for assistant replies', async () => {
    const openAiSecret = 'sk-fake-openai-test-key-111';
    const openAiFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toContain('/chat/completions');
      const headers = (init?.headers ?? {}) as Record<string, string>;
      expect(headers.Authorization).toBe(`Bearer ${openAiSecret}`);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer:
                    'In Salt Lake City, keep outdoor walks inside the midday dispersion window and avoid wood-smoke hours.',
                  followUpSuggestions: [
                    'How much does a MERV-13 fan drop indoor PM2.5?',
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const replyOpenAi = await generateAssistantReplyWithOptionalLlm(
      {
        question: 'When should we walk?',
        location: LOCATION_PRESETS[1],
        household: DEMO_PERSONAS[1].profile,
        activeActionIds: [],
      },
      {
        env: { OPENAI_API_KEY: openAiSecret },
        fetchFn: openAiFetch as unknown as typeof fetch,
      },
    );
    expect(replyOpenAi.providerMeta.engine).toBe('live-llm');
    expect(replyOpenAi.providerMeta.model).toContain('openai:');
    expect(JSON.stringify(replyOpenAi)).not.toContain(openAiSecret);

    const ollamaFetch = vi.fn(async (url: string | URL) => {
      expect(String(url)).toBe('http://127.0.0.1:11434/api/generate');
      return new Response(
        JSON.stringify({
          response: JSON.stringify({
            headline:
              'London street canyon traffic stalls morning and evening PM2.5',
            diagnosis:
              'Calm 84% RH winter air traps roadway NOx along Marylebone corridors and unvented gas kitchens.',
            primaryDrivers: ['Roadway NOx', 'Unvented gas cooking'],
          }),
        }),
        { status: 200 },
      );
    });

    const guidanceOllama = await synthesizeGuidanceWithOptionalLlm(
      {
        location: LOCATION_PRESETS[3],
        household: DEMO_PERSONAS[2].profile,
      },
      {
        env: { OLLAMA_BASE_URL: 'http://127.0.0.1:11434' },
        fetchFn: ollamaFetch as unknown as typeof fetch,
      },
    );
    expect(guidanceOllama.providerMeta.engine).toBe('live-llm');
    expect(guidanceOllama.providerMeta.model).toContain('ollama:');
  });

  it('falls back cleanly to local-reasoning on malformed JSON, HTTP 401, timeout, or rejecting fetch with zero secret leakage', async () => {
    const geminiSecret = 'AIzaFakeSecretKey98765';
    const openAiSecret = 'sk-fake-secret-token-12345';
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Invalid JSON / Zod failure
    const invalidJsonFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'not valid json {{{' } }],
        }),
        { status: 200 },
      );
    });
    const resInvalid = await synthesizeGuidanceWithOptionalLlm(
      {
        location: LOCATION_PRESETS[0],
        household: DEMO_PERSONAS[0].profile,
      },
      {
        env: { OPENAI_API_KEY: openAiSecret },
        fetchFn: invalidJsonFetch as unknown as typeof fetch,
      },
    );
    expect(resInvalid.providerMeta.engine).toBe('local-reasoning');

    // 2. Network rejection echoing secret key + HTTP 401
    const leakingRejectFetch = vi.fn(async (url: string | URL) => {
      if (String(url).includes('googleapis')) {
        throw new Error(
          `Network error while calling ?key=${geminiSecret}`,
        );
      }
      return new Response(
        JSON.stringify({ error: `Invalid API key ${openAiSecret}` }),
        { status: 401 },
      );
    });
    const resReject = await generateAssistantReplyWithOptionalLlm(
      {
        question: 'How do I lower indoor PM2.5?',
        location: LOCATION_PRESETS[0],
        household: DEMO_PERSONAS[0].profile,
        activeActionIds: [],
      },
      {
        env: {
          GEMINI_API_KEY: geminiSecret,
          OPENAI_API_KEY: openAiSecret,
        },
        fetchFn: leakingRejectFetch as unknown as typeof fetch,
      },
    );
    expect(resReject.providerMeta.engine).toBe('local-reasoning');
    expect(JSON.stringify(resReject)).not.toContain(geminiSecret);
    expect(JSON.stringify(resReject)).not.toContain(openAiSecret);

    // 3. Timeout abort fallback
    const hangingFetch = vi.fn(
      (_url: string | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
    );
    const resTimeout = await synthesizeGuidanceWithOptionalLlm(
      {
        location: LOCATION_PRESETS[1],
        household: DEMO_PERSONAS[1].profile,
      },
      {
        env: { OPENAI_API_KEY: openAiSecret },
        fetchFn: hangingFetch as unknown as typeof fetch,
        timeoutMs: 25,
      },
    );
    expect(resTimeout.providerMeta.engine).toBe('local-reasoning');
    expect(JSON.stringify(resTimeout)).not.toContain(openAiSecret);

    const loggedText =
      warnSpy.mock.calls.flat().join(' ') + errSpy.mock.calls.flat().join(' ');
    expect(loggedText).not.toContain(geminiSecret);
    expect(loggedText).not.toContain(openAiSecret);
  });
});

describe('Suite 6: Offline AQI Fallback Short-String Collision Guard', () => {
  it('does not falsely match short queries L, la, a, or on to Delhi NCR, Salt Lake City, or London', async () => {
    const offlineFetch = vi.fn(async () => {
      throw new Error('Offline');
    });

    for (const shortCity of ['L', 'la', 'a', 'on']) {
      const res = await lookupCityAqi(shortCity, undefined, undefined, {
        fetchFn: offlineFetch as unknown as typeof fetch,
      });
      expect(res.source).toBe('preset-fallback');
      expect(res.city).toBe(shortCity);
      expect(res.city).not.toBe('Delhi NCR');
      expect(res.city).not.toBe('Salt Lake City');
      expect(res.city).not.toBe('London');
    }

    const delhiRes = await lookupCityAqi('Delhi', undefined, undefined, {
      fetchFn: offlineFetch as unknown as typeof fetch,
    });
    expect(delhiRes.city).toBe('Delhi NCR');
  });
});
