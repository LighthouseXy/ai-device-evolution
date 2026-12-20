import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readOppoShopData } from "./android-official-specs.mjs";

const sha256 = value => createHash("sha256").update(value).digest("hex");
const attr = (tag, name) => tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1];
const flattenAttributes = groups => (groups ?? []).flatMap(group => group.attributes ?? []);

function checkHash(source, expected, label) {
  assert.equal(sha256(source), expected, `${label}: evidence SHA-256 mismatch`);
}

function checkShop(image, modelId, color, proposal, readEvidence) {
  const p = proposal.proofChain.shop;
  const html = readEvidence(p.file);
  checkHash(html, p.sha256, "OPPO shop page");
  const data = readOppoShopData(html);
  const decoded = JSON.parse(readEvidence(p.decodedDataFile)).data[0].resData;
  checkHash(readEvidence(p.decodedDataFile), p.decodedDataSha256, "OPPO decoded shop data");
  assert.equal(data.goodsSpuName, decoded.goodsSpuName);
  assert.equal(String(data.goodsSkuId), String(decoded.goodsSkuId));
  assert.equal(data.name, decoded.name);
  assert.deepEqual(data.attributes.skuItems, decoded.attributes.skuItems, "native HTML parser must reproduce the stored raw SKU matrix");
  assert.equal(data.goodsSpuName, p.model);
  assert.equal(String(data.goodsSkuId), String(p.pageSkuId));
  assert.equal(data.name, p.pageSkuName);
  assert.equal(image.sourceUrl, p.url);
  const colorConfig = data.attributes.configs.find(config => config.name === "颜色");
  assert.ok(colorConfig, "shop page must expose its native color matrix");
  const imageOptions = colorConfig.values.filter(value => value.image === image.url);
  assert.ok(imageOptions.length, "current image URL must be present in the native shop color matrix");
  assert.ok(p.exactColorObjects.some(option => option.image === image.url
    && imageOptions.some(value => value.item === option.item)), "the proposal's exact named image must match native shop data");
  const nativeSkuRows = data.attributes.skuItems;
  assert.ok(nativeSkuRows.length, "shop page must expose the SKU matrix");
  for (const expected of p.matchingNonSatelliteSkuItems) {
    assert.ok(nativeSkuRows.some(actual => ["key1", "key2", "key3", "key4", "key5", "skuId"]
      .every(key => String(actual[key] ?? "") === String(expected[key] ?? ""))), `SKU matrix missing ${expected.skuId}`);
  }
  const namedItems = new Set(p.exactColorObjects.map(option => option.item));
  assert.ok(p.matchingNonSatelliteSkuItems.some(row => namedItems.has(row.key1)), "named color must join to a non-satellite SKU");

  const attributes = flattenAttributes(data.baseAttributes);
  const marketProof = proposal.proofChain.marketProofs.find(proof => proof.proofType === "model_specific_telecom_network_licence_and_domestic_operator_specification");
  if (marketProof) {
    assert.equal(marketProof.url, p.url);
    for (const [key, expectedName] of [["modelCodeAttributes", "进网型号"], ["licenceAttributes", "电信设备进网许可证编号"], ["networkAttributes", "运营商网络"]]) {
      const expected = marketProof.anchor[key];
      assert.ok(expected?.length, `missing ${key} evidence`);
      for (const item of expected) {
        const actual = attributes.find(attribute => attribute.name === expectedName);
        assert.ok(actual, `shop page missing ${expectedName}`);
        for (const value of item.value) assert.ok(actual.value.includes(value), `shop page missing ${expectedName}: ${value}`);
      }
    }
  }
  return { shopHtml: html, data };
}

function checkTabletCatalog(proposal, shopData, readEvidence) {
  const proof = proposal.proofChain.marketProofs.find(row => row.proofType === "explicit_china_country_selector_and_named_official_catalog_sku_join");
  assert.ok(proof, "tablet proposal requires an official China catalog join");
  assert.equal(proof.url, "https://www.oppo.com/cn/tablets/");
  const html = readEvidence(proof.file);
  checkHash(html, proof.sha256, "OPPO China catalog");
  const anchor = proof.anchor;
  assert.ok(html.includes(anchor.countryAnchor), "catalog must explicitly identify China (简体中文)");
  assert.ok(html.includes(anchor.productName.trim()), "official China catalog must name the product family");
  const skuId = String(anchor.catalogSkuId);
  const skuLinks = [...html.matchAll(/href=["']([^"']*\/cn\/web\/products\/(\d+)\.html[^"']*)["']/g)]
    .filter(match => match[2] === skuId).map(match => new URL(match[1], "https://www.oppo.com"));
  assert.ok(skuLinks.some(link => link.hostname === "www.opposhop.cn" && link.pathname === `/cn/web/products/${skuId}.html`),
    "China catalog must link to its named product SKU");
  assert.ok(shopData.attributes.skuItems.some(row => String(row.skuId) === skuId), "catalog SKU must join to the parsed official shop SKU matrix");
  for (const joined of anchor.shopSkuItemsExactJoin) {
    assert.ok(shopData.attributes.skuItems.some(row => String(row.skuId) === String(joined.skuId)
      && row.key1 === joined.key1 && row.key2 === joined.key2 && row.key3 === joined.key3), "catalog SKU join differs from the raw shop matrix");
  }
}

function checkFindN2(proposal, readEvidence) {
  const proof = proposal.proofChain.marketProofs[0];
  assert.equal(proof.url, "https://www.oppo.com/cn/smartphones/series-find-n/find-n2/specs/");
  const html = readEvidence(proof.file);
  checkHash(html, proof.sha256, "Find N2 specification");
  assert.ok(html.includes('"languageselectortext":"China(简体中文)"'));
  assert.ok(html.includes("入网型号：PGU110"));
  assert.ok(/云白\s*\|\s*素黑\s*\|\s*松绿/.test(html));
  const fetchProof = proposal.proofChain.marketProofs[1];
  const fetchJson = JSON.parse(readEvidence(fetchProof.file));
  assert.equal(fetchJson.url, proof.url);
  assert.equal(fetchJson.sha256, proof.sha256);
}

function checkStage4(image, modelId, color, proposal, readEvidence) {
  const { shopHtml, data } = checkShop(image, modelId, color, proposal, readEvidence);
  if (modelId === "oppo-find-n2-2022") {
    checkFindN2(proposal, readEvidence);
    return shopHtml;
  }
  for (const proof of proposal.proofChain.marketProofs) {
    if (proof.proofType === "model_specific_telecom_network_licence_and_domestic_operator_specification") {
      assert.equal(proof.sha256, proposal.proofChain.shop.sha256);
      assert.equal(proof.file, proposal.proofChain.shop.file);
    } else if (proof.proofType === "explicit_china_country_selector_and_named_official_catalog_sku_join") {
      checkTabletCatalog(proposal, data, readEvidence);
    } else if (proof.proofType === "country_label_plus_exact_model_code_palette_specification") {
      checkFindN2(proposal, readEvidence);
    } else assert.fail(`unsupported Stage 4 proof type: ${proof.proofType}`);
  }
  return shopHtml;
}

function classIndex(tag, prefix) {
  const classes = attr(tag, "class") ?? "";
  return classes.match(new RegExp(`(?:^|\\s)${prefix}-(\\d+)(?:\\s|$)`))?.[1];
}

function checkStage5(image, proposal, readEvidence) {
  const overview = proposal.proofChain.officialOverview;
  const modelCode = proposal.target.actualModelId === "oppo-find-x8-2024" ? "PKB110"
    : proposal.target.actualModelId === "oppo-find-x8-pro-2024" ? "PKC110" : null;
  assert.ok(modelCode, "unsupported Find X8 model identity");
  assert.match(overview.url, /^https:\/\/www\.oppo\.com\/cn\/smartphones\/series-find-x\/find-x8(?:-pro)?\/$/);
  const html = readEvidence(overview.file);
  checkHash(html, overview.sha256, "Find X8 official overview");
  assert.ok(html.includes(overview.countryAnchor), "overview must explicitly identify China");
  const imageTag = overview.exactAssetAnchor;
  assert.ok(html.includes(imageTag), "exact image tag must be present verbatim in the official source snapshot");
  const imageIndex = classIndex(imageTag, "color-img");
  assert.ok(imageIndex !== undefined, "image must be inside a named color control index");
  const assetPath = attr(imageTag, "data-src-1440");
  assert.ok(assetPath && new URL(assetPath, overview.url).href === image.url, "official image asset must equal the current gallery URL");
  assert.ok(overview.namedControlAnchors.length && overview.namedTextAnchors.length);
  for (const tag of overview.namedControlAnchors) {
    assert.ok(html.includes(tag));
    assert.equal(classIndex(tag, "btn"), imageIndex, "color control must use the image's exact index");
    assert.equal(attr(tag, "data-gtm-label"), proposal.target.color);
  }
  for (const tag of overview.namedTextAnchors) {
    assert.ok(html.includes(tag));
    assert.equal(classIndex(tag, "text"), imageIndex, "visible color label must use the image's exact index");
    assert.ok(tag.includes(proposal.target.color));
  }
  const spec = proposal.proofChain.modelSpecification;
  assert.equal(spec.modelCode, modelCode, "specification model code must match the exact product family");
  assert.equal(spec.url, `${overview.url}specs/`);
  const specHtml = readEvidence(spec.file);
  checkHash(specHtml, spec.sha256, "Find X8 model specification");
  assert.ok(specHtml.includes(spec.modelCode), "official specification must contain the exact model code");
  assert.ok(specHtml.includes(proposal.target.color), "official specification must list the named color");
  return html;
}

export function replayOppoRegionProposal(image, modelId, color, proposal, readEvidence) {
  if (!image || !proposal || proposal.target?.actualModelId !== modelId || proposal.target?.color !== color) return false;
  assert.equal(proposal.target.region, "cn");
  assert.equal(proposal.decision, "propose_region_cn");
  assert.equal(proposal.publishAllowed, false);
  assert.equal(proposal.newImages, 0);
  assert.equal(proposal.newColors, 0);
  assert.equal(proposal.closeIssues, 0);
  const withoutRegion = value => {
    const copy = JSON.parse(JSON.stringify(value));
    delete copy.region;
    delete copy.regionEvidence;
    return copy;
  };
  assert.deepEqual(withoutRegion(image), withoutRegion(proposal.oldImage), "all original properties except reviewed region must be preserved");
  assert.equal(proposal.originalImageSource.sourceURL, image.sourceUrl);
  assert.equal(proposal.originalImageSource.sourceSnapshotHash, image.sourceSnapshotHash);
  assert.equal(proposal.exactBinding.currentImageURL, image.url);
  assert.equal(proposal.exactBinding.galleryModelId, modelId);
  assert.equal(proposal.exactBinding.galleryColor, color);
  assert.notEqual(image.region, "global");
  if (proposal.proofChain.shop) checkStage4(image, modelId, color, proposal, readEvidence);
  else checkStage5(image, proposal, readEvidence);
  return true;
}

export function applyReviewedOppoImageRegion(image, modelId, color, proposals, readEvidence) {
  if (!image) return image;
  const proof = proposals.find(row => row.target?.actualModelId === modelId && row.target?.color === color
    && row.exactBinding?.currentImageURL === image.url && row.originalImageSource?.sourceURL === image.sourceUrl
    && row.originalImageSource?.sourceSnapshotHash === image.sourceSnapshotHash);
  if (!proof) return image;
  assert.ok(replayOppoRegionProposal(image, modelId, color, proof, readEvidence), "proposal target mismatch");
  return { ...image, region: "cn", regionEvidence: {
    sourceUrl: proof.proofChain.officialOverview?.url ?? proof.proofChain.marketProofs[0].url,
    sourceSnapshotHash: proof.proofChain.officialOverview?.sha256 ?? proof.proofChain.marketProofs[0].sha256,
    proofType: proof.proofChain.officialOverview ? "oppo_official_named_asset_model_code"
      : proof.proofChain.marketProofs[0].proofType ?? proof.proofChain.marketEvidence.proofs[0].type,
    additionalSources: proof.proofChain.modelSpecification ? [{ sourceUrl: proof.proofChain.modelSpecification.url,
      sourceSnapshotHash: proof.proofChain.modelSpecification.sha256 }] : proof.proofChain.marketProofs.slice(1).map(row => ({ sourceUrl: row.url, sourceSnapshotHash: row.sha256 }))
  } };
}

export { sha256 as oppoRegionSha256 };
