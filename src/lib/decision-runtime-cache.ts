import "server-only";
import { getCache } from "@vercel/functions";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const cache = getCache({ namespace: "device-decisions-v1" });
const cacheKey = (id: string) => (process.env.VERCEL_DEPLOYMENT_ID ?? "local") + "/" + id;

export function decisionCacheEnabled() {
  return process.env.VERCEL === "1" && !process.env.DECISION_SESSION_STORE_DIR;
}

// 会话令牌由服务端生成，32 字节随机密钥只由当前页面持有。缓存只接收密文。
export async function storeDecision(id: string, token: string, json: string, expiresAt: number) {
  const key = cacheKey(id);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(token, "base64url"), iv);
  cipher.setAAD(Buffer.from(key));
  const ciphertext = Buffer.concat([cipher.update(await compress(json, { level: 1 })), cipher.final()]);
  const ttl = Math.ceil((expiresAt - Date.now()) / 1000);
  if (ttl <= 0) return false;
  const value = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
  if (value.length >= 2_000_000) return false;
  await cache.set(key, value, { ttl, name: "device-decision" });
  return true;
}

export async function loadDecision(id: string, token: string, maxBytes: number): Promise<unknown> {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token)) return null;
  const key = cacheKey(id);
  const value = await cache.get(key);
  if (typeof value !== "string" || value.length > maxBytes * 2) return null;
  try {
    const data = Buffer.from(value, "base64");
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(token, "base64url"), data.subarray(0, 12));
    decipher.setAAD(Buffer.from(key));
    decipher.setAuthTag(data.subarray(12, 28));
    const compressed = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
    const plain = await decompress(compressed, { maxOutputLength: maxBytes });
    return JSON.parse(plain.toString("utf8"));
  } catch {
    return null;
  }
}
