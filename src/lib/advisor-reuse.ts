import { RECOMMENDATION_POLICY_VERSION } from "./recommendation-eligibility";
import { isPriceStale } from "./price-freshness";
import type { DeviceAdvisorInput, DeviceAdvisorOutput } from "./device-advisor-types";

export type LiveSession = { id: string; token: string; revision: number; expiresAt: number };
type Entry = { startedAt: number; scope: string; session: LiveSession; result: DeviceAdvisorOutput; keys: string[] };
const lifetime = 10 * 60_000;

// 保留配置顺序、否定词和具体型号。对象属性的插入顺序不影响匹配。
function requestKey(input: DeviceAdvisorInput) {
  return JSON.stringify({ ...input, intent: input.intent?.trim() || undefined }, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

function fresh({ session, result, startedAt }: Entry, localTime: number) {
  const decision = result.decision;
  if (!decision || decision.trace.policyVersion !== RECOMMENDATION_POLICY_VERSION ||
    decision.trace.agent?.mode === "rules_fallback" || decision.intentRevision !== session.revision ||
    !["completed", "partial"].includes(decision.status) || !decision.recommendations.length) return false;
  // 在服务端评估时间上累计本机请求耗时，包含网络往返，避免设备时钟偏差延长有效期。
  const age = localTime - startedAt;
  const now = Date.parse(decision.evaluatedAt) + age;
  return age >= 0 && age < lifetime && now < session.expiresAt && now < (decision.nextPriceChangeAt ?? Infinity) &&
    decision.offers.every(offer => offer.originalPriceKind === "launch" ||
      offer.stale === isPriceStale(offer.observedAt, offer.originalPriceKind, now));
}

// 每个标签页最多保留三组结果和对应凭据。刷新即释放，凭据只供原任务继续追问。
export function createAdvisorReuse() {
  const entries = new Map<string, Entry>();
  function prune(now: number) {
    for (const [id, entry] of entries) if (!fresh(entry, now)) entries.delete(id);
  }
  return {
    save(scope: string, session: LiveSession, result: DeviceAdvisorOutput, submitted: DeviceAdvisorInput | undefined, startedAt: number) {
      entries.delete(session.id);
      prune(startedAt);
      if (!result.decision) return;
      const keys = [requestKey(result.decision.input)];
      if (submitted) keys.push(requestKey(submitted));
      const entry = { startedAt, scope, session, result, keys };
      if (!fresh(entry, startedAt)) return;
      entries.set(session.id, entry);
      if (entries.size > 3) entries.delete(entries.keys().next().value!);
    },
    find(scope: string, input: DeviceAdvisorInput, now = Date.now()) {
      prune(now);
      const key = requestKey(input);
      const matches = [...entries.values()].reverse().filter(entry => entry.keys.includes(key));
      const match = matches.find(entry => entry.scope === scope) ?? matches[0];
      if (match) return { result: match.result, session: match.scope === scope ? match.session : null };
    },
    forget(id: string) {
      entries.delete(id);
    },
    clear(scope: string) {
      for (const [id, entry] of entries) if (entry.scope === scope) entries.delete(id);
    },
  };
}
