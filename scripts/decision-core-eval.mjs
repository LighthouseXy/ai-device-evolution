import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const root = process.cwd();
const goldPath = path.join(root, "scripts/fixtures/decision-core-gold.json");
const gold = JSON.parse(fs.readFileSync(goldPath, "utf8"));
const legacyPath = path.join(root, gold.legacyFixture.path);
const legacyBytes = fs.readFileSync(legacyPath);
const legacyFixture = JSON.parse(legacyBytes.toString("utf8"));
const legacySha256 = createHash("sha256").update(legacyBytes).digest("hex");
if (legacyFixture.length !== gold.legacyFixture.caseCount || legacySha256 !== gold.legacyFixture.sha256) {
  throw new Error("The preserved 26-case device-advisor AI eval fixture changed; refusing to report against an unrecorded baseline.");
}

function parseArgs(argv) {
  const options = { out: null };
  for (const arg of argv) {
    if (arg.startsWith("--out=")) options.out = arg.slice("--out=".length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.out === "") throw new Error("--out must include a path");
  return options;
}

const options = parseArgs(process.argv.slice(2));
const { buildDecisionCatalog } = loadTsModule("@/lib/decision-domain");
const { runDecision, assessDecisionConstraints } = loadTsModule("@/lib/decision-core");
const { buildDeviceAdvisorContext } = loadTsModule("@/lib/device-advisor-rules");
const evaluationTime = gold.evaluationTime;
const catalog = buildDecisionCatalog(undefined, evaluationTime);
const topKValues = [1, 3, 12];

function uniqueDeviceIds(rows) {
  const seen = new Set();
  return rows.filter(row => {
    if (seen.has(row.deviceId)) return false;
    seen.add(row.deviceId);
    return true;
  }).map(row => row.deviceId);
}

function recallAtK(rankedIds, relevantIds, k) {
  if (!relevantIds.length) return null;
  const relevant = new Set(relevantIds);
  const hits = new Set(rankedIds.slice(0, k).filter(id => relevant.has(id)));
  return Number((hits.size / relevant.size).toFixed(4));
}

function metricSet(rankedIds, relevantIds) {
  return Object.fromEntries(topKValues.map(k => [`recall@${k}`, recallAtK(rankedIds, relevantIds, k)]));
}

function candidateEvidenceMatch(decision, candidate, evidenceLabel) {
  if (!candidate || !candidate.claimIds.length) return null;
  return decision.claims.find(claim => claim.rawDeviceId === evidenceLabel.deviceId
    && claim.subject.id === candidate.deviceId
    && claim.predicate === evidenceLabel.predicate
    && claim.value !== null
    && String(claim.value).includes(evidenceLabel.valueContains)
    && ["verified", "reported"].includes(claim.status)
    && candidate.claimIds.includes(claim.id)
    && claim.evidenceIds.some(sourceId => decision.sources.some(source => source.id === sourceId && source.sourceUrl === evidenceLabel.sourceUrl))
  ) ?? null;
}

function evidenceMetrics(decision, rankedRows, evidenceLabels, complete) {
  if (!complete || evidenceLabels.length === 0) return null;
  const labeled = evidenceLabels.map(label => {
    const rank = rankedRows.findIndex(row => row.deviceId === label.deviceId);
    const candidate = rank >= 0 ? rankedRows[rank] : null;
    const claim = candidateEvidenceMatch(decision, candidate, label);
    return { ...label, rank: rank >= 0 ? rank + 1 : null, surfaced: Boolean(claim) };
  });
  const idealGain = labeled.length;
  const byK = Object.fromEntries(topKValues.map(k => {
    const found = labeled.filter(item => item.surfaced && item.rank !== null && item.rank <= k);
    const dcg = found.reduce((sum, item) => sum + 1 / Math.log2(item.rank + 1), 0);
    return [k, { recall: Number((found.length / labeled.length).toFixed(4)), ndcg: Number((dcg / idealGain).toFixed(4)) }];
  }));
  return { completeLabels: labeled.length, byK, items: labeled };
}

const evaluatedCases = gold.cases.map(item => {
  if (!item.relevanceLabelsComplete) throw new Error(`Gold case ${item.id} lacks complete relevance labels`);
  const baseline = buildDeviceAdvisorContext(item.input);
  const decision = runDecision(item.input, { now: evaluationTime });
  const coreRows = decision.candidates.filter((row, index, rows) => rows.findIndex(other => other.deviceId === row.deviceId) === index);
  const baselineIds = uniqueDeviceIds(baseline.candidateShortlist);
  const coreIds = coreRows.map(row => row.deviceId);
  return {
    id: item.id,
    group: item.group,
    input: item.input,
    relevanceLabelsComplete: true,
    relevantDeviceIds: item.relevantDeviceIds,
    labelScope: item.labelScope,
    baseline: {
      method: "buildDeviceAdvisorContext",
      candidateCount: baseline.candidateShortlist.length,
      rankedDeviceIds: baselineIds.slice(0, 12),
      recall: metricSet(baselineIds, item.relevantDeviceIds),
      evidenceMetrics: null,
      evidenceMetricsUnavailableReason: "The legacy shortlist does not expose claim-to-source links at the same scope as the decision core."
    },
    decisionCore: {
      snapshotId: decision.snapshotId,
      status: decision.status,
      candidateCount: coreIds.length,
      rankedDeviceIds: coreIds.slice(0, 12),
      recommendations: decision.recommendations.map(row => row.deviceId),
      recall: metricSet(coreIds, item.relevantDeviceIds),
      evidenceMetrics: evidenceMetrics(decision, coreRows, item.evidenceLabels, item.evidenceLabelsComplete),
    },
  };
});

const completeLabelCases = evaluatedCases.filter(item => item.relevanceLabelsComplete);
const aggregateRecall = system => Object.fromEntries(topKValues.map(k => {
  const values = completeLabelCases.map(item => item[system].recall[`recall@${k}`]).filter(value => value !== null);
  return [`recall@${k}`, values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4)) : null];
}));
const evidenceCases = evaluatedCases.filter(item => item.decisionCore.evidenceMetrics);
const aggregateEvidence = Object.fromEntries(topKValues.map(k => {
  const values = evidenceCases.map(item => item.decisionCore.evidenceMetrics.byK[k]);
  return [k, values.length ? {
    recall: Number((values.reduce((sum, value) => sum + value.recall, 0) / values.length).toFixed(4)),
    ndcg: Number((values.reduce((sum, value) => sum + value.ndcg, 0) / values.length).toFixed(4)),
  } : null];
}));

const taskPoolComparisons = gold.taskPoolProbes.map(probe => {
  const baseline = buildDeviceAdvisorContext(probe.input);
  const decision = runDecision(probe.input, { now: evaluationTime });
  const baselineIds = uniqueDeviceIds(baseline.candidateShortlist);
  const coreRows = decision.candidates.filter((row, index, rows) => rows.findIndex(other => other.deviceId === row.deviceId) === index);
  const softwareStatuses = new Set(decision.recommendations
    .flatMap(row => row.constraintResults.filter(item => item.key === "software:Google").map(item => item.status)));
  return {
    id: probe.id,
    group: probe.group,
    input: probe.input,
    baselineTop12: baselineIds.slice(0, 12),
    decisionCoreTop12: coreRows.slice(0, 12).map(row => row.deviceId),
    evidenceSignalInTop12: probe.evidencePredicate
      ? coreRows.slice(0, 12).some(row => row.retrieval.reasons.includes(`${probe.evidencePredicate}:有资料`))
      : null,
    googleCompatibilityStatuses: probe.group === "google" ? [...softwareStatuses].sort() : null,
  };
});
const distinctTaskPools = taskPoolComparisons.filter(item => ["camera", "performance", "battery"].includes(item.group));
let distinctPairs = 0;
for (let left = 0; left < distinctTaskPools.length; left += 1) {
  for (let right = left + 1; right < distinctTaskPools.length; right += 1) {
    if (JSON.stringify(distinctTaskPools[left].decisionCoreTop12) !== JSON.stringify(distinctTaskPools[right].decisionCoreTop12)) distinctPairs += 1;
  }
}

const probeResult = item => {
  const decision = runDecision(item.input, { now: evaluationTime, deviceIds: item.deviceIds });
  const catalog = buildDecisionCatalog(item.deviceIds, evaluationTime);
  const canonicalDevice = catalog.devices.find(device => device.legacyIds.includes(item.deviceIds[0]));
  const variants = catalog.variants.filter(variant => variant.legacyIds.includes(item.deviceIds[0])
    && (!item.expectedVariant || (variant.exactConfiguration?.memory === item.expectedVariant.memory
      && variant.exactConfiguration?.storage === item.expectedVariant.storage)));
  if (item.id === "storage-unresolved-unknown" && canonicalDevice) {
    const observedStatuses = [...new Set(variants.map(variant => assessDecisionConstraints(item.input, canonicalDevice, variant, undefined,
      catalog.claims.filter(claim => variant.legacyIds.includes(claim.rawDeviceId)))
      .find(constraint => constraint.key === item.constraint)?.status).filter(Boolean))].sort();
    const excludedFromAdvice = [decision.candidates, decision.recommendations, decision.alternatives].every(rows => rows.length === 0);
    return { id: item.id, expectedStatus: item.expectedStatus, observedStatuses, passed: excludedFromAdvice && observedStatuses.includes(item.expectedStatus) };
  }
  const variantIds = new Set(variants.map(variant => variant.id));
  const candidateStatuses = decision.candidates.filter(row => row.deviceId === canonicalDevice?.id && variantIds.has(row.variantId))
    .map(row => row.constraintResults.find(result => result.key === item.constraint)?.status).filter(Boolean);
  const excludedStatuses = decision.excluded.filter(row => row.deviceId === canonicalDevice?.id)
    .flatMap(row => row.constraints.filter(result => result.key === item.constraint).map(result => result.status));
  const observedStatuses = [...new Set(candidateStatuses.includes(item.expectedStatus) ? candidateStatuses : excludedStatuses)].sort();
  return { id: item.id, expectedStatus: item.expectedStatus, observedStatuses, passed: observedStatuses.includes(item.expectedStatus) };
};
const safetyResults = gold.safetyCases.map(probeResult);
const constraintResults = gold.constraintCases.map(probeResult);

const report = {
  schemaVersion: 1,
  evaluator: "offline deterministic decision-core retrieval/evidence evaluation",
  scope: "decision-core-offline",
  evaluationTime,
  externalModelCalls: 0,
  realModelAccuracyClaim: false,
  labelPolicy: gold.labelPolicy,
  legacyFixture: {
    path: gold.legacyFixture.path,
    expectedCount: gold.legacyFixture.caseCount,
    actualCount: legacyFixture.length,
    sha256: legacySha256,
    unchanged: true,
  },
  referenceSnapshot: {
    snapshotId: catalog.snapshotId,
    coverage: catalog.coverage,
    sourceCount: catalog.sources.length,
    claimCount: catalog.claims.length,
    offerConditions: Object.fromEntries(["new", "used", "refurbished", "unknown"].map(condition => [condition, catalog.offers.filter(offer => offer.condition === condition).length])),
    freshOfferCountAtEvaluationTime: catalog.coverage.freshOfferCount,
  },
  summary: {
    completeExactIdentityLabelCases: completeLabelCases.length,
    recallAtK: {
      legacyBaseline: aggregateRecall("baseline"),
      decisionCore: aggregateRecall("decisionCore"),
    },
    evidenceCases: evidenceCases.length,
    decisionCoreEvidenceAtK: aggregateEvidence,
    distinctTaskPoolPairsAmongCameraPerformanceBattery: distinctPairs,
    manuallyGroundedConstraintCases: constraintResults.length,
    constraintStatusCounts: Object.fromEntries(["pass", "fail", "unknown"].map(status => [
      status, constraintResults.filter(item => item.expectedStatus === status && item.passed).length,
    ])),
  },
  comparisonLimits: [
    "The three relevance cases are manually grounded exact-name identity labels, not device-quality labels.",
    "Hard-constraint cases are manually grounded examples of individual pass/fail/unknown evidence states; they are regression probes, not broad accuracy estimates.",
    "The original 26 AI evaluation inputs are preserved and counted; they have no manual relevance labels in this fixture, so they do not enter recall metrics.",
    "Evidence recall/nDCG is computed only for manually named device-scoped claim/source pairs. It measures surfaced source links in the core retrieval order, not claim extraction accuracy.",
    "Legacy evidence recall is omitted because buildDeviceAdvisorContext does not expose comparable claim-to-source lineage.",
    "The legacy comparator is the current working-tree buildDeviceAdvisorContext helper, not a separately restored pre-change commit.",
    "The pinned catalog has no refurbished offers and zero fresh current/used offers at this evaluation time; refurbished-positive quality and live-price quality cannot be inferred.",
  ],
  cases: evaluatedCases,
  taskPoolComparisons,
  safetyResults,
  constraintResults,
};

if ([...safetyResults, ...constraintResults].some(result => !result.passed)) {
  const failed = [...safetyResults, ...constraintResults].filter(result => !result.passed);
  throw new Error(`Decision-core probe failed: ${failed.map(result => `${result.id}=${result.observedStatuses.join("/") || "no status"}`).join(", ")}`);
}

const output = `${JSON.stringify(report, null, 2)}\n`;
if (options.out) {
  const outputPath = path.resolve(root, options.out);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, output);
}
process.stdout.write(output);
