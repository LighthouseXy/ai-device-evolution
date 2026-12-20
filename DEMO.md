# 完整应用合成演示

这是现有仓库中原应用的隔离演示，保留原路由、组件与默认生产数据路径。在仓库根执行：

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/export-demo.mjs
cd .demo-app
npm ci --ignore-scripts --no-audit --no-fund
npm run validate:data
npm run test:data
npm run typecheck
npm run lint
npm run build
npm run test:http
```

使用 `npm start -- --hostname 127.0.0.1` 启动本地生产服务。开发时可运行 `npm run dev -- --hostname 127.0.0.1`。HTTP 测试使用本机端口 3197。

导出器创建新的 `.demo-app`，若目录已存在则停止。演示站沿用设备库、对比、趋势和顾问组件。首页读取 30 条虚构设备，展示 Example Phone 代际对比与趋势入口。图片清单和原图映射为空，界面使用设备轮廓。

`SOURCE_MANIFEST.json` 记录复制文件及导出调整后的内容哈希。演示启动脚本清空模型密钥，使用本地规则。原软件、原创文档、自建虚构数据和图标采用 MIT，依赖保留原许可。

2026 年 12 月 20 日验证通过数据生成、校验、规则推荐、类型、代码规范、生产构建和 HTTP 回归。Chrome 已检查顾问预算控件。
