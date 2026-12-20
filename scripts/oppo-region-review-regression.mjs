import assert from "node:assert/strict";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { applyReviewedOppoImageRegion, replayOppoRegionProposal } from "./lib/oppo-region-review.mjs";

const readJson = path => JSON.parse(fs.readFileSync(path, "utf8"));
const readText = path => fs.readFileSync(path, "utf8");
const digest = text => createHash("sha256").update(text).digest("hex");
const gallery = readJson("src/data/device-image-galleries.json");
const existingRegionFixture = readJson("scripts/fixtures/reviewed-image-regions.json");
assert.equal(existingRegionFixture.reviews.filter(p => p.proofType !== "oppo_cn_reviewed_asset").length, 151);
const stages = [
  { dir: "docs/research/oppo-region-stage4-20261019", ready: 36, held: 5 },
  { dir: "docs/research/oppo-region-stage5-20261019", ready: 5, held: 2 }
].map(stage => ({ ...stage, data: readJson(`${stage.dir}/proposed-region-reviews.json`) }));
const proposals = stages.flatMap(stage => stage.data.proposals);
assert.equal(proposals.length, 41);
assert.equal(stages[0].data.proposals.length, 36);
assert.equal(stages[1].data.proposals.length, 5);
assert.equal(stages[0].data.heldRows.length, 5);
assert.equal(stages[1].data.heldRows.length, 2);
assert.equal(new Set(proposals.map(row => `${row.target.actualModelId}\0${row.target.color}`)).size, proposals.length);

const readEvidence = path => readText(path);
let stage4Count = 0, stage5Count = 0;
for (const stage of stages) {
  for (const [path, entry] of Object.entries(stage.data.evidenceFileManifest)) {
    const bytes = fs.readFileSync(path);
    assert.equal(bytes.length, entry.bytes, `${path}: evidence byte length`);
    assert.equal(digest(bytes), entry.sha256, `${path}: evidence SHA-256`);
  }
  for (const proposal of stage.data.proposals) {
    const { actualModelId, color } = proposal.target;
    const colors = gallery[actualModelId]?.colors.filter(row => row.name === color) ?? [];
    assert.equal(colors.length, 1, `${actualModelId}/${color}: current gallery color`);
    const image = proposal.oldImage;
    assert.equal(colors[0].image.region, "cn");
    assert.ok(replayOppoRegionProposal(image, actualModelId, color, proposal, readEvidence));
    assert.equal(image.sourceSnapshotHash, proposal.originalImageSource.sourceSnapshotHash);
    const changed = applyReviewedOppoImageRegion(image, actualModelId, color, [proposal], readEvidence);
    assert.equal(changed.url, image.url);
    assert.equal(changed.sourceUrl, image.sourceUrl);
    assert.equal(changed.sourceSnapshotHash, image.sourceSnapshotHash);
    assert.equal(changed.licenseStatus, image.licenseStatus);
    assert.equal(changed.viewScope, image.viewScope);
    assert.equal(changed.region, "cn");
    assert.ok(changed.regionEvidence.sourceSnapshotHash !== image.sourceSnapshotHash, "new proof hash remains separate from original image source hash");
    assert.ok(changed.regionEvidence.proofType);
    if (proposal.proofChain.shop) stage4Count++; else stage5Count++;

    assert.equal(replayOppoRegionProposal(image, "wrong-model", color, proposal, readEvidence), false);
    assert.equal(replayOppoRegionProposal(image, actualModelId, "wrong-color", proposal, readEvidence), false);
    const wrongImage = { ...image, url: "https://wrong.invalid/image.png" };
    assert.equal(applyReviewedOppoImageRegion(wrongImage, actualModelId, color, [proposal], readEvidence), wrongImage);
    const wrongSource = { ...image, sourceSnapshotHash: "0".repeat(64) };
    assert.equal(applyReviewedOppoImageRegion(wrongSource, actualModelId, color, [proposal], readEvidence), wrongSource);
    assert.throws(() => replayOppoRegionProposal(image, actualModelId, color,
      { ...proposal, target: { ...proposal.target, region: "global" } }, readEvidence));
  }
}
assert.equal(stage4Count, 36);
assert.equal(stage5Count, 5);

const stage4Sample = stages[0].data.proposals.find(row => row.proofChain.shop);
const badSku = structuredClone(stage4Sample);
badSku.proofChain.shop.matchingNonSatelliteSkuItems[0].skuId = "0";
assert.throws(() => replayOppoRegionProposal(gallery[badSku.target.actualModelId].colors.find(row => row.name === badSku.target.color).image,
  badSku.target.actualModelId, badSku.target.color, badSku, readEvidence), /SKU matrix missing/);
const badShopHash = structuredClone(stage4Sample);
badShopHash.proofChain.shop.sha256 = "0".repeat(64);
assert.throws(() => replayOppoRegionProposal(gallery[badShopHash.target.actualModelId].colors.find(row => row.name === badShopHash.target.color).image,
  badShopHash.target.actualModelId, badShopHash.target.color, badShopHash, readEvidence), /SHA-256 mismatch/);
const tabletSample = stages[0].data.proposals.find(row => row.proofChain.marketProofs.some(proof => proof.proofType === "explicit_china_country_selector_and_named_official_catalog_sku_join"));
const badMarket = structuredClone(tabletSample);
badMarket.proofChain.marketProofs[0].url = "https://www.oppo.com/global/tablets/";
assert.throws(() => replayOppoRegionProposal(gallery[badMarket.target.actualModelId].colors.find(row => row.name === badMarket.target.color).image,
  badMarket.target.actualModelId, badMarket.target.color, badMarket, readEvidence));
const stage5Sample = stages[1].data.proposals[0];
const badColorControl = structuredClone(stage5Sample);
badColorControl.proofChain.officialOverview.namedControlAnchors[0] = badColorControl.proofChain.officialOverview.namedControlAnchors[0].replace(
  `data-gtm-label="${badColorControl.target.color}"`, 'data-gtm-label="wrong color"');
assert.throws(() => replayOppoRegionProposal(gallery[badColorControl.target.actualModelId].colors.find(row => row.name === badColorControl.target.color).image,
  badColorControl.target.actualModelId, badColorControl.target.color, badColorControl, readEvidence));

console.log(`OPPO region replay passed: ${stage4Count} stage4 + ${stage5Count} stage5 exact proposals; 7 held rows; native shop parser/SKU or China catalog/spec chain; source hashes, wrong model/color/market/SKU/hash negatives`);
