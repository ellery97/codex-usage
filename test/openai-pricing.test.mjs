import assert from "node:assert/strict";
import test from "node:test";
import {
  assumedPriceForModel,
  costStatsForUsage,
  estimateAssumedUsageCostUsd,
  estimateUsageCostDetails,
  estimateUsageCostUsd,
  priceForModel,
  pricingCatalogSnapshot,
  pricingMetadata,
} from "../bin/openai-pricing.mjs";
import { mergePricingCatalogs, PricingCatalog } from "../bin/pricing-catalog.mjs";

const JULY_9 = Date.parse("2026-07-09T00:00:00.000Z");
const JULY_30 = Date.parse("2026-07-30T00:00:00.000Z");
const SEPTEMBER_3 = Date.parse("2026-09-03T00:00:00.000Z");
const GPT6_PRICES = [
  {
    model: "gpt-6.1-terra", date: "2026-10-26",
    rates: [1, 0.05, 1.25, 5], longRates: [2, 0.1, 2.5, 7.5],
    costs: [0.689499, 0.6895, 1.129002],
  },
  {
    model: "gpt-6-sol", date: "2026-09-22",
    rates: [2, 0.2, 2.5, 10], longRates: [4, 0.4, 5, 15],
    costs: [1.388998, 1.389, 2.278004],
  },
  {
    model: "gpt-6-luna", date: "2026-09-22",
    rates: [0.1, 0.01, 0.125, 0.5], longRates: [0.2, 0.02, 0.25, 0.75],
    costs: [0.0694499, 0.06945, 0.1139002],
  },
  {
    model: "gpt-6.1-sol", date: "2026-09-29",
    rates: [2, 0.1, 2.5, 10], longRates: [4, 0.2, 5, 15],
    costs: [1.378998, 1.379, 2.258004],
  },
  {
    model: "gpt-6.2-astra", date: "2026-11-17",
    rates: [8, 0.4, 10, 40], longRates: [16, 0.8, 20, 60],
    costs: [5.515992, 5.516, 9.032016],
  },
  {
    model: "gpt-6.2-sol", date: "2026-11-17",
    rates: [2, 0.1, 2.5, 10], longRates: [4, 0.2, 5, 15],
    costs: [1.378998, 1.379, 2.258004],
  },
  {
    model: "gpt-6.3-astra", date: "2026-12-11",
    rates: [8, 0.4, 10, 40], longRates: [16, 0.8, 20, 60],
    costs: [5.515992, 5.516, 9.032016],
  },
];

for (const { model, date, rates, longRates, costs } of GPT6_PRICES) {
  test(`prices ${model} from its official launch date`, () => {
    const launch = Date.parse(`${date}T00:00:00.000Z`);
    assert.equal(priceForModel(model, launch - 1), null);
    assert.equal(costStatsForUsage(model, { input_tokens: 1 }, launch - 1).unpriced_requests, 1);
    for (const timestamp of [launch, launch + 1, launch + 24 * 60 * 60 * 1000]) {
      const price = priceForModel(model, timestamp);
      assert.equal(price.versionId, `${model}-${date}`);
      assert.equal(price.provisional, false);
      assert.deepEqual([price.input, price.cachedInput, price.cacheWrite, price.output], rates);
      assert.deepEqual(
        [price.longContext.input, price.longContext.cachedInput, price.longContext.cacheWrite, price.longContext.output],
        longRates,
      );
      assert.equal(price.longContextThresholdTokens, 272_000);
    }
  });

  test(`applies ${model} long-context rates to the full request only above 272K input tokens`, () => {
    for (const [index, input] of [271_999, 272_000, 272_001].entries()) {
      const estimate = estimateUsageCostDetails(model, {
        input_tokens: input,
        cached_input_tokens: 100_000,
        cache_write_input_tokens: 50_000,
        output_tokens: 100_000,
      }, Date.parse(`${date}T00:00:00Z`));
      assert.ok(Math.abs(estimate.costUsd - costs[index]) < 1e-12, `${input}: ${estimate.costUsd}`);
    }
  });
}

test("does not invent generic GPT-6 family aliases", () => {
  const now = Date.parse("2026-12-12T00:00:00Z");
  assert.equal(priceForModel("gpt-6", now), null);
  assert.equal(priceForModel("gpt-6.1", now), null);
  assert.equal(priceForModel("gpt-6.2", now), null);
  assert.equal(priceForModel("gpt-6.3", now), null);
});

test("resolves only the official GPT-5.6 alias to Sol", () => {
  assert.equal(priceForModel("gpt-5.6", JULY_30).model, "gpt-5.6-sol");
  assert.equal(priceForModel("gpt-5.6 (high)", JULY_30), null);
  assert.equal(priceForModel("gpt 5.6", JULY_30), null);
  assert.equal(priceForModel("gpt-5.2", JULY_30).model, "gpt-5.2");
  assert.equal(priceForModel("gpt-5.2-codex", JULY_30).model, "gpt-5.2-codex");
  assert.equal(priceForModel("gpt-5.1-codex-max", JULY_30).model, "gpt-5.1-codex-max");
});

test("selects GPT-5.6 historical prices at the UTC boundary", () => {
  assert.equal(priceForModel("gpt-5.6-luna", JULY_9 - 1), null);
  assert.equal(
    costStatsForUsage("gpt-5.6-luna", { input_tokens: 1, total_tokens: 1 }, JULY_9 - 1)
      .unpriced_requests,
    1,
  );
  assert.equal(priceForModel("gpt-5.6-luna", JULY_9).input, 1);
  assert.equal(priceForModel("gpt-5.6-luna", JULY_30 - 1).output, 6);
  assert.equal(priceForModel("gpt-5.6-luna", JULY_30).input, 0.2);
  assert.equal(priceForModel("gpt-5.6-terra", JULY_30 - 1).input, 2.5);
  assert.equal(priceForModel("gpt-5.6-terra", JULY_30).input, 2);
  assert.equal(priceForModel("gpt-5.6-sol", JULY_30).input, 5);
});

test("an observation matching a past price still takes effect after a newer formal price", () => {
  const model = "gpt-5.6-terra";
  const seed = pricingCatalogSnapshot();
  const [launch] = seed.models[model].versions;
  const effectiveFrom = "2026-08-01T00:00:00.000Z";
  const observed = { ...launch, id: "return-to-launch-price", effectiveFrom, provisional: true };
  const runtime = { schemaVersion: 2, models: { [model]: { versions: [observed] } } };
  const catalog = new PricingCatalog(mergePricingCatalogs(seed, runtime));
  const at = Date.parse(effectiveFrom);
  assert.equal(catalog.priceForModel(model, at - 1).input, 2);
  assert.equal(catalog.priceForModel(model, at).input, 2.5);
  assert.equal(catalog.priceForModel(model, at).provisional, true);
});

test("prices GPT-6 Astra from its launch boundary", () => {
  assert.equal(priceForModel("gpt-6-astra", SEPTEMBER_3 - 1), null);
  const price = priceForModel("gpt-6-astra", SEPTEMBER_3);
  assert.equal(price.input, 10);
  assert.equal(price.cachedInput, 1);
  assert.equal(price.cacheWrite, 12.5);
  assert.equal(price.output, 50);
  assert.equal(price.provisional, false);
});

test("uses GPT-6 Astra long-context rates above 272K input tokens", () => {
  const estimate = estimateUsageCostDetails(
    "gpt-6-astra",
    {
      input_tokens: 300_000,
      cached_input_tokens: 100_000,
      cache_write_input_tokens: 50_000,
      output_tokens: 100_000,
    },
    SEPTEMBER_3,
  );
  assert.equal(estimate.costUsd, 11.95);
});

test("prices cache reads, cache writes, ordinary input, and output separately", () => {
  const usage = {
    input_tokens: 250_000,
    cached_input_tokens: 25_000,
    cache_write_input_tokens: 50_000,
    output_tokens: 100_000,
  };
  const estimate = estimateUsageCostDetails(
    "gpt-5.6-sol",
    usage,
    JULY_30,
  );
  assert.equal(estimate.costUsd, 4.2);
  assert.equal(estimateUsageCostUsd("gpt-5.6-sol", usage, JULY_30), 4.2);
  assert.equal(estimate.versionId, "gpt-5.6-sol-2026-07-09");
  assert.equal(estimate.provisional, false);
});

test("uses version-local long-context rates above 272K input tokens", () => {
  const estimate = estimateUsageCostDetails(
    "gpt-5.6-terra",
    {
      input_tokens: 300_000,
      cached_input_tokens: 100_000,
      cache_write_input_tokens: 50_000,
      output_tokens: 100_000,
    },
    JULY_30,
  );
  assert.equal(estimate.costUsd, 2.69);
});

test("keeps codex-auto-review outside official pricing and changes its assumed route by time", () => {
  assert.equal(priceForModel("codex-auto-review", JULY_30), null);
  assert.equal(assumedPriceForModel("codex-auto-review", Date.parse("2026-04-22T23:59:59Z")), null);
  const launch = assumedPriceForModel("codex-auto-review", Date.parse("2026-04-23T00:00:00Z"));
  assert.equal(launch.assumedModel, "gpt-5.4");
  assert.equal(launch.upperBoundModel, "gpt-5.6-sol");
  assert.match(launch.label, /launch-model/);
  const current = assumedPriceForModel("codex-auto-review", JULY_30);
  assert.equal(current.assumedModel, "gpt-5.6-luna");
  assert.equal(current.evidenceLevel, "openai-community-announcement");
});

test("calculates auto-review assumptions without adding them to official cost", () => {
  const usage = {
    input_tokens: 100_000,
    cached_input_tokens: 0,
    cache_write_input_tokens: 0,
    output_tokens: 10_000,
    total_tokens: 110_000,
  };
  const launchTime = Date.parse("2026-07-22T00:00:00Z");
  const launch = estimateAssumedUsageCostUsd("codex-auto-review", usage, launchTime);
  assert.equal(launch.costUsd, 0.4);
  assert.equal(launch.upperBoundCostUsd, 0.8);
  const current = estimateAssumedUsageCostUsd("codex-auto-review", usage, JULY_30);
  assert.equal(current.costUsd, 0.032);
  assert.equal(current.upperBoundCostUsd, 0.8);

  const stats = costStatsForUsage("codex-auto-review", usage, launchTime);
  assert.equal(stats.estimated_cost_usd, 0);
  assert.equal(stats.assumed_cost_usd, 0.4);
  assert.equal(stats.assumed_requests, 1);
  assert.equal(stats.unpriced_requests, 0);
  assert.equal(stats.assumedRoute.assumedModel, "gpt-5.4");
});

test("reports provisional official price usage separately", () => {
  const stats = costStatsForUsage(
    "gpt-5.4",
    { input_tokens: 100_000, output_tokens: 0, total_tokens: 100_000 },
    Date.parse("2026-05-01T00:00:00Z"),
  );
  assert.equal(stats.estimated_cost_usd, 0.25);
  assert.equal(stats.provisional_priced_requests, 1);
  assert.equal(stats.provisional_priced_total_tokens, 100_000);
  assert.equal(stats.provisional_estimated_cost_usd, 0.25);
  assert.equal(costStatsForUsage("gpt-5.6-sol", { input_tokens: 1 }, JULY_30).provisional_priced_requests, 0);
});

test("exposes event-time pricing metadata and compatibility updatedAt", () => {
  const metadata = pricingMetadata();
  assert.equal(metadata.mode, "event-time");
  assert.equal(metadata.refreshStatus, "cached");
  assert.equal(metadata.updatedAt, metadata.checkedAt.slice(0, 10));
  assert.equal(metadata.latestEffectiveFrom, "2026-12-11T00:00:00.000Z");
  assert.equal(metadata.longContextThresholdTokens, 272_000);
  assert.equal(metadata.assumedModels[0].assumedModel, "gpt-5.6-luna");
  assert.equal(metadata.assumedModels[0].routes.length, 2);
  assert.ok(metadata.provisionalVersionCount > 0);
});
