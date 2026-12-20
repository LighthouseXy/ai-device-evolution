import fs from 'node:fs';
import crypto from 'node:crypto';
// Offline planning only. A provider bill has not been verified; no settlement or refund API exists.
export const CNY_POLICY = Object.freeze({ currency: 'CNY', cumulativeCapFen: 300, executionEnabled: false });
export function inspectHistoricalReservations(path) {
  const bytes = fs.readFileSync(path);
  const rows = bytes.toString('utf8').trim().split('\n').map(line => JSON.parse(line));
  if (rows[0]?.event !== 'budget' || rows.slice(1).some((r, i) => r.event !== 'reserved' || r.request !== i + 1 || !/^\d+$/.test(r.reservedNanoUsd))) throw new Error('Invalid historical ledger');
  return { sha256: crypto.createHash('sha256').update(bytes).digest('hex'), reservations: rows.slice(1).map(r => ({ request: r.request, reservedNanoUsd: r.reservedNanoUsd, verifiedCnyFen: null, status: 'pending_verification' })) };
}
// All arithmetic is integer fen or smaller. An unverified amount is never zero and is never released.
export function assessCny({ history, additionalReserveMicroFen, capFen = 300 }) {
  if (!Array.isArray(history) || !Number.isSafeInteger(capFen) || capFen < 1 || capFen > CNY_POLICY.cumulativeCapFen || !Number.isSafeInteger(additionalReserveMicroFen) || additionalReserveMicroFen < 0) throw new Error('Invalid budget input');
  const settledRows = history.filter(r => r.status === 'settled_verified' && Number.isSafeInteger(r.verifiedCnyMicroFen) && r.verifiedCnyMicroFen >= 0);
  const reservedRows = history.filter(r => r.status === 'reserved' && Number.isSafeInteger(r.reservedCnyMicroFen) && r.reservedCnyMicroFen >= 0);
  const pendingCount = history.length - settledRows.length - reservedRows.length;
  const settled = settledRows.reduce((sum, r) => sum + BigInt(r.verifiedCnyMicroFen), 0n);
  const reserved = reservedRows.reduce((sum, r) => sum + BigInt(r.reservedCnyMicroFen), 0n);
  const projected = settled + reserved + BigInt(additionalReserveMicroFen), cap = BigInt(capFen) * 1000000n;
  return { currency: 'CNY', capFen, pendingCount, settledMicroFen: settled.toString(), reservedMicroFen: reserved.toString(), additionalReserveMicroFen, projectedMicroFen: projected.toString(), mayReserve: pendingCount === 0 && projected <= cap, executionAllowed: false, reason: pendingCount ? 'historical_amount_unverified' : projected > cap ? 'cumulative_cap_exceeded' : 'real_execution_disabled' };
}

// Offline ledger exercises admission and persists reservations; it never authorizes network calls.
export function createCnyPlanningLedger({ history, ledgerPath, capFen = 300 }) {
  assessCny({ history, additionalReserveMicroFen: 0, capFen });
  const file = fs.openSync(ledgerPath, 'wx', 0o600); let closed = false, failed = false;
  const entries = history.map(r => ({ ...r }));
  const append = row => { fs.writeSync(file, JSON.stringify(row) + '\n'); fs.fsyncSync(file); };
  try { append({ event: 'planning_only', currency: 'CNY', capFen, history, executionAllowed: false }); }
  catch (error) { fs.closeSync(file); throw error; }
  return {
    reserve(microFen) {
      if (closed || failed) throw new Error('Planning ledger unavailable');
      const decision = assessCny({ history: entries, additionalReserveMicroFen: microFen, capFen });
      if (!decision.mayReserve) return decision;
      // A new reservation remains charged on failure/cancellation; there is deliberately no refund method.
      try { append({ event: 'reserved', microFen, cumulativeMicroFen: decision.projectedMicroFen }); }
      catch { failed = true; throw new Error('Planning ledger write failed'); }
      entries.push({ status: 'reserved', reservedCnyMicroFen: microFen });
      return decision;
    },
    close() { if (!closed) { closed = true; fs.closeSync(file); } },
  };
}
