# 设备只读工具 v1

服务端从 [device-tools.ts](../src/lib/device-tools.ts) 导入工具。六项工具读取本地目录和报价快照，无模型、商城、会话或密钥依赖。当前提供进程内同步调用。后续 MCP 服务可用 `DEVICE_TOOLS` 注册工具，将已解析的 JSON 参数交给 `callDeviceTool`，由宿主负责鉴权、限流和传输。

```ts
import { DEVICE_TOOLS, DEVICE_TOOL_VERSION, callDeviceTool } from "@/lib/device-tools";

const result = callDeviceTool("get_device_specs", { deviceId: "iphone-17" });
if (result.ok && "configurations" in result.data) {
  const option = result.data.configurations.find(row => row.configuration?.storage === "256GB");
  if (option) {
    const prices = callDeviceTool("get_device_prices", {
      deviceId: result.data.deviceId, variantId: option.variantId, market: "CN",
    });
  }
}
```

`DEVICE_TOOL_VERSION` 为 `1.0.0`。每项定义含名称、中文说明、只读提示和 JSON Schema。调用入口使用同一套字段约束，拒绝额外键、未知设备、重复 ID 和跨品类对比。传入经 JSON 解析的普通对象。请将需求限制在选购条件内，软件名等内容会进入约束说明。

| 工具 | 输入 | data 主要字段 |
| --- | --- | --- |
| search_devices | 必填 query，可选 category、limit | total、devices。默认 6 条，最多 12 条，含推荐资格 |
| get_device_specs | deviceId | facts、missing、variantCount、configurations。最多 12 个配置，保留存储核验结果 |
| compare_devices | deviceIds，同品类 2 至 4 款 | devices、differences。按型号比较有来源的差异，缺证项标为 unknown |
| get_device_prices | deviceId，可选 variantId、market | total、offers。最多 16 条，当前报价优先，同配置下按原文区分颜色与成色 |
| recommend_devices | category 和可选条件 | status、recommendations、budget、exclusions、claims、sources。最多 3 款，排除数量按配置统计 |
| evaluate_upgrade | 同推荐，另需同品类 currentDeviceIds，1 至 2 款 | 推荐字段及 upgrade，含现用设备核验、升级动作、理由、可比事实和改善项，后两项各展示前 6 条并附总数 |

推荐可选条件含人民币预算上限 `budget`、`minMemoryGb`、`minStorageGb`、`maxWeightGrams`、`requiredBrands`、`excludedBrands`、`excludedDeviceIds`、`requiredSoftware`、`intent`、`useCases`、`batteryPriority`、`performancePreference`、`conditionPreference`、`interfaceNeed`、`market` 和 `maxResults`。数值取正整数。枚举和长度上限见 `DEVICE_TOOLS`。目录和对比支持“其他”品牌，推荐沿用决策核心的品牌范围。

`useCases` 接收 1 到 8 条场景，各限 100 字符。`batteryPriority` 可选 balanced 或 high。品牌值沿用目录拼写，同一品牌同时列入必选和排除时返回 INVALID_INPUT。

```ts
callDeviceTool("recommend_devices", {
  category: "phone", useCases: ["演唱会拍远", "游戏"],
  performancePreference: "camera", excludedBrands: ["Apple"], budget: 6000,
});
```

## 结果与证据

- 成功返回 `{ version, ok: true, evaluatedAt, data }`。时间由服务器生成。除搜索外，结果含 `snapshotId` 和引用的 `sources`，按来源 ID 查链接及可用日期。不同设备子集的快照可不同。
- 报价和推荐限中国大陆。空报价数组表示缺少匹配记录。按原始设备 ID 和配置 ID 查询，`unresolved` 表示配置仍待核验。型号可选容量与内存分开记录，组合以配置证据为准。报价 `priceKind` 区分 current、historical 和 launch，`stale` 标记过期。请同时查看观测日期、成色、库存、证据状态和费用完整性。
- 推荐与升级的 `preference` 表示主偏好、关联场景和拍摄用途等。每款候选的 `utility` 给出同组排序分、分项和依据，`tradeoffs` 列出体验核验缺口。按偏好顺序从 `rationaleClaimIds` 查 `claims`，再用 `sourceIds` 查 `sources`。每款最多引用 8 个有来源且属于对应设备或配置的场景字段。缺少相关证据时返回空数组。硬约束的证据单列在 `constraints`。模型调用次数 `modelCalls` 为 0。
- `offer.freshUntil` 由本地观测时间和共用时效规则计算，新机标价 7 天、二手报价 3 天。首发价和缺观测日期的报价返回 null。时效截止时间用于判断是否需复核，商家可随时调价。
- 硬约束逐项返回 pass、fail 或 unknown。失败项触发排除，未知项可进入条件推荐。升级结论保留 keep、consider_upgrade 或 needs_evidence。来源核验复用本地摘录适配器，后续购买仍需核验库存与到手费用。
- 失败返回 `{ version, ok: false, error: { code } }`。错误码包括 UNKNOWN_TOOL、INVALID_INPUT、UNKNOWN_DEVICE、UNKNOWN_VARIANT、OUTPUT_LIMIT 和 UNAVAILABLE。data 序列化上限为 96 KiB，超限可减少设备或候选数量。错误响应省略原始入参和异常详情。

在仓库根目录运行 `node scripts/device-tools-regression.mjs` 核验六项接口。
