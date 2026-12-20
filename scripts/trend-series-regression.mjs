import assert from "node:assert/strict";
import { loadTsModule } from "./lib/load-ts-module.mjs";

const { trendDevice, trendMetrics, trendPoints, trendGeometry, metricDelta } = loadTsModule("@/lib/trend-series");
const { getDevicesByComparisonGroupKeyFlat, getCatalogSeriesOptions } = loadTsModule("@/lib/devices-db");
const series = key => getDevicesByComparisonGroupKeyFlat(key).map(trendDevice);
const pro = series("apple.phone.iphone.pro");
const screens = trendPoints(pro, "screen", false);
const plot = trendGeometry(screens);
assert.equal(plot.ticks[0].value, 6.3);
assert.equal(plot.coords[screens.findIndex(point => point.value === 6.3)].y, plot.ticks[0].y);
assert.equal(metricDelta(206, 187, trendMetrics.find(metric => metric.key === "weight")), "−19 g");
const samsung = trendPoints(series("samsung.phone.w.standard"), "weight", true);
const gap = samsung.findIndex(point => point.year === 2023);
assert.ok(gap > 0 && gap < samsung.length - 1);
assert.equal(samsung[gap].value, null);
assert.equal(trendGeometry(samsung).coords[gap].y, null);
assert.match(trendGeometry(samsung).path, /M.*M/);
const laptops = trendPoints(series("xiaomi.laptop.redmi-book-14.standard"), "weight", true);
const partial = laptops.find(point => point.year === 2023);
assert.deepEqual([partial.count, partial.devices.length, partial.value], [1, 2, 1370]);

for (const group of getCatalogSeriesOptions(2)) {
  const devices = series(group.key);
  for (const { key } of trendMetrics) {
    for (const annual of [false, true]) {
      const points = trendPoints(devices, key, annual);
      const { path, coords, ticks } = trendGeometry(points);
      assert.equal(points.flatMap(point => point.devices).length, devices.length);
      assert.ok(!/NaN|Infinity/.test(path));
      const segments = points.filter((point,i) => point.value != null && points[i-1]?.value == null);
      assert.equal(path.split("M").length - 1, segments.length);
      for (const [i, point] of points.entries()) {
        if (annual && i) assert.equal(point.year - points[i-1].year, 1);
        assert.equal(point.count, point.devices.filter(item => Number.isFinite(item.values[key])).length);
        if (!point.count) assert.equal(coords[i].y, null);
        else {
          assert.ok(coords[i].y >= 0 && coords[i].y <= 100);
          const tick = ticks.find(item => item.value === point.value);
          if (tick) assert.equal(coords[i].y, tick.y);
        }
      }
    }
  }
}
console.log("趋势校验通过，覆盖全库可对比系列、年度样本、缺失年份和小数刻度。");
