import test from "node:test";
import assert from "node:assert/strict";
import { airScene } from "../lib/air-appearance.ts";
import { appearanceScene, customPair, defaultAppearance, localDay, roam } from "../lib/appearance-light.ts";
import { backgroundContrast } from "../lib/background-appearance.ts";

const noon = new Date(2026, 11, 31, 12);
const night = new Date(2026, 11, 31, 1);
const ice = { ...defaultAppearance, ...customPair("#8dbccb", "#111d26") };
const berry = { ...defaultAppearance, ...customPair("#cb8497", "#211e22") };

test("新版昼夜光影保留基色和深浅选择，原版仍按时切换", () => {
  assert.equal(appearanceScene(defaultAppearance, night).dark, true);
  for (const settings of [defaultAppearance, ice, berry]) {
    const original = structuredClone(settings);
    const morning = airScene(settings, night), day = airScene(settings, noon);
    assert.equal(day.dark, settings !== defaultAppearance);
    assert.equal(morning.dark, day.dark);
    assert.equal(morning.colors.accent, day.colors.accent);
    assert.notEqual(morning.light.x, day.light.x);
    assert.notEqual(morning.colors.bg, day.colors.bg);
    assert.deepEqual(settings, original);
  }
});

test("纯色、零浓度和固定模式无时段漂移，漫游与固定当天色组一致", () => {
  for (const option of [{ gradient: false }, { intensity: 0 }, { variation: "fixed" }]) {
    const settings = { ...ice, ...option };
    assert.deepEqual(airScene(settings, night), airScene(settings, noon));
  }
  const daily = airScene({ ...ice, variation: "wander" }, noon);
  assert.deepEqual(daily, airScene({ ...ice, ...roam(ice, localDay(noon)), variation: "fixed" }, noon));
});

test("新版常用与极端配色下的文字、操作与勾选框对比度", () => {
  const pairs = [defaultAppearance, ice, berry, customPair("#d0d9d5", "#19262d"),
    customPair("#000000", "#000000"), customPair("#ffffff", "#ffffff"),
    customPair("#00ff00", "#777777"), customPair("#ff00ff", "#0088fe")];
  for (const pair of pairs) {
    for (const hour of [0, 6, 12, 17, 21]) {
      const { colors: c } = airScene({ ...defaultAppearance, ...pair, intensity: 100 }, new Date(2026, 11, 31, hour));
      const check = (a, b, minimum) => assert.ok(backgroundContrast(c[a], c[b]) >= minimum, a + " " + c[a] + " / " + b + " " + c[b]);
      for (const label of ["text", "muted", "faint", "link", "danger"]) {
        for (const fill of ["surface", "soft", "sidebar", "bg"]) check(label, fill, 4.5);
      }
      check("on-accent", "accent", 4.5);
      check("accent", "surface", 3);
      check("line-strong", "surface", 3);
      check("link", "selected", 4.5);
      for (const fill of ["poem-top", "poem-mid", "poem-base"]) check("poem-sub", fill, 4.5);
    }
  }
});
