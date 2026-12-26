# DeviceScope 技术文档

DeviceScope 将多品牌设备资料、配置报价、产品比较与 AI 决策组织在一套 Next.js 应用中。

[项目首页](../README.md) · [系统架构](#系统架构) · [数据组织](#数据组织) · [AI 决策流程](#ai-决策流程) · [开发与检查](#开发与检查)

## 系统架构

```mermaid
flowchart TB
    subgraph UI[页面与交互 · React]
        direction LR
        Browse[设备库与详情]
        Compare[产品对比与趋势]
        Advisor[顾问与多轮调整]
        Browse ~~~ Compare ~~~ Advisor
    end
    subgraph Server[服务端 · Next.js]
        direction LR
        Catalog[目录与参数适配]
        Core[Decision Core]
        Agent[工具循环与版本会话]
        Catalog --> Core
        Agent <-->|工具与观察| Core
    end
    subgraph Data[结构化数据]
        direction LR
        DB[品牌分库与统一设备库]
        Facts[配置与报价 · 主张与来源]
        Gallery[图片登记与本地缓存]
        DB ~~~ Facts ~~~ Gallery
    end
    Data --> Server
    Server --> UI
    Server <-->|工具调用协议| Provider[OpenAI / DeepSeek]
```

页面由服务端提供目录和事实，客户端负责筛选、图片切换、横向对比及会话交互。顾问与比较摘要复用领域模型和决策规则，设备事实集中维护。

### 技术栈

| 技术 | 项目中的职责 |
| --- | --- |
| Next.js 16 App Router | 页面路由、设备详情、服务端事实读取与 API Route Handlers |
| React 19 + TypeScript | 页面组件、交互状态、数据和决策类型约束 |
| Tailwind CSS 4 + CSS | 响应式布局、参数卡片、导航与对比表样式 |
| Node.js + JSON | 数据构建、采集脚本、来源快照与回归测试 |
| OpenAI / DeepSeek | 模型工具调用与需求理解，统一服务端适配 |
| GitHub + Vercel | 源码管理、预览与生产发布 |

## 数据组织

### 从来源记录到目录型号

`device-data-manifest.json` 登记品牌与批次数据集；构建脚本将其合并为 `devices-db.json` 和 `device-sources.json`。

数据读取依次经过：

1. **原始设备层**：`allDevices` 保留规格值与来源元数据。
2. **展示适配层**：`allDevicesFlat` 提供页面和兼容接口使用的字段。
3. **目录型号层**：`catalogDevicesFlat` 根据人工确认的归并关系整合同款记录，集中展示款式和报价。

当前采用 **本地 JSON 分库 + 构建合并**，适合随代码审阅、批次更新与静态设备资料展示。数据集、来源、目录和决策投影分开维护，后续可沿同一领域契约替换存储实现。

### 关键数据对象

| 对象 | 保存内容 | 作用 |
| --- | --- | --- |
| `SpecField` | 值、单位、来源 URL、原文／摘要、核验日期及可选快照哈希 | 将参数值与依据一起保留 |
| `DeviceConfiguration` | 内存、存储及适用的芯片、CPU/GPU 组合 | 表达设备实际存在的具体配置 |
| `PriceField` | 首发／当前／二手价格、配置、成色、地区与观察日期 | 按配置解释价格差异 |
| 型号归并映射 | 主型号、原记录与款式关系 | 整合同款、保留旧链接和款式差异 |
| 图片登记与缓存 | 主图、配色、视角、地区、来源与本地字节映射 | 准确选择图片、复用已有素材 |

`evidenceKind` 区分原文摘录与整理摘要；`verifiedAt` 保存核验日期，`fetchedAt` 记录实际采集时间。来源快照和内容哈希为离线回放提供依据。

### 配置、报价与证据分层

决策层进一步建立四类对象：

- **`CanonicalVariant`**：设备的具体配置身份及原记录关联。
- **`OfferSnapshot`**：绑定配置的报价，包含成色、币种、观察时间、费用完整性和库存状态。
- **`Claim`**：某个设备或配置的一项事实主张，附带证据引用与状态。
- **`SourceSnapshot`**：来源地址、内容、日期及内容标识。

同一型号可包含多种配置及报价。引用校验沿 `deviceId → variantId → offerId / claimId → sourceId` 检查归属，防止不同配置的价格或参数串用。旧报价保留观察日期，并按时效策略进入历史状态。

### 数据更新链路

[商城报价与站内搜索](store-prices-and-search.md)说明按需核价、商品页合并、过期处理、价格试算和搜索分流。用 `npm run prices:status` 查看本地队列和本轮预计访问页数。

采集脚本按品牌或目标批次整理数据；来源快照支持复用、回放和差异定位。价格工具提供目标计划、商品页检查、批次校验与导入。

图片缓存按型号名称、来源页与原图 URL 精确匹配。本地文件保留原字节、来源与署名信息，图片修正层可单独替换展示、转入参考或排除错误绑定。

常用入口：

```bash
npm run build:data
npm run prices -- plan --type current --limit 20
node scripts/audit-catalog-coverage.mjs --output /tmp/catalog-audit.json
```

### 数据处理流程

```mermaid
flowchart TB
    S[官方与第三方资料] --> P[抓取与来源快照]
    P --> B[品牌分库与来源登记]
    B --> M[清单合并与一致性检查]
    M --> U[统一设备库]
    U --> G[型号归并与页面投影]
    U --> D[配置与报价的决策投影]
    B --> T[来源 / 配置 / 图片回归]
    U --> T
    T --> Q{检查结果}
    Q -->|通过| E[保存验证结果]
    Q -->|待修复| R[定位原始记录与来源]
    R -.修正后重验.-> B
```

### 事实引用关系

```mermaid
flowchart LR
    Device[设备型号] --> Variant[具体配置]
    Variant --> Offer[配置报价快照]
    Device --> Claim[事实主张]
    Variant --> Claim
    Offer --> PriceClaim[价格主张]
    Claim --> Source[来源与摘录]
    PriceClaim --> Source
```

## AI 决策流程

### 顾问 2.0 的默认流程

表单、明确的短句和普通设备对比直接查目录。改预算、排除品牌、切换优先级和确认地区都复用会话内已确认的条件。冲突条件先追问，保留上一版结果。复杂描述优先让模型从已校验的候选中选择，必要时先补充一项偏好，单次请求最多调用两次模型。模型输出限于配置编号、证据编号和理由类别。超时或证据不匹配时返回规则结果。

服务端先过滤明确不符合条件的配置。场景排序中，主要偏好的分项权重为 3，其他为 1。排序依据仅含站内有来源的硬件指标。刷新率、镜头记录、电池容量分别用于核对显示、拍摄功能和电池规格。实际游戏帧率、样张质量、续航时长仍需同条件实测。无有效报价时保留待核价状态，商品标价和到手总价分别判断。

创建决策与提交追问时，客户端可用 `X-Decision-Model-Limit` 设置本次调用上限为 0、1 或 2。服务端同时执行剩余会话额度和运行策略限制。查看 `trace.agent` 中的 `stopReason`、`modelCalls`、`reportedTokens` 和 `elapsedMs` 可区分本地排序、模型选择以及规则回退。供应商未返回用量时省略 `reportedTokens`。

外部 Agent 的后续接入可复用[六项只读设备工具](device-tools.md)。执行 `npm run test:advisor-engine` 验证排序、条件变更、模型预算和工具响应。

### 完整工具循环时序

服务端显式设置 `DEVICE_AGENT_MODE=tools` 时启用以下多轮流程，适合专项研究和工具回归。

```mermaid
sequenceDiagram
    actor User as 用户
    participant UI as 顾问页面
    participant API as 会话接口
    participant Agent as 工具 Agent
    participant Model as 模型
    participant Core as 决策内核
    User->>UI: 输入预算与使用需求
    UI->>API: 新建决策或修订需求
    API->>Agent: 需求、版本与取消信号
    loop 有界模型与工具调用
        Agent->>Model: 需求、工具定义与已有观察
        Model-->>Agent: 工具名称与结构化参数
        Agent->>Core: 更新需求、查询或比较候选
        Core-->>Agent: 配置、报价、条件与来源
    end
    alt 模型完成选择且引用有效
        Agent->>Core: 核对配置与事实引用
        Core-->>Agent: 校验结果
        Agent-->>API: 已校验的选择与事实解释
    else 模型澄清关键条件
        Agent-->>API: 问题与待补充需求
    else 超时、协议异常或引用失败
        Agent->>Core: 执行规则决策
        Core-->>Agent: 规则结果
        Agent-->>API: 规则降级结果与原因
    end
    API-->>UI: 保存需求版本并返回结果
    UI-->>User: 展示说明、设备入口与来源
```

### 1. 理解需求并保存版本

表单接收预算、品类、使用场景、成色和补充文本。需求模型支持品牌范围、内存／存储下限、重量、接口、软件和已有设备等条件。多轮调整对保存的需求应用增量修改。

会话附带需求版本和目录快照。后续比较、研究和条件试算以同一版本为基础；过期或冲突的请求返回相应状态，客户端保留已收到的结果并提供重试入口。

![AI 顾问：预算、品类、成色与场景输入](images/advisor.jpg)

### 2. 用统一内核生成可核对的候选

`decision-core.ts` 从服务器目录构建设备与配置候选，逐项评估条件：

| 状态 | 含义 |
| --- | --- |
| `pass` | 已记录的依据支持当前条件 |
| `fail` | 已记录的依据与当前条件冲突 |
| `unknown` | 该条件还需要补充资料 |

候选召回综合结构化条件、关键词、场景相关字段和已有设备关系，融合各分支结果。结果保留约束、取舍、报价状态和资料缺口，便于继续查证。

### 3. 模型通过工具获取信息与作出选择

`decision-agent.ts` 提供固定工具集合：

| 工具 | 职责 |
| --- | --- |
| `update_requirements` | 将用户表达整理为需求增量 |
| `retrieve_catalog` | 获取经过条件评估的配置候选 |
| `get_evidence` / `check_constraints` | 读取已登记证据、复核候选条件 |
| `compare_candidates` | 在同一快照下比较候选 |
| `read_registered_sources` | 对已登记来源进行有界只读查证 |
| `request_clarification` | 提出一个关键澄清问题 |
| `finish_decision` | 提交候选配置、事实引用和取舍类型 |

模型根据工具观察组织选择。最终输出经过身份、配置、报价和主张归属校验，再由服务端引用具体事实生成解释。页面展示推荐说明、设备入口、条件状态和来源。

Agent 设置模型调用、工具调用、上下文、输出、总耗时和单次请求上限；有限的独立只读工具批次按顺序执行。异常路径进入明确标记的规则降级，取消操作通过 `AbortSignal` 传递到服务端和模型请求。

### 4. 在结果上继续探索

- **需求调整**：修改预算、品牌或配置条件，保留其他需求。
- **条件试算**：改变一个条件，观察候选、约束和排序变化。
- **升级判断**：结合已有设备与目标，呈现升级收益、证据缺口和继续使用选项。
- **设备组合**：针对已登记的兼容资料核对已有设备组合。
- **对比摘要**：顾问结果和产品对比页复用统一的配置与来源事实。

### 安全与运行控制

模型配置和密钥在服务端读取。外部请求经过 JSON 类型、体积及读取超时限制；决策接口有进程内配额和并发控制。会话使用随机能力令牌、令牌哈希、过期时间和需求版本校验，可选择内存或本机文件存储。

来源查证限定到登记地址，并执行 HTTPS、公网地址、解析和响应大小等检查。网页内容作为待核验资料保存；本地字段适配器验证摘录范围、配置绑定和哈希后生成可引用主张。

## 页面与性能设计

### 设备库

服务端将完整设备对象投影成 `CatalogEntry`，浏览器接收型号、品牌、年份、关键规格、缩略图和搜索词。每页展示 36 项，筛选与分页基于摘要数据执行，URL 保存查询条件。

### 首页与产品对比

首页搜索进入设备库，精选组合和跨品牌设备卡片进入 `/compare`。图表节点打开设备详情，图表标题打开相应系列的电池容量趋势。

自选机型支持同品类 2–10 台设备。桌面同时展示最多三台，手机固定左侧机型并切换右侧。可通过对比清单更换、移除或固定机型。同系列历代支持近 3 代、近 5 代和全部机型。

`studio-comparison-data.ts` 从目录、规格与报价记录生成对比内容。`ComparisonStudio` 将机型顺序、配色、容量、当前列和差异筛选保存在链接中。顾问输入通过同标签页的临时存储转入，分享链接只携带对比状态。用户在顾问页确认后发起分析。

正式站通过外部来源加载产品照片。首页与对比页的精选机型使用 `public/studio` 中的示意图。

### 详情与图库

参数按品类选择字段，分组呈现价格、性能、显示、影像、续航、连接、功能和机身。`ResizeObserver` 测量卡片高度，将卡片分配到较短列；后续内容高度变化推动同列卡片，保持分区位置稳定。窄屏使用单列布局。

图库提供主图、配色／款式和放大入口，按登记的型号、颜色与视角选择素材。长参数按原文条目排版，正文保持一致字重。

### 导航与状态

筛选条件进入 URL；导航记录各页面的最近地址。顾问保存需求和历史结果快照，切换页面后可继续查看。活动会话的能力令牌保存在内存中，重新开始时建立新会话。

## 代码入口

| 路径 | 职责 |
| --- | --- |
| [`src/app`](../src/app) | 首页、顾问、对比、趋势、设备库与 API 路由 |
| [`src/components`](../src/components) | 筛选、对比表、参数卡片、图库与决策交互 |
| [`devices-db.ts`](../src/lib/devices-db.ts) | 原始、展平及归并目录的读取适配 |
| `src/lib/decision-domain.ts` | 开发实现：配置、报价、主张与来源模型 |
| `src/lib/decision-core.ts` | 开发实现：约束评估、候选召回与决策结果 |
| `src/lib/decision-agent.ts` | 开发实现：工具循环、观察处理、输出校验与降级 |
| `src/lib/decision-session.ts` | 开发实现：版本会话、事件与取消处理 |
| [`src/data`](../src/data) | 品牌分库、来源、归并、图片及价格数据 |
| [`scripts`](../scripts) | 数据构建、同步、审计、回归与评测 |

## 开发与检查

### 本地启动

使用 Node.js ≥ 20.9 与 npm：

```bash
npm ci
npm run dev
```

开发服务默认运行于 `http://localhost:3000`，使用 Webpack 与文件轮询。

### 模型配置

在本地 `.env.local` 选择一个供应商：

```dotenv
AI_PROVIDER=deepseek
DEEPSEEK_API_KEY=填写自己的密钥
```

或设置 `AI_PROVIDER=openai` 与 `OPENAI_API_KEY`。使用 `DEEPSEEK_MODEL` / `OPENAI_MODEL` 指定供应商支持的模型。DeepSeek 工具适配显式关闭 thinking。规则模式可通过 `DEVICE_AGENT_MODE=rules` 启用，适合本地浏览和确定性验证。

`DECISION_SESSION_STORE_DIR` 可指定本机持久会话目录；默认使用内存。生产多实例的会话和配额共享属于后续部署建设项。

### 检查命令

```bash
npm run typecheck
npm run lint
npm run check
npm run build
npm run start
```

以下命令可单独检查决策与推荐资格。

```bash
npm run test:decision-core
npm run test:recommendation-eligibility
npm run eval:decision-core
npm run eval:decision-coverage
```

`npm run check` 覆盖类型、代码规范、来源元数据、分类、价格、配置、目录、图片、顾问与决策回归。`check` 和 `build` 都先重建统一数据。有本地来源快照与研究图片归档时，`npm run check:research` 还会执行来源回放、数据质量、扩充品牌及穿戴设备检查。

在本机运行生产服务后，可用 `node scripts/studio-browser.mjs <Playwright 模块路径> <Chrome 可执行文件> http://127.0.0.1:3000` 复验桌面与手机的选机、配置、报价、分享、顾问转入和旧链接。测试在顾问确认前结束。

模型模拟用于检查工具协议、路由、会话、取消和降级。真实模型评估另行记录需求满足、推荐事实、Token、耗时、重试与降级。付费评测按已确认的预算单独执行。

### 当前验收重点

- 分类校验、来源回放和全库诊断覆盖索尼、Google、魅族与锤子补录数据。原文检查采集时间和快照哈希，配色摘要检查逐色来源，结构化补录按原始登记重放。图片按型号、配色和文件哈希与登记表核对。
- 顾问页面发送 `X-Decision-View: advisor`，完整结果由 `advisor.decision` 返回。会话保留排除总数、条件类型与前六项明细。试算按原始时间与快照还原约束，页面显示变更前后候选涉及的差异。默认 API 继续提供 `session.bundle`。
- 在 `npm run test:decision-quality` 中复测全品类需求、品牌与服务、模型换选、目录对比、报价边界和试算。
- 真实供应商的完整工具闭环、推荐质量及生产多实例会话继续验收。
- 历史型号、部分配置报价及精确配色／视角图片持续完善；图片公开再利用按各素材许可核对。
- 预览、GitHub 推送和正式发布分别绑定已确认版本；在线功能随发布版本更新。

## 延伸文档

- [字段字典](field-dictionary.md)
- [来源管理](apple-official-sources.md)
- [当前进度](../README.md#当前进度)
- [项目计划](PROJECT_PLAN.md)
- [功能拓展建议](FUTURE_FEATURES.md)
- [界面截图](images/README.md)
- [默认分支复现说明](../REPRODUCIBILITY.md)
- [合成样例演示](../DEMO.md)
- [许可范围](../LICENSE_SCOPE.md)
