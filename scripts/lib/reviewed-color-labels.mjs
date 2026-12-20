import fs from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Label reviews preserve the original source excerpt; they never authorize image adoption.
export function applyReviewedColorLabels(device, source, gallery) {
  const review = source.colorLabelReview;
  if (!review) return gallery;
  assert.equal(review.modelId, device.id);
  assert.ok(review.summaryFile.startsWith("docs/research/") && !review.summaryFile.split("/").includes(".."));
  const bytes = fs.readFileSync(review.summaryFile);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), review.summarySha256);
  const proof = JSON.parse(bytes).find(row => row.modelId === device.id);
  assert.deepEqual(proof?.aliases, review.aliases);
  assert.equal(proof.sourceUrl, review.sourceUrl);
  assert.ok(device.specs.colors.value.includes(proof.oldName) || device.specs.colors.value.includes(proof.newName));
  device.specs.colors = { ...device.specs.colors,
    value: device.specs.colors.value.map(name => review.aliases[name] ?? name),
    labelAliases: review.aliases, labelReviewSourceUrl: review.sourceUrl, note: review.note };
  if (!gallery) return gallery;
  const colors = new Map();
  for (const color of gallery.colors) {
    const name = review.aliases[color.name] ?? color.name, prior = colors.get(name);
    // A source replay may restore an empty old-label placeholder beside its renamed slot.
    if (prior) assert.ok(name === proof.newName && ![prior, color].some(c => c.image || c.views || c.references?.length), "标签别名不得合并有效图片或独立颜色槽");
    else colors.set(name, { ...color, name });
  }
  return { ...gallery, colorAliases: { ...gallery.colorAliases, ...review.aliases }, colors: [...colors.values()] };
}
