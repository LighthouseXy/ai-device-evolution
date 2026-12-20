// 预算与存储、重量、刷新率等共用数字。识别金额时要求货币、预算上下文或明确的区间。
const amount = String.raw`(?:\d{1,2}(?:\.\d{1,2})?\s*[k千]|[一二两三四五六七八九]千[一二三四五六七八九]?|\d{3,6})(?![\da-z]|\s*(?:[gt]b?\b|mah|hz|mm|毫安|毫米|英寸|年|寸|克|瓦|屏|分辨率))`;
const prefix = String.raw`(?:预算(?:是|为)?|不超过|最多|上限|under|￥|¥|至少|最低)`;
const suffix = String.raw`(?:以内|以下|封顶|预算|以上|起|左右)`;
const range = new RegExp(String.raw`(?<![a-z\d.])(?:预算\s*)?(${amount})\s*元?\s*[-~至到]\s*(${amount})\s*(?:元|块|人民币|以内|预算)?`, "i");
const single = new RegExp(String.raw`(?<![a-z\d.])(${prefix}\s*[:：]?\s*)?(${amount})\s*(元|块)?\s*(${suffix})?`, "ig");

function toYuan(value: string) {
  const digits = "零一二三四五六七八九";
  const [first, , last] = value.replace("两", "二");
  if (digits.includes(first)) return digits.indexOf(first) * 1000 + (last ? digits.indexOf(last) * 100 : 0);
  return /[k千]$/i.test(value) ? Math.round(Number(value.slice(0,-1)) * 1000) : Number(value);
}

export function searchBudget(text: string) {
  const pair = text.match(range);
  if (pair && !(/^20\d\d$/.test(pair[1]) && /^20\d\d$/.test(pair[2]))) {
    const min = toYuan(pair[1]), max = toYuan(pair[2]);
    if (min < max) return { budgetMin: min, budgetMax: max, terms: [pair[0]] };
  }
  let budgetMin: number | undefined;
  let budgetMax: number | undefined;
  const terms: string[] = [];
  for (const [term, start, value, currency, end] of text.matchAll(single)) {
    if (!start && !currency && !end) continue;
    const amount = toYuan(value);
    if (amount <= 0) continue;
    if (/以上|起|最低|至少/.test(term)) budgetMin ??= amount;
    else budgetMax ??= amount;
    terms.push(term);
  }
  return { budgetMin, budgetMax, terms };
}
