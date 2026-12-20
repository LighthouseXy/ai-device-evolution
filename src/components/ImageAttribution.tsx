import type { DeviceProductImage } from "@/lib/device-images";

export default function ImageAttribution({ image }: { image: DeviceProductImage }) {
  const credit = image.attribution;
  if (!credit) return null;
  return <p className="px-3 py-2 text-center text-xs leading-5 text-[var(--text-muted)]">
    照片：{credit.authorUrl ? <a href={credit.authorUrl} target="_blank" rel="noopener noreferrer" className="underline">{credit.author}</a> : credit.author}
    {" · "}<a href={credit.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">{credit.title} / {credit.sourceLabel ?? (credit.sourceUrl.includes("commons.wikimedia.org/") ? "Wikimedia Commons" : image.sourceName)}</a>
    {" · "}{credit.licenseUrl ? <a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer" className="underline">{credit.licenseName}</a> : credit.licenseName}
    {" · "}{credit.changes}{credit.copyrightNotice ? ` · ${credit.copyrightNotice}` : ""}
  </p>;
}
