import assert from 'node:assert/strict';

// Enrich fixed existing IDs; foreign quotes cannot enter the CNY-only adapter.
export function applyDelta17Fields(records, evidence) {
  const known = new Map(records.map(record => [record.device.id, record]));
  const ids = evidence.scope.device_ids;
  assert.equal(new Set(ids).size, 17);
  for (const id of ids) assert.ok(known.has(id), `Missing admitted model: ${id}`);
  const metadata = (row, value, note) => ({value, evidenceKind:'summary',
    summaryText:note, note, sourceUrl:row.source ?? row.sources?.[0] ?? row.values?.[0]?.source,
    sourceType:['m.meizu.com','detail.meizu.com'].includes(new URL(row.source ?? row.sources?.[0] ?? row.values?.[0]?.source).hostname) ? 'official' : 'reference', confidence:0.8, verifiedAt:evidence.scope.checked_at});
  for (const row of evidence.launchPrice) {
    const {device, source} = known.get(row.id);
    const config = [device.specs.memory?.value, device.specs.storage?.value].map(value => String(value ?? '').replace(/\s/g,'')).join('+');
    const match = row.values.find(value => value.currency === 'CNY' && value.configuration.replace(/\s/g,'').replace(/^(standard|launch)/,'') === config);
    const quotes = row.values.map(value => `${value.region ?? '中国市场'} ${value.configuration}: ${value.currency} ${value.price}`).join('；');
    const reason = row.status === 'unknown' ? '首发价待核实；同期店铺参考挂价不作为首发价。'
      : match ? `首发价仅对应 ${match.configuration}；${quotes}`
      : `当前 ${config} 配置的人民币首发价待核实；已核实其他地区或配置报价：${quotes}`;
    device.specs.launchPrice = {...metadata(row, match?.price ?? null, reason), priceType:'launch',
      ...(match ? {unit:'CNY',market:'中国大陆',configuration:config,condition:'首发全新'} : {})};
    source.launchPriceEvidence = row;
  }
  for (const row of [...evidence.displayType.map(row => ({...row,field:'displayType'})), ...evidence.otherFields]) {
    assert.ok(ids.includes(row.id) && row.status === 'verified');
    known.get(row.id).device.specs[row.field] = metadata(row, row.value, `${row.model}：${row.value}；按具体型号来源核实。`);
  }
  for (const id of ids) {
    const {device, source} = known.get(id);
    const rows = [...evidence.launchPrice, ...evidence.displayType, ...evidence.otherFields].filter(row => row.id === id);
    source.referenceUrls = [...new Set([...source.referenceUrls, ...rows.flatMap(row => [row.source, ...(row.sources ?? []), ...(row.values ?? []).map(value => value.source)]).filter(Boolean)])];
    source.fieldGaps = source.fieldGaps.filter(gap => device.specs[gap.field]?.value == null);
    source.fieldEvidenceLibraryId = 'libfile_6a91ad6718ec819197db051ad85147d6';
  }
}
