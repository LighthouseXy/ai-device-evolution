# DeviceScope

[English](README.en.md) | [简体中文](README.md)

[Development history](DEVELOPMENT_HISTORY.en.md): feature, maintenance and documentation progress grounded in actual commits and diffs.

> **License:** Original software and original technical documentation are [MIT licensed](LICENSE). Third-party code, dependencies, fonts, images, databases, audiovisual materials and hardware retain their own rights. See [license scope](LICENSE_SCOPE.md).

DeviceScope brings together a searchable catalog, specification comparisons, historical trends and a buying advisor.

[Home](https://ai-device-evolution.vercel.app/) · [Compare devices](https://ai-device-evolution.vercel.app/compare) · [Repository](https://github.com/LighthouseXy/ai-device-evolution)

## Features

- Search 1,072 models across 12 brands and five categories. The catalog covers phones, tablets, laptops, watches and bands.
- Compare 2–10 devices in a category or explore the latest three, latest five or all generations in a series. Select finishes and storage, show differences and share a link to the comparison.
- Inspect field sources and dated offers. Follow the battery capacity chart on the home page to a model or its series.
- Transfer a shortlist and preferences to the advisor in the same browser tab. Confirm the request to start a purchase or upgrade assessment. Shared comparison links omit the personal brief.
- The advisor supports a rules fallback and optional model providers. The catalog also lets you compare devices from brands outside the recommendation pool.

## Screenshots

![Device search and featured comparison](docs/images/home.jpg)

![Configurations, key differences and specification sections](docs/images/compare.jpg)

![Advisor budget and use cases](docs/images/advisor.jpg)

The featured devices use AI-generated illustrations. See [current screenshot notes](docs/images/README.md) and [archived views and attribution](docs/screenshots/ai-device/README.md).

## Language

The interface is primarily Chinese. English field keys or a separately retained Apple en-US source snapshot do not amount to an English UI or complete English localization. This README is English-language documentation only.

## Technology

- Next.js 16, React 19, TypeScript, and Tailwind CSS 4
- Local JSON datasets and source metadata; a build script assembles the device database
- Node-based validation and regression scripts
- Optional OpenAI / DeepSeek-backed advisor configuration, with a rules fallback

## Run locally

Use Node.js 24 and npm 11 with the existing `package-lock.json`. These commands match the current default branch:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm run build
DEVICE_AGENT_MODE=rules npm start -- --hostname 127.0.0.1
```

For development, run `npm run dev` and open `http://localhost:3000`. Dependency installation requires the npm registry or a complete local cache.

See [reproducibility](REPRODUCIBILITY.md) for the public checks and the optional offline research archive. To use fictional devices, run `node scripts/export-demo.mjs` and follow [the demo instructions](DEMO.md).

## Configuration and safety

The build and offline checks do not need model credentials. If an authorized deployment uses the optional model-backed advisor, configure its provider key only in a private local or deployment environment (for example, an untracked `.env.local`); never commit secrets, `.env` files, user data, or paid evaluation results. With no model key, the advisor can use its rules fallback.

Production data includes dated public-price snapshots rather than live offers. Do not run collection or synchronization scripts against external services without reviewing their scope and obtaining the required authorization. Source URLs and hashes help trace records but do not prove factual accuracy or publication rights.

## Data and known limitations

The current catalog contains 1,137 source records, 1,072 models and 21,908 specification fields. The earlier public baseline contained 991 records and 926 models. See [data and material boundaries](DATA_BOUNDARIES.md) for field-level counts and review locations. The production catalog and image metadata remain partial. It does not claim every model, configuration, color, or year is covered. Price records are dated snapshots, primarily from publicly listed mainland China offers; second-hand prices are lightweight references, not current valuations. Missing values may remain blank.

The home chart shows battery capacity across five Xiaomi models and links each point to the corresponding device. The advisor supports brand-specific requests and keeps service requirements separate.

The advisor's candidate limits and reference checks do not verify all natural-language claims. The trends view is descriptive and should not be used as a price forecast or investment advice. Product imagery, trademarks, data, quotations, external text, and dependencies may each have separate rights or notice requirements.

## Tests, maintenance, and contributions

Run `npm run check` for the public regression suite. Use `npm run check:research` with the additional source and image archives. Advisor integration tests use local rules and simulated responses.

Project-owned software and original technical documents in the scope list use MIT. Before contributing, confirm the maintainers' current contribution workflow and that you have rights to the material you provide. Data changes should include source, date, region, and configuration context; preserve unknowns rather than extrapolating. Image contributions need asset-specific author, source, and license evidence. Do not submit credentials, personal data, uncleared third-party originals, or paid API outputs.

## License and rights

The root [LICENSE](LICENSE) contains standard MIT with Copyright (c) 2026 LighthouseXy for project-owned software and original technical-document portions. It permits commercial use, modification and redistribution subject to its copyright/permission notice; no additional noncommercial condition is imposed on that scope.

Third-party code, dependencies, fonts, photographs, screenshots, logos, production databases, quotations, audiovisual material and hardware retain their separate rights and notices. They are not automatically covered by project MIT. See [LICENSE_SCOPE.md](LICENSE_SCOPE.md), [LICENSE_SCOPE.json](LICENSE_SCOPE.json) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for actual remote paths and boundaries. The included original demo fixtures and scripts are explicitly MIT; see the updated scope inventory. Production databases and third-party materials retain separate rights.
