import cached from "@/data/device-image-byte-cache.json";

type ImageIdentity = { url: string; modelName?: string; sourceUrl?: string };
const key = (image: ImageIdentity) => JSON.stringify([image.modelName, image.sourceUrl, image.url]);
const urls = process.env.NODE_ENV === "production" ? undefined : new Map(cached.map(row => [key({ modelName: row.modelName, sourceUrl: row.sourceUrl, url: row.originalUrl }), row.localUrl]));

/** Read the verified bytes of the same image; source identity and image selection stay unchanged. */
export function cachedDeviceImageUrl(image: ImageIdentity): string {
  const url = urls?.get(key(image)) ?? image.url;
  return typeof url === "string" && url.trim() ? url : "";
}
