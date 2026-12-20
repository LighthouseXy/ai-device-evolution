import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const projectRoot = process.cwd();
const fixturePath = path.join(projectRoot, "scripts/fixtures/device-advisor-ai-eval.json");
const goldPath = path.join(projectRoot, "scripts/fixtures/decision-core-gold.json");
const evaluationTime = "2026-10-23T00:00:00.000Z";

function parseArgs(argv) {
  const options = { provider: "offline", runs: 1, out: null, limit: null, sample: null };
  for (const arg of argv) {
    if (arg.startsWith("--provider=")) options.provider = arg.slice("--provider=".length);
    else if (arg.startsWith("--runs=")) options.runs = Number(arg.slice("--runs=".length));
    else if (arg.startsWith("--out=")) options.out = arg.slice("--out=".length);
    else if (arg.startsWith("--limit=")) options.limit = Number(arg.slice("--limit=".length));
    else if (arg.startsWith("--sample=")) options.sample = arg.slice("--sample=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.provider === "deepseek") {
    throw new Error("--provider=deepseek is unavailable: no validated decision-core model adapter exists; this evaluator never reads environment secrets or makes provider calls.");
  }
  if (options.provider !== "offline") throw new Error("--provider must be offline");
  if (!Number.isInteger(options.runs) || options.runs < 1) throw new Error("--runs must be a positive integer");
  if (options.limit !== null && (!Number.isInteger(options.limit) || options.limit < 1)) throw new Error("--limit must be a positive integer");
  if (options.sample === "") throw new Error("--sample must not be empty");
  return options;
}

function summaryFor(results) {
  const latencies = results.map(item => item.latencyMs).sort((a, b) => a - b);
  const average = values => values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1)) : null;
  const percentile = p => latencies.length ? Number(latencies[Math.min(latencies.length - 1, Math.ceil(p * latencies.length) - 1)].toFixed(1)) : null;
  const missing = new Map();
  for (const result of results) for (const key of result.missingFields) missing.set(key, (missing.get(key) ?? 0) + 1);
  return {
    total: results.length,
    source: { ai: 0, rules: results.length, error: 0 },
    partialRepair: 0,
    finalFallback: 0,
    noMatchEmptyAi: 0,
    averageConfidence: null,
    averageLatencyMs: average(latencies),
    latencyP50Ms: percentile(0.5),
    latencyP95Ms: percentile(0.95),
    averageInitialLatencyMs: null,
    averageRetryLatencyMs: null,
    retryUsed: 0,
    retryRate: results.length ? 0 : null,
    retryReasons: {},
    missingFieldsTopN: Object.fromEntries([...missing.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10)),
  };
}

function validateBindings(decision) {
  const errors = [];
  const variants = new Map(decision.variants.map(variant => [variant.id, variant]));
  const claims = new Map(decision.claims.map(claim => [claim.id, claim]));
  const sources = new Map(decision.sources.map(source => [source.id, source]));
  const offers = new Map(decision.offers.map(offer => [offer.id, offer]));
  for (const row of decision.recommendations) {
    const variant = variants.get(row.variantId);
    if (!variant || variant.deviceId !== row.deviceId) errors.push(`variant_mismatch:${row.deviceId}`);
    if (!Array.isArray(row.claimIds) || row.claimIds.some(id => {
      const claim = claims.get(id);
      return !claim || !variant?.legacyIds.includes(claim.rawDeviceId)
        || (claim.subject.type === "variant" && claim.subject.id !== row.variantId)
        || (claim.subject.type === "device" && claim.subject.id !== row.deviceId);
    })) errors.push(`claim_scope_mismatch:${row.deviceId}`);
    for (const id of row.claimIds ?? []) {
      const claim = claims.get(id);
      if (claim?.evidenceIds.some(sourceId => !sources.has(sourceId))) errors.push(`missing_claim_source:${id}`);
    }
    if (row.offerId) {
      const offer = offers.get(row.offerId);
      if (!offer || offer.variantId !== row.variantId) errors.push(`invalid_offer_binding:${row.deviceId}`);
      else if (offer.stale && row.constraintResults.find(item => item.key === "budget")?.status === "pass") {
        errors.push(`stale_offer_budget_pass:${row.deviceId}`);
      }
    }
    if (row.constraintResults.some(item => item.status === "fail")) errors.push(`failed_constraint_recommended:${row.deviceId}`);
    for (const constraint of row.constraintResults) {
      if (constraint.claimIds.some(id => !(row.claimIds ?? []).includes(id))) errors.push(`constraint_claim_unbound:${row.deviceId}:${constraint.key}`);
    }
  }
  return errors;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const fixtureBytes = fs.readFileSync(fixturePath);
  const samples = JSON.parse(fixtureBytes.toString("utf8"));
  const fixtureSha256 = createHash("sha256").update(fixtureBytes).digest("hex");
  const gold = JSON.parse(fs.readFileSync(goldPath, "utf8"));
  if (samples.length !== 26 || samples.length !== gold.legacyFixture.caseCount || fixtureSha256 !== gold.legacyFixture.sha256) {
    throw new Error("The original 26-case AI eval fixture changed; refusing to claim compatibility coverage.");
  }
  const selected = options.sample ? samples.filter(sample => sample.id === options.sample) : samples;
  if (!selected.length) throw new Error("Unknown or empty sample selection");
  const chosen = options.limit === null ? selected : selected.slice(0, options.limit);
  const { runDecision } = loadTsModule("@/lib/decision-core");
  const { buildDeviceAdvisorContext } = loadTsModule("@/lib/device-advisor-rules");
  const results = [];
  const baseline = new Map();
  for (const sample of chosen) {
    const legacy = buildDeviceAdvisorContext(sample.input);
    baseline.set(sample.id, [...new Set(legacy.candidateShortlist.map(row => row.deviceId))].slice(0, 12));
  }
  for (const sample of chosen) {
    for (let run = 1; run <= options.runs; run += 1) {
      const start = performance.now();
      const decision = runDecision(sample.input, { now: evaluationTime });
      const latencyMs = Number((performance.now() - start).toFixed(1));
      const validationErrors = validateBindings(decision);
      const recommended = decision.recommendations.map(row => ({
        deviceId: row.deviceId, variantId: row.variantId, offerId: row.offerId ?? null, priceText: row.priceText,
      }));
      const missingFields = [...new Set(decision.recommendations.flatMap(row =>
        row.constraintResults.filter(item => item.status === "unknown").map(item => item.key)))];
      results.push({
        run, id: sample.id, group: sample.group, source: "rules", status: 0, confidence: null,
        latencyMs, partialRepair: false, finalFallback: false, noMatchEmptyAi: false,
        recommendationCount: recommended.length, alternativeCount: 0,
        summary: decision.status, decisionStatus: decision.status, snapshotId: decision.snapshotId,
        evaluationTime, promptCharacters: 0, modelInput: decision.input,
        validationErrors, missingFields, retryUsed: false, retryReason: null,
        initialLatencyMs: null, retryLatencyMs: null,
        stages: { initial: null, retry: null, final: { source: "rules", confidence: null, latencyMs, partialRepair: false, finalFallback: false }, retryUsed: false, retryReason: null, missingFields },
        providerAnswers: [], usage: [], recommendations: recommended,
        baselineTop12: baseline.get(sample.id),
        decisionCoreTop12: [...new Set(decision.candidates.map(row => row.deviceId))].slice(0, 12),
      });
    }
  }
  const groups = [...new Set(chosen.map(sample => sample.group))];
  const byGroup = Object.fromEntries(groups.map(group => [group, summaryFor(results.filter(item => item.group === group))]));
  const bySample = Object.fromEntries(chosen.map(sample => [sample.id, summaryFor(results.filter(item => item.id === sample.id))]));
  const output = {
    metadata: {
      provider: "decision-core-offline", scope: "decision-core-offline", transport: "direct-function", evaluationTime,
      runs: options.runs, sampleCount: chosen.length, totalCalls: results.length,
      externalModelCalls: 0, realModelAccuracyClaim: false,
      preservedLegacyFixture: { path: "scripts/fixtures/device-advisor-ai-eval.json", count: samples.length, sha256: fixtureSha256 },
      generatedAt: new Date().toISOString(),
    },
    summary: summaryFor(results),
    quality: {
      bindingFailures: results.filter(result => result.validationErrors.length).length,
      factualReviewPending: 0,
      flaggedForFactReview: 0,
      averagePromptCharacters: 0,
      usageReportedAttempts: 0,
      totalTokens: null,
      note: "Offline decision-core/domain binding regression only. The 26 preserved inputs have no complete manual relevance labels and do not support real-model accuracy claims; baseline and core rankings are shown for inspection, without quality percentages.",
    },
    byGroup, bySample, runs: results,
  };
  const outputText = `${JSON.stringify(output, null, 2)}\n`;
  console.log(`Device advisor core eval: ${chosen.length} preserved inputs x ${options.runs} offline run(s); external model calls=0`);
  console.log(JSON.stringify(output.summary, null, 2));
  console.log(`Binding failures: ${output.quality.bindingFailures}`);
  if (options.out) {
    const outPath = path.resolve(projectRoot, options.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, outputText);
    console.log(`Wrote result file: ${path.relative(projectRoot, outPath)}`);
  } else process.stdout.write(outputText);
  if (output.quality.bindingFailures) process.exitCode = 1;
}

await main();
