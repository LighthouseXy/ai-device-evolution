# src/data/ 数据文件说明

## 运行时数据

| 文件 | 用途 |
|------|------|
| device-data-manifest.json | 登记 59 个品牌与地区分库和来源文件 |
| devices-db.json、device-sources.json | 由 npm run build:data 汇总。当前共 1,137 条原始记录，归并后 1,072 款，覆盖 12 个品牌 |
| price-observations.json | 历史新机和二手报价，保留原始配置、地区、成色和日期 |
| apple-store-observations.json | 苹果中国大陆商店逐配置报价。顾问按决策时间选取已采集的数据，详情和对比展示观测日期 |

## archive/ 目录

历史批次和旧版数据均已合并进主数据，只保留用于溯源参考。运行时代码不得从 `archive/` 读取数据。

- `archive/legacy/`：2026-06-25 的旧 specs、computed 和 v0 扁平数据快照。
- `archive/apple-devices-*-batch-*.json`：主数据合并前的采集批次。

修改主数据后运行 `npm run test:device-taxonomy` 和 `npm run test:device-data-quality`，校验设备结构、比较组、前代引用、字段覆盖和来源登记。
