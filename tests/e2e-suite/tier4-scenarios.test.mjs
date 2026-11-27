import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOC_DELHI_TRAFFIC,
  LOC_SLC_SOLID_FUEL,
  LOC_LONDON_MODERATE,
  LOC_LAHORE_BIOMASS,
  HH_DELHI_ASTHMA,
  HH_SLC_ELDERLY,
  HH_LONDON_SEALED,
  HH_LAHORE_BIOMASS_ZERO,
  cloneFixture,
  uniqueName,
  assertGuidanceContract,
  assertCleanNarrative,
  groupByCategory,
} from './helpers/fixtures.mjs';
import {
  getBaseUrl,
  requestJson,
  requestText,
} from './helpers/httpClient.mjs';
import {
  requireBrowserOrSkip,
  openTrackedPage,
  firstVisible,
  inspectAccessibilityStructure,
} from './helpers/browser.mjs';

describe('Tier 4: Real-World End-to-End Scenarios (6 Opaque-Box Journeys)', () => {
  test('Scenario 1: Delhi roadside family with asthmatic child -> guidance -> What-If -> Q&A -> shareable plan round-trip', async () => {
    const loc = cloneFixture(LOC_DELHI_TRAFFIC);
    const hh = cloneFixture(HH_DELHI_ASTHMA);

    // 1-2. Intake & guidance
    const initRes = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: loc, household: hh, selectedActionIds: [] },
    });
    assert.equal(initRes.status, 200);
    assertGuidanceContract(initRes.body);

    const byCat = groupByCategory(initRes.body.recommendations);
    const selectedActionIds = [
      byCat.get('low_emission_routine')[0].id,
      byCat.get('indoor_air_hack')[0].id,
      byCat.get('sustainable_alternative')[0].id,
    ];

    // 3. Toggle What-If actions
    const updatedRes = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: loc, household: hh, selectedActionIds },
    });
    assert.equal(updatedRes.status, 200);
    assertGuidanceContract(updatedRes.body);
    assert.ok(updatedRes.body.afterSelection.inhaledPm25UgDay < updatedRes.body.baseline.inhaledPm25UgDay);
    assert.ok(updatedRes.body.afterSelection.inhaledReductionPct > 0);
    assert.ok(
      updatedRes.body.afterSelection.avoidedPm25GramsDay > 0 ||
        updatedRes.body.afterSelection.avoidedCo2eKgDay > 0,
    );

    // 4. Ask Assistant follow-up
    const qaRes = await requestJson('/api/assistant', {
      method: 'POST',
      body: {
        question: "How much does shifting my two-wheeler commute and sealing roadside windows cut my child's PM2.5 exposure?",
        location: loc,
        household: hh,
        activeActionIds: selectedActionIds,
      },
    });
    assert.equal(qaRes.status, 200);
    assertCleanNarrative(qaRes.body.answer, 'Scenario 1 answer');
    assert.ok(Array.isArray(qaRes.body.followUpSuggestions) && qaRes.body.followUpSuggestions.length >= 1);

    // 5. Save & reload shareable plan + HTML route
    const planTitle = uniqueName('t4', 'Delhi-Asthma-Family');
    const saveRes = await requestJson('/api/plans', {
      method: 'POST',
      body: {
        title: planTitle,
        location: loc,
        household: hh,
        selectedActionIds,
      },
    });
    assert.equal(saveRes.status, 201);
    assert.ok(saveRes.body.id && saveRes.body.sharePath.includes(saveRes.body.id));

    const getRes = await requestJson(`/api/plans/${saveRes.body.id}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.plan.title, planTitle);
    assert.deepEqual(getRes.body.plan.selectedActionIds, selectedActionIds);

    const htmlRes = await requestText(saveRes.body.sharePath);
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.contentType.toLowerCase().includes('text/html'));
  });

  test('Scenario 2: Salt Lake basin wood-stove household with cardiovascular elderly member + Community Hub scaling', async () => {
    const loc = cloneFixture(LOC_SLC_SOLID_FUEL);
    const hh = cloneFixture(HH_SLC_ELDERLY);

    // 1. Guidance & basin curve
    const guidanceRes = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: loc, household: hh },
    });
    assert.equal(guidanceRes.status, 200);
    assertGuidanceContract(guidanceRes.body);
    assert.ok(guidanceRes.body.hourlyCurve.every((pt) => pt.outdoorPm25 > 0));
    const fullGuidanceText =
      guidanceRes.body.situationBrief.diagnosis +
      ' ' +
      guidanceRes.body.recommendations.map((r) => `${r.title} ${r.summary} ${r.directImpact.causalExplanation}`).join(' ');
    assert.match(fullGuidanceText, /wood|stove|basin|inversion|elderly|cardiovascular|smoke|pm2\.?5/i);

    // 2. Create 2 scaled hubs (50 and 200 households)
    const hub50Name = uniqueName('t4', 'SugarHouse-50');
    const hub200Name = uniqueName('t4', 'SugarHouse-200');
    const [hub50Res, hub200Res] = await Promise.all([
      requestJson('/api/community/hubs', {
        method: 'POST',
        body: {
          name: hub50Name,
          city: loc.city,
          neighborhood: loc.neighborhood,
          householdsParticipating: 50,
          focusTags: ['wood-smoke-curtailment', 'basin-inversion'],
          location: loc,
          selectedPlaybookIds: ['no-burn-alert'],
        },
      }),
      requestJson('/api/community/hubs', {
        method: 'POST',
        body: {
          name: hub200Name,
          city: loc.city,
          neighborhood: loc.neighborhood,
          householdsParticipating: 200,
          focusTags: ['wood-smoke-curtailment', 'basin-inversion'],
          location: loc,
          selectedPlaybookIds: ['no-burn-alert'],
        },
      }),
    ]);

    assert.equal(hub50Res.status, 201);
    assert.equal(hub200Res.status, 201);

    // 3. Verify persistence
    const listRes = await requestJson('/api/community/hubs');
    assert.equal(listRes.status, 200);
    const h50 = listRes.body.hubs.find((h) => h.id === hub50Res.body.hub.id);
    const h200 = listRes.body.hubs.find((h) => h.id === hub200Res.body.hub.id);
    assert.ok(h50 && h200, 'Both Salt Lake hubs must persist in GET /api/community/hubs');
    assert.equal(h50.householdsParticipating, 50);
    assert.equal(h200.householdsParticipating, 200);
  });

  test('Scenario 3: London sealed apartment couple -> /api/aqi/lookup -> guidance -> shareable plan round-trip', async () => {
    // 1. AQI Lookup
    const lookupRes = await requestJson('/api/aqi/lookup?city=London');
    assert.equal(lookupRes.status, 200);
    assert.ok(['live', 'preset-fallback'].includes(lookupRes.body.source));
    assert.match(lookupRes.body.city, /london/i);
    assert.ok(Number.isFinite(lookupRes.body.pm25) && lookupRes.body.pm25 > 0);
    assert.ok(Number.isFinite(lookupRes.body.aqi) && lookupRes.body.aqi > 0);
    assertCleanNarrative(lookupRes.body.note, 'London lookup note');

    // 2. Feed AQI into guidance
    const londonLoc = {
      ...cloneFixture(LOC_LONDON_MODERATE),
      pm25: lookupRes.body.pm25,
      aqi: lookupRes.body.aqi,
      tempC: lookupRes.body.tempC ?? LOC_LONDON_MODERATE.tempC,
      humidityPct: lookupRes.body.humidityPct ?? LOC_LONDON_MODERATE.humidityPct,
      sourceProvenance: lookupRes.body.source === 'live' ? 'live' : 'curated',
    };
    const hh = cloneFixture(HH_LONDON_SEALED);

    const guidanceRes = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: londonLoc, household: hh },
    });
    assert.equal(guidanceRes.status, 200);
    assertGuidanceContract(guidanceRes.body);

    // 3. Save top 2 actions & round-trip
    const topTwoIds = guidanceRes.body.recommendations.slice(0, 2).map((r) => r.id);
    const planTitle = uniqueName('t4', 'London-Apartment');
    const saveRes = await requestJson('/api/plans', {
      method: 'POST',
      body: {
        title: planTitle,
        location: londonLoc,
        household: hh,
        selectedActionIds: topTwoIds,
      },
    });
    assert.equal(saveRes.status, 201);
    assert.ok(saveRes.body.sharePath.includes(saveRes.body.id));

    const fetchRes = await requestJson(`/api/plans/${saveRes.body.id}`);
    assert.equal(fetchRes.status, 200);
    assert.equal(fetchRes.body.plan.location.pm25, londonLoc.pm25);
    assert.equal(fetchRes.body.plan.location.aqi, londonLoc.aqi);
    assert.deepEqual(fetchRes.body.plan.household.commuteMode, hh.commuteMode);
    assert.deepEqual(fetchRes.body.plan.selectedActionIds, topTwoIds);
  });

  test('Scenario 4: Lahore severe biomass/haze multi-generational household with zero_cost budget & Q&A', async () => {
    const loc = cloneFixture(LOC_LAHORE_BIOMASS);
    const hh = cloneFixture(HH_LAHORE_BIOMASS_ZERO);

    const guidanceRes = await requestJson('/api/guidance', {
      method: 'POST',
      body: { location: loc, household: hh },
    });
    assert.equal(guidanceRes.status, 200);
    assertGuidanceContract(guidanceRes.body);

    for (const rec of guidanceRes.body.recommendations) {
      assert.equal(
        rec.costTier,
        'zero_cost',
        `Expected all recommendations for zero_cost budget to have costTier='zero_cost', got '${rec.costTier}' on ${rec.id}`,
      );
      assert.ok(rec.steps.length >= 1);
      assertCleanNarrative(rec.directImpact.causalExplanation, `causalExplanation:${rec.id}`);
    }

    const qaRes = await requestJson('/api/assistant', {
      method: 'POST',
      body: {
        question: 'We cook with biomass and have zero budget for purifiers — what zero-cost steps protect our kids and elders tonight?',
        location: loc,
        household: hh,
        activeActionIds: guidanceRes.body.selectedActionIds,
      },
    });
    assert.equal(qaRes.status, 200);
    assertCleanNarrative(qaRes.body.answer, 'Scenario 4 answer');
    assert.match(qaRes.body.answer, /zero|free|no[- ]cost|ventilat|cook|biomass|smoke|child|elder|exposure/i);
    assert.ok(Array.isArray(qaRes.body.followUpSuggestions) && qaRes.body.followUpSuggestions.length >= 1);
  });

  test('Scenario 5: Real-Browser Desktop (1440x900) full end-to-end journey', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
    const hubName = uniqueName('t4', 'Desktop-Circle');
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();

      // Landmarks, skip link, and no overflow
      const a11y = await inspectAccessibilityStructure(tracked.page);
      assert.ok(a11y.hasHeader, 'Expected <header> landmark');
      assert.ok(a11y.hasMain, 'Expected <main> landmark');
      assert.ok(a11y.skipLinks.length >= 1, 'Expected skip link');
      await tracked.assertNoHorizontalOverflow('Desktop initial load');

      // Switch between 2 contrasting personas
      const personaButtons = tracked.page.locator('button').filter({
        hasText: /Delhi|Salt Lake|London|Beijing|Lahore|Persona|Family|Apartment|Commuter/i,
      });
      if ((await personaButtons.count()) >= 2) {
        await personaButtons.nth(0).click();
        await tracked.page.waitForTimeout(350);
        const state1 = await tracked.page.locator('main').innerText();
        await personaButtons.nth(1).click();
        await tracked.page.waitForTimeout(350);
        const state2 = await tracked.page.locator('main').innerText();
        assert.notEqual(state1, state2, 'Expected persona switch to change guidance metrics & narrative');
      }

      // Check all 3 recommendation categories render visibly
      const tabs = tracked.page.locator('[role="tab"]');
      const tabCount = await tabs.count();
      if (tabCount >= 3) {
        for (let i = 0; i < 3; i++) {
          await tabs.nth(i).click();
          await tracked.page.waitForTimeout(150);
        }
        await tabs.nth(0).click();
      } else {
        const txt = await tracked.page.locator('main').innerText();
        assert.match(txt, /routine/i);
        assert.match(txt, /indoor/i);
        assert.match(txt, /alternative/i);
      }

      // Toggle a What-If recommendation action
      const toggle = await firstVisible(tracked.page, [
        tracked.page.locator('[role="tabpanel"] input[type="checkbox"]'),
        tracked.page.locator('[role="tabpanel"] button[aria-pressed]'),
        tracked.page.locator('button[aria-pressed]'),
        tracked.page.locator('[role="switch"]'),
      ]);
      assert.ok(toggle, 'Expected What-If action toggle');
      const beforeToggle = await tracked.page.locator('main').innerText();
      await toggle.click();
      await tracked.page.waitForTimeout(400);
      const afterToggle = await tracked.page.locator('main').innerText();
      assert.notEqual(afterToggle, beforeToggle, 'Expected impact comparison banner to update on What-If toggle');

      // Open Assistant drawer and ask a question
      const assistantBtn = await firstVisible(tracked.page, [
        tracked.page.getByRole('button', { name: /ask.*assistant|assistant/i }),
      ]);
      if (assistantBtn) await assistantBtn.click();

      const qInput = await firstVisible(tracked.page, [
        tracked.page.getByLabel(/ask|question|message|prompt/i),
        tracked.page.locator('textarea'),
        tracked.page.locator('input[placeholder*="ask" i], input[placeholder*="question" i]'),
      ]);
      if (qInput) {
        await qInput.fill('What is our biggest indoor PM2.5 reduction lever tonight?');
        const sendBtn = await firstVisible(tracked.page, [
          tracked.page.getByRole('button', { name: /send|ask|submit/i }),
        ]);
        if (sendBtn) await sendBtn.click();
        await tracked.page.waitForFunction(
          () => Array.from(document.querySelectorAll('[aria-live]')).some((el) => (el.textContent || '').trim().length > 25),
          { timeout: 10000 },
        );
      }

      const closeAssistant = await firstVisible(tracked.page, [
        tracked.page.getByRole('button', { name: /close|dismiss/i }),
      ], 1000);
      if (closeAssistant) await closeAssistant.click();

      // Navigate to Community Hub & create hub
      const commBtn = await firstVisible(tracked.page, [
        tracked.page.getByRole('button', { name: /community|hub/i }),
        tracked.page.getByRole('link', { name: /community|hub/i }),
      ]);
      assert.ok(commBtn, 'Expected Community Hub nav button');
      await commBtn.click();
      await tracked.page.waitForTimeout(300);

      const hubNameInput = await firstVisible(tracked.page, [
        tracked.page.getByLabel(/hub name|circle name|name/i),
        tracked.page.locator('input[name*="name" i]'),
      ]);
      if (hubNameInput) {
        await hubNameInput.fill(hubName);
        const cityIn = await firstVisible(tracked.page, [tracked.page.getByLabel(/city/i)], 1000);
        if (cityIn) await cityIn.fill('Delhi NCR');
        const neighIn = await firstVisible(tracked.page, [tracked.page.getByLabel(/neighborhood|district/i)], 1000);
        if (neighIn) await neighIn.fill('Okhla');
        const submitHub = await firstVisible(tracked.page, [
          tracked.page.getByRole('button', { name: /create hub|create.*circle|add hub|launch hub|submit/i }),
        ]);
        if (submitHub) {
          await submitHub.click();
          await tracked.page.getByText(hubName).waitFor({ state: 'visible', timeout: 8000 });
        }
      }

      // Open Share Plan modal, capture URL, and hydrate in clean navigation
      const shareBtn = await firstVisible(tracked.page, [
        tracked.page.getByRole('button', { name: /share/i }),
      ]);
      assert.ok(shareBtn, 'Expected Share Plan button');
      await shareBtn.click();

      const modal = await firstVisible(tracked.page, [
        tracked.page.getByRole('dialog'),
        tracked.page.locator('[aria-modal="true"]'),
      ]);
      assert.ok(modal, 'Expected Share Plan dialog');

      // If modal has a "Create / Generate / Save Short Link" button, trigger it
      const saveShareBtn = await firstVisible(tracked.page, [
        modal.getByRole('button', { name: /save.*link|create.*link|generate.*link|short.*link|save plan/i }),
      ], 1500);
      if (saveShareBtn) {
        await saveShareBtn.click();
        await tracked.page.waitForTimeout(500);
      }

      const shortLinkInput = modal.getByLabel('Generated short plan URL');
      if ((await shortLinkInput.count()) > 0) {
        const shortUrl = await shortLinkInput.inputValue();
        assert.match(shortUrl, /\/plan\/[A-Za-z0-9_-]+/);
        const shortPage = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
        try {
          await shortPage.page.goto(shortUrl, { waitUntil: 'networkidle' });
          await shortPage.waitForAppReady();
          const rootLength = await shortPage.page.evaluate(
            () => (document.getElementById('root')?.innerHTML || '').length,
          );
          assert.ok(rootLength > 100, `Expected non-empty #root on direct /plan/:id navigation, got length=${rootLength}`);
          await shortPage.page.waitForFunction(
            () => /Loaded shared plan:/i.test(document.body.innerText || ''),
            { timeout: 10000 },
          );
          await shortPage.assertNoHorizontalOverflow('Hydrated short /plan/:id link');
          shortPage.assertCleanTelemetry('Scenario 5 hydrated /plan/:id short link');
        } finally {
          await shortPage.close();
        }
      }

      const shareUrl = await modal.evaluate((el) => {
        const text = el.innerText || '';
        const inputs = Array.from(el.querySelectorAll('input, textarea')).map((i) => i.value || '');
        const links = Array.from(el.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') || '');
        const all = [text, ...inputs, ...links].join('\n');
        const match = all.match(/https?:\/\/[^\s"'<>]+|\/plan\/[A-Za-z0-9_-]+|\?plan=[A-Za-z0-9_-]+/);
        return match ? match[0] : null;
      });

      if (shareUrl) {
        const targetUrl = shareUrl.startsWith('http')
          ? shareUrl
          : `${getBaseUrl()}${shareUrl.startsWith('/') ? '' : '/'}${shareUrl}`;
        const freshPage = await openTrackedPage(handle.browser, { viewport: { width: 1440, height: 900 } });
        try {
          await freshPage.page.goto(targetUrl, { waitUntil: 'networkidle' });
          await freshPage.waitForAppReady();
          await freshPage.assertNoHorizontalOverflow('Hydrated share link');
          freshPage.assertCleanTelemetry('Scenario 5 hydrated share link');
        } finally {
          await freshPage.close();
        }
      }

      await tracked.assertNoHorizontalOverflow('Desktop end of Scenario 5');
      tracked.assertCleanTelemetry('Scenario 5');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });

  test('Scenario 6: Real-Browser Mobile (390x844) responsive layout & overflow journey', async (t) => {
    const handle = await requireBrowserOrSkip(t);
    if (!handle) return;

    const tracked = await openTrackedPage(handle.browser, { viewport: { width: 390, height: 844 } });
    try {
      await tracked.page.goto(getBaseUrl(), { waitUntil: 'networkidle' });
      await tracked.waitForAppReady();
      await tracked.assertNoHorizontalOverflow('Mobile 390x844 workspace');

      // Check bounding boxes within viewport width for primary content
      const layoutCheck = await tracked.page.evaluate(() => {
        const main = document.querySelector('main');
        if (!main) return { ok: false, reason: 'missing main' };
        const mainRect = main.getBoundingClientRect();
        const heading = main.querySelector('h1, h2');
        const headingRect = heading ? heading.getBoundingClientRect() : null;
        return {
          ok: mainRect.width > 0 && mainRect.height > 0 && (!headingRect || headingRect.right <= window.innerWidth + 1),
          mainWidth: mainRect.width,
          innerWidth: window.innerWidth,
        };
      });
      assert.ok(layoutCheck.ok, `Mobile layout geometry invalid: ${JSON.stringify(layoutCheck)}`);

      // Cycle category tabs if tabbed UI
      const tabs = tracked.page.locator('[role="tab"]');
      const tabCount = await tabs.count();
      for (let i = 0; i < Math.min(3, tabCount); i++) {
        await tabs.nth(i).click();
        await tracked.page.waitForTimeout(150);
        await tracked.assertNoHorizontalOverflow(`Mobile tab ${i}`);
      }

      // Navigate to Community Hub view on Mobile
      const commBtn = await firstVisible(tracked.page, [
        tracked.page.getByRole('button', { name: /community|hub/i }),
        tracked.page.getByRole('link', { name: /community|hub/i }),
      ]);
      assert.ok(commBtn, 'Expected Community Hub navigation on mobile');
      await commBtn.click();
      await tracked.page.waitForTimeout(300);
      await tracked.assertNoHorizontalOverflow('Mobile 390x844 Community Hub');

      tracked.assertCleanTelemetry('Scenario 6');
    } finally {
      await tracked.close();
      await handle.cleanup();
    }
  });
});
