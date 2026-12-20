import { isPriceStale } from "@/lib/price-snapshots";
import { notFound, redirect } from "next/navigation";
import {
  allDevices,
  allDevicesFlat,
  getCatalogDevice,
  categoryLabels,
  formatMaybeCurrency,
  getDevicesByComparisonGroupFlat,
  getComparisonGroupLabelFlat,
} from "@/lib/devices-db";
import DeviceSeriesTrendExplorer from "@/components/DeviceSeriesTrendExplorer";
import { CatalogBack, DeviceActions } from "@/components/studio/DeviceActions";
import { trendDevice } from "@/lib/trend-series";
import Icon from "@/components/studio/Icon";
import DeviceImage from "@/components/DeviceImage";
import DeviceSpecGrid from "@/components/DeviceSpecGrid";
import { getDeviceImage } from "@/lib/device-images";
import { getDeviceDisplayGallery } from "@/lib/device-display-images";
import { formatConfiguration, getPricesForComparison, getLaunchPriceRows } from "@/lib/device-configurations";
import { splitDeviceSpecDescription } from "@/lib/device-spec-fields";
import { detailContent, hasEditionDifferences } from "@/lib/device-detail-content";
import DeviceDetailText from "@/components/DeviceDetailText";
import DeviceEditionSelect from "@/components/DeviceEditionSelect";
import { brandLabels } from "@/lib/catalog-order";

function buildSourceRows(devices: (typeof allDevices)) {
  const sources = new Map<string, {
    sourceType: "official" | "reference";
    verifiedAt: string;
    fields: Set<string>;
    protocols: Set<string>;
    hasSummary: boolean;
  }>();
  const addSource = (
    sourceUrl: string,
    sourceType: "official" | "reference",
    verifiedAt: string,
    field: string,
    protocol?: string,
    isSummary = false,
  ) => {
    const source = sources.get(sourceUrl) ?? {
      sourceType,
      verifiedAt,
      fields: new Set<string>(),
      protocols: new Set<string>(),
      hasSummary: false,
    };
    source.fields.add(field);
    source.hasSummary ||= isSummary;
    if (protocol) source.protocols.add(protocol);
    sources.set(sourceUrl, source);
  };

  for (const device of devices) {
    for (const [fieldName, field] of Object.entries(device.specs ?? {})) {
      if (field?.value !== null && field?.value !== undefined) {
        addSource(field.sourceUrl, field.sourceType, field.verifiedAt, `${device.id}:${fieldName}`, undefined, field.evidenceKind === "summary");
      }
    }
    for (const benchmark of device.benchmarks ?? []) {
      addSource(
        benchmark.sourceUrl,
        "reference",
        benchmark.verifiedAt,
        `${device.id}:${benchmark.provider} ${benchmark.metric}`,
        benchmark.protocolVersion,
      );
    }
  }

  return [...sources].map(([sourceUrl, source]) => ({
    sourceUrl,
    hostname: new URL(sourceUrl).hostname,
    sourceType: source.sourceType,
    verifiedAt: source.verifiedAt,
    fieldCount: source.fields.size,
    hasSummary: source.hasSummary,
    protocols: [...source.protocols],
  }));
}

type DetailRow = {
  label: string;
  value: string;
  note?: string;
  preserveLines?: boolean;
  fieldKey?: string;
  quotes?: Array<{ configuration: string; amount: string; observation?: string }>;
};

function InfoRow({ label, value, note, preserveLines, quotes, fieldKey }: DetailRow) {
  const lines = value.split("\n");
  // 仅按原文分项，不生成摘要；配置条件保留原有行，避免拆散对应关系。
  const parts = splitDeviceSpecDescription(value);
  const detailed = value.length > 80 || parts.length > 2 || lines.length > 1 || Boolean(quotes?.length);
  return (
    <div className={`device-spec-row${detailed ? " is-detailed" : ""}`}>
      <dt className="device-spec-label">{label}</dt>
      <dd className="device-spec-value">
        {quotes?.length ? (
          <ul className="device-spec-quotes">
            {quotes.map((quote, index) => (
              <li key={index}><span>{quote.configuration}</span><strong>{quote.amount}</strong>{quote.observation && <small>{quote.observation}</small>}</li>
            ))}
          </ul>
        ) : detailed ? <DeviceDetailText value={value} fieldKey={fieldKey} preserveLines={preserveLines} /> : lines.map((line, index) => <p key={index}>{line}</p>)}
      </dd>
      {note && <dd className="device-spec-note"><span>说明</span>{note.length > 200 ? <DeviceDetailText value={note} /> : note}</dd>}
    </div>
  );
}

function SpecGroup({
  title,
  rows,
  notes = [],
}: {
  title: string;
  rows: DetailRow[];
  notes?: Array<{ note: string; labels: string[] }>;
}) {
  return (
    <section className="card device-spec-group" aria-label={`${title}参数`} id={title === "价格参考" ? "prices" : undefined}>
      <h3>{title}</h3>
      <dl>
        {rows.map((row) => (
          <InfoRow key={row.label} {...row} />
        ))}
      </dl>
      {notes.map(note => <div className="device-spec-note" key={note.note}><p>{note.labels.join("、")}说明</p><DeviceDetailText value={note.note} /></div>)}
    </section>
  );
}

export function generateStaticParams() {
  return allDevicesFlat.map((device) => ({ id: device.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const device = getCatalogDevice(id);

  if (!device) {
    return {
      title: "设备不存在 — 数码观察站",
    };
  }

  return {
    title: `${device.model}｜数码观察站`,
    description: `${device.series} · ${categoryLabels[device.category]} · ${device.releaseYear}`,
  };
}

export default async function DeviceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const device = getCatalogDevice(id);
  const rawDevice = allDevices.find((item) => item.id === id);

  if (!device || !rawDevice) {
    notFound();
  }

  const seriesDevices = getDevicesByComparisonGroupFlat(device.family, device.variant, device.tier);
  const comparisonGroupLabel = getComparisonGroupLabelFlat(device.family, device.variant, device.tier);
  const editionOptions = hasEditionDifferences(device) ? device.editions ?? [] : [];
  // 只有依赖网址或报价时间的页面需要按请求渲染。
  const hasPrices = Boolean(device.currentPrices?.length || device.usedPrices?.length || device.currentPrice || device.usedPrice);
  const query = id !== device.id || editionOptions.length || hasPrices ? await searchParams ?? {} : {};
  if (id !== device.id) {
    const nextQuery = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (typeof value === "string") nextQuery.set(key, value);
      else if (Array.isArray(value)) value.forEach(item => nextQuery.append(key, item));
    }
    if (!nextQuery.has("configuration")) nextQuery.set("configuration", id);
    redirect(`/devices/${device.id}?${nextQuery}`);
  }
  const content = detailContent(device);
  const selectedId = typeof query.configuration === "string" && editionOptions.some(edition => edition.device.id === query.configuration) ? query.configuration : device.id;
  const specGroups = new Map<string, DetailRow[]>();
  for (const field of content.rows) {
    const row = { label: field.label, value: field.value, note: field.note || undefined, fieldKey: field.key,
      preserveLines: ["chip", "memory", "storage", "cpu", "gpu"].includes(field.key) };
    specGroups.set(field.group, [...(specGroups.get(field.group) ?? []), row]);
  }
  const priceRows: DetailRow[] = (["current", "used"] as const).map((priceType) => {
    const prices = getPricesForComparison(device, priceType);
    return {
      label: priceType === "current" ? "新机报价快照" : "二手报价快照",
      value: "待补充",
      quotes: prices.map(price => ({
        configuration: formatConfiguration(price.configuration),
        observation: [isPriceStale(price.observedAt, priceType, Date.now()) ? "历史快照，需刷新" : "报价快照",
          price.observedAt?.slice(0, 10) ?? "日期待核实", price.condition].filter(Boolean).join(" · "),
        amount: `${formatMaybeCurrency(price.value)}${price.estimated ? "（预估）" : ""}${price.availabilityNote ? `（${price.availabilityNote}）` : ""}`,
      })),
    };
  });
  if ((device.editions?.length ?? 0) > 1) priceRows.unshift({ label: "首发价", value: "待补充", quotes: getLaunchPriceRows(device) });
  const cameraBenchmark = device.benchmarks?.find(
    (benchmark) => benchmark.provider === "DXOMARK" && benchmark.metric === "camera",
  );
  if (cameraBenchmark) specGroups.set("影像", [...(specGroups.get("影像") ?? []), {
      label: "DXOMARK 相机",
      value: `${cameraBenchmark.score} 分 · ${cameraBenchmark.protocolVersion}（不同协议不可直接横比）`,
    }]);
  const recordIds = new Set(device.editions?.map(edition => edition.device.id) ?? [device.id]);
  const sourceRows = buildSourceRows(allDevices.filter(record => recordIds.has(record.id)));
  const image = getDeviceImage(device.id);
  const gallery = getDeviceDisplayGallery(device.id);
  const wearable = device.category === "watch" || device.category === "band";
  const highlights = wearable ? [
    { label: "屏幕", value: typeof device.screenSize === "number" ? device.screenSize + " 英寸" : String(device.specs?.caseSize ?? "按版本列示") },
    { label: "手机兼容性", value: String(device.specs?.compatibility ?? "待补充") },
    { label: "续航模式", value: String(device.specs?.batteryLife ?? "待补充") },
    { label: "防护", value: String(device.specs?.waterResistance ?? "待补充") },
  ] : [
    { label: "芯片", value: device.chip || "待补充" },
    { label: "屏幕", value: typeof device.screenSize === "number" ? device.screenSize + " 英寸" : "待补充" },
    { label: "重量", value: device.weight ? device.weight + " g" : "待补充", note: device.specs?.weightNote },
    { label: "AI 能力", value: typeof device.aiFeatureLevel === "number" ? `${device.aiFeatureLevel}/10` : "待补充" },
  ];

  const market = device.market === "CN" ? "中国大陆" : "国际版";
  return (
    <main className="site-main studio inside profile">
      <div className="bound">
        <div className="profile-links">
          <CatalogBack/>
          <div><a href="#specs">详细参数</a><a href="#sources">资料来源</a></div>
        </div>
        <div className="profile-grid">
          <div className="profile-title">
            <h1>{device.model}</h1>
            <p>{brandLabels[device.brand] ?? device.brand} · {comparisonGroupLabel} · {market} · {device.releaseYear} 年</p>
          </div>
          <div className="profile-media">
            <DeviceImage key={device.id} image={image} gallery={gallery} showColors model={device.model} className="detail-photo"/>
          </div>
          <div className="profile-basics">
            <dl className={wearable ? "profile-facts wearable-facts" : "profile-facts"}>
              {highlights.map(item => <div key={item.label}>
                <dt>{item.label}</dt><dd>{item.value}</dd>
              </div>)}
            </dl>
            {highlights.map(item => "note" in item && item.note ? <p className="fact-note" key={item.label}>{String(item.note)}</p> : null)}
            <div className="profile-price">
              <span>首发价</span><strong>{formatMaybeCurrency(device.launchPrice)}{device.launchPrice != null && (device.editions?.length ?? 0) > 1 && " 起"}</strong>
              <a href="#prices">查看报价记录<Icon name="chev" size={15}/></a>
            </div>
            <DeviceActions id={device.id} model={device.model} category={device.category}/>
          </div>
          <DeviceSeriesTrendExplorer key={device.id} activeDeviceId={device.id} category={device.category}
            group={device.comparisonGroupId} devices={seriesDevices.map(trendDevice)} />
        </div>

        <section id="specs" className="profile-section">
          <div className="inside-title">
            <h2>详细参数</h2>
            {editionOptions.length > 1 && <DeviceEditionSelect value={selectedId} options={editionOptions.map(edition => ({
              id: edition.device.id, label: edition.label + " · " + (edition.device.releaseDate ?? edition.device.releaseYear),
            }))}/>}
          </div>
          <DeviceSpecGrid>
            <SpecGroup title="价格参考" rows={priceRows} />
            {[...specGroups].map(([title, rows]) => <SpecGroup key={title} title={title} rows={rows} notes={content.notes.filter(note => note.group === title)} />)}
          </DeviceSpecGrid>
        </section>

        <section id="sources" className="profile-section">
          <h2>资料来源</h2>
          <div className="profile-sources">
            {sourceRows.map(source => (
              <a href={source.sourceUrl} key={source.sourceUrl} rel="noreferrer" target="_blank">
                <span>
                  <strong>{source.hostname}<Icon name="cUp" size={16}/></strong>
                  <span>{source.sourceType === "official" ? "官方来源" : "第三方参考"} · {source.fieldCount} 项数据
                    {source.hasSummary ? " · 含整理描述，原文证据待补" : ""}
                    {source.protocols.length ? " · 测试协议 " + source.protocols.join(" / ") : ""}
                  </span>
                </span>
                <span>{source.hasSummary ? "历史记录日期" : "核验于"} {source.verifiedAt}</span>
              </a>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
