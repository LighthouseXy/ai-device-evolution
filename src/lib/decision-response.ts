import "server-only";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { NextResponse } from "next/server";

// 同一部署中的会话始终只在对应区域的私有缓存中读写。
export function decisionRegion() {
  const region = process.env.VERCEL_REGION;
  return region && /^[a-z]{3}\d+$/.test(region) ? region : "local";
}

function encoding(request: Request) {
  const accepted = new Map<string, number>();
  for (const item of (request.headers.get("accept-encoding") ?? "").split(",")) {
    const match = item.trim().toLowerCase().match(/^(br|gzip|identity)(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/);
    if (match) accepted.set(match[1], Number(match[2] ?? 1));
  }
  const br = accepted.get("br") ?? 0, gzip = accepted.get("gzip") ?? 0;
  if (Math.max(br, gzip) <= 0 || (accepted.get("identity") ?? 0) > Math.max(br, gzip)) return;
  return br >= gzip ? "br" : "gzip";
}

// 创建会话的 201 响应在部分节点按原文传输。只对顾问页面的较大结果主动压缩。
export function createdDecisionResponse(request: Request, payload: unknown) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store",
    "Vary": "Accept-Encoding, X-Decision-View",
  });
  const json = JSON.stringify(payload);
  const codec = request.headers.get("X-Decision-View") === "advisor" && json.length >= 4096 ? encoding(request) : undefined;
  if (!codec) return new NextResponse(json, { status:201, headers });
  const bytes = codec === "br"
    ? brotliCompressSync(json, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } })
    : gzipSync(json, { level: 4 });
  headers.set("Content-Encoding", codec);
  headers.set("Cache-Control", "private, no-store, no-transform");
  return new NextResponse(new Uint8Array(bytes), { status:201, headers });
}
