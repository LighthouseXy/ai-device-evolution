import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const scope8 = JSON.parse(fs.readFileSync('docs/research/image-scope8-20261021/application-ledger.json', 'utf8'));
const ledger = JSON.parse(fs.readFileSync('docs/research/image110-20261021/application-ledger.json', 'utf8'));
const overrides = JSON.parse(fs.readFileSync('docs/research/image148-20261021/application-ledger.json', 'utf8'));
const byteCacheLedger = JSON.parse(fs.readFileSync('docs/research/image100-next-20261021/application-ledger.json', 'utf8'));

/** Test-only verification of explicitly registered package bytes; does not expand remote URL trust. */
export function assertValidatedLocalImage(id, image) {
  const scoped = scope8.rows.find(row => row.imageKey === id);
  if (scoped) {
    assert.deepEqual(image, scoped.after);
    assert.ok(scoped.cache.localUrl.startsWith('/images/researched/'));
    assert.equal(createHash('sha256').update(fs.readFileSync('public' + scoped.cache.localUrl)).digest('hex'), scoped.selectedImage.sha256);
    return scoped;
  }
  const row = overrides.rows.find(row => row.imageKey === id && row.action === 'primary_source_override')
    ?? ledger.rows.find(row => row.imageKey === id && row.action === 'primary_source_replacement');
  assert.ok(row, `${id}: no approved local image mapping`);
  assert.deepEqual(image, row.after, `${id}: registered source and usage metadata`);
  const namespace = row.action === 'primary_source_override' ? 'validated148-20261021' : 'validated110-20261021';
  assert.ok(image.url.startsWith(`/images/researched/${namespace}/`));
  const target = path.resolve('public' + image.url);
  assert.ok(target.startsWith(path.resolve(`public/images/researched/${namespace}`) + path.sep));
  assert.equal(createHash('sha256').update(fs.readFileSync(target)).digest('hex'), row.selectedImage.sha256);
  return row;
}

/** Replay the original parser evidence independently of a later approved image disposition. */
export function imageBeforeValidationBatch(id, current) {
  const scoped = scope8.rows.find(row => row.imageKey === id);
  if (scoped) {
    assertValidatedLocalImage(id, current);
    return byteCacheLedger.rows.find(row => row.recordId === id)?.before
      ?? ledger.rows.find(row => row.imageKey === id)?.before
      ?? overrides.rows.find(row => row.imageKey === id)?.before ?? scoped.before;
  }
  const override = overrides.rows.find(row => row.imageKey === id && row.action === 'primary_source_override');
  if (override) {
    assertValidatedLocalImage(id, current);
    return ledger.rows.find(row => row.imageKey === id)?.before ?? override.before;
  }
  const cached = byteCacheLedger.rows.find(row => row.recordId === id);
  if (cached) {
    assert.deepEqual(current, cached.after, `${id}: same-image cache annotations only`);
    assert.equal(createHash('sha256').update(fs.readFileSync('public' + cached.cache.localUrl)).digest('hex'), cached.cache.sha256);
    return cached.before;
  }
  const row = ledger.rows.find(row => row.imageKey === id && row.action !== 'validated_existing_mapping_unchanged');
  if (!row) return current;
  if (row.action === 'primary_source_replacement') assertValidatedLocalImage(id, current);
  else {
    assert.equal(current, undefined, `${id}: series composite removed from exact primary registry`);
    const refs = JSON.parse(fs.readFileSync('src/data/device-reference-display.json', 'utf8'));
    const reference = refs.find(ref => ref.modelId === row.canonicalModelId && ref.scope === 'series-reference' && ref.image.url === row.after.url);
    assert.deepEqual(reference?.image, row.after);
    assert.equal(reference.image.referenceOnly, true);
  }
  return row.before;
}
