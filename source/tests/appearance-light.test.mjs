import test from "node:test";
import assert from "node:assert/strict";
import { backgroundContrast, luminance, mix, rgb } from "../lib/background-appearance.ts";
import {
  appearanceScene, backgroundSettings, customPair, defaultAppearance, inspiration,
  localDay, matchingBackgrounds, nextBackground, normalizeAppearance, phaseName, roam,
} from "../lib/appearance-light.ts";

const date = (hour, minute = 0, day = 30) => new Date(2026, 11, day, hour, minute);
const scene = (hour, minute = 0) => appearanceScene(defaultAppearance, date(hour, minute));

test("appearance preserves legacy pairs and explicit effects while invalid preferences fall back", () => {
  assert.deepEqual(normalizeAppearance(null, "invalid"), defaultAppearance);
  const legacy = normalizeAppearance({ mode: "gradient", color: "#AAEEFF" }, "#FEAA93");
  assert.deepEqual(legacy, { ...defaultAppearance, ...customPair("#feaa93", "#aaeeff") });
  const plain = normalizeAppearance({ mode: "dark", gradient: false, variation: "fixed", intensity: -5 }, "#121212");
  assert.equal(plain.gradient, false);
  assert.equal(plain.intensity, 0);
  assert.equal(plain.background.mode, "dark");
  assert.deepEqual(normalizeAppearance(backgroundSettings(plain), plain.themeColor), plain);
  assert.equal(normalizeAppearance({ intensity: 130 }, null).intensity, 100);
  assert.equal(normalizeAppearance({ variation: "broken" }, null).variation, "daylight");
});

test("fixed mode is constant, while wander derives a stable daily pair from local calendar fields", () => {
  const fixed = { ...defaultAppearance, variation: "fixed" };
  const first = appearanceScene(fixed, date(1));
  assert.equal(first.colors.bg, fixed.background.color);
  assert.deepEqual(first, appearanceScene(fixed, date(22, 0, 31)));
  const base = { ...defaultAppearance, variation: "wander" };
  const stored = JSON.stringify(base);
  const start = localDay(date(0));
  assert.equal(localDay(date(23, 59)), start);
  assert.equal(localDay(date(0, 0, 31)), start + 1);
  const today = roam(base, start);
  assert.deepEqual(appearanceScene(base, date(23)).pair, today);
  assert.notDeepEqual(appearanceScene(base, date(0, 0, 31)).pair, today);
  assert.equal(JSON.stringify(base), stored);
  assert.equal(new Set(matchingBackgrounds("#888888")).size, 5);
  assert.notDeepEqual(inspiration(0), inspiration(1));
});

test("local daylight changes through dawn and dusk, meets at midnight and respects solid backgrounds", () => {
  assert.equal(phaseName(4), "深夜");
  assert.equal(phaseName(17.5), "黄昏");
  assert.deepEqual(scene(23, 59).colors, scene(0).colors);
  assert.equal(scene(4).dark, true);
  assert.equal(scene(12).dark, false);
  assert.equal(scene(21).dark, true);
  assert.ok(Number(scene(0).light.stars) > 0);
  assert.equal(scene(12).light.stars, "0");
  assert.ok(parseFloat(scene(6).light.x) < parseFloat(scene(17).light.x));
  assert.notEqual(scene(17, 30).light.x, scene(17, 31).light.x);
  for (const effect of [{ gradient: false }, { intensity: 0 }]) {
    const { light } = appearanceScene({ ...defaultAppearance, ...effect }, date(0));
    assert.equal(light.strength, "0%");
    assert.equal(light.card, "0%");
    assert.equal(light.stars, "0");
    assert.equal(light.rays, "0");
  }
});

test("text, status, header and primary button tokens stay readable through twilight and extreme pairs", () => {
  for (const pair of [defaultAppearance, customPair("#e60026", "#fbe6ee"), customPair("#141619", "#121720"), customPair("#ffffff", "#fafafa")]) {
    for (let m = 0; m < 1440; m += 3) {
      const { colors } = appearanceScene({ ...defaultAppearance, ...pair, intensity: 100 }, date(0, m));
      for (const on of ["surface", "soft"]) {
        for (const ink of ["text", "muted", "faint", "link", "danger", "income", "expense"]) {
          assert.ok(backgroundContrast(colors[ink], colors[on]) >= 4.5, `${ink} on ${on}, minute ${m}`);
        }
      }
      assert.ok(backgroundContrast(colors.header, colors.bg) >= 4.5);
      assert.ok(backgroundContrast(colors["on-accent"], colors.accent) >= 4.5);
    }
  }
});

test("suggestions and shuffling preserve the selected light or dark background family", () => {
  for (const pair of [defaultAppearance, customPair("#8dbccb", "#111d26"), customPair("#cb8497", "#211e22")]) {
    const dark = luminance(pair.background.color) < .179;
    const choices = matchingBackgrounds(pair.themeColor).filter(bg => (luminance(bg) < .179) === dark);
    assert.ok(choices.length > 1);
    let bg = pair.background.color;
    for (const next of [...choices, choices[0]]) {
      bg = nextBackground(pair.themeColor, bg);
      assert.equal(bg, next);
    }
    for (let index = 0; index < 32; index++) {
      const { themeColor, background } = inspiration(index, pair);
      assert.equal(luminance(background.color) < .179, dark);
      assert.ok(backgroundContrast(themeColor, background.color) >= 4.5);
    }
  }
});

test("daylight follows one moving light, preserving a dark pair and its own reflected color", () => {
  const ice = { ...defaultAppearance, ...customPair("#8dbccb", "#111d26") };
  const berry = { ...defaultAppearance, ...customPair("#cb8497", "#211e22") };
  const sky = (hour, pair = ice) => appearanceScene(pair, date(hour));
  const morning = sky(7), noon = sky(12), evening = sky(18), night = sky(23);
  for (const view of [morning, noon, evening, night]) {
    assert.equal(view.dark, true);
    assert.equal(view.pair.background.color, ice.background.color);
    assert.equal(view.colors.accent, ice.themeColor);
  }
  assert.ok(parseFloat(morning.light.x) < parseFloat(noon.light.x));
  assert.ok(parseFloat(noon.light.x) < parseFloat(evening.light.x));
  assert.ok(parseFloat(noon.light.y) < parseFloat(evening.light.y));
  assert.ok(parseFloat(morning.light.dx) > 0 && parseFloat(evening.light.dx) < 0);
  assert.notEqual(noon.colors.reflection, evening.colors.reflection);
  assert.notEqual(noon.colors.reflection, sky(12, berry).colors.reflection);
  assert.notEqual(noon.colors.sky, sky(12, berry).colors.sky);
  assert.equal(noon.light.stars, "0");
  assert.ok(Number(night.light.stars) > 0);
  const zero = sky(12, { ...ice, intensity: 0 }), plain = sky(12, { ...ice, gradient: false });
  assert.deepEqual(zero.light, plain.light);
  assert.deepEqual(zero.colors, plain.colors);
});

test("daylight keeps a colored sky at dusk and adapts the ink to lit surfaces", () => {
  for (const pair of [defaultAppearance, customPair("#8dbccb", "#111d26"), customPair("#d0d9d5", "#19262d"), customPair("#cb8497", "#211e22")]) {
    for (const minute of [316, 320, 324, 336, 615, 720, 1065, 1108, 1109, 1113, 1114, 1115, 1116, 1120, 1290]) {
      const { colors: c, light } = appearanceScene({ ...defaultAppearance, ...pair, intensity: 100 }, date(0, minute));
      assert.ok(parseFloat(light.strength) > 0 && Number(light.rays) > 0);
      const lit = mix(c.surface, c.reflection, parseFloat(light.sheen) / 100);
      for (const bg of [lit, c.sidebar]) {
        for (const ink of [c.text, c.muted, c.link]) {
          assert.ok(backgroundContrast(ink, bg) >= 4.5, `${ink} on ${bg} at ${minute}`);
        }
      }
      assert.ok(backgroundContrast(c["header-detail"], c.bg) >= 4.5);
    }
  }
});

test("the window stays above the page and the shadow follows the light, from dawn to moonlight", () => {
  const [am, noon, dusk, night] = [7, 12, 18, 22].map(hour => scene(hour).light);
  for (const light of [am, noon, dusk, night]) {
    assert.ok(parseFloat(light.y) < 0);
    assert.ok(parseFloat(light.dy) > 0);
    assert.ok(parseFloat(light.focus) > 0 && parseFloat(light.focus) < 100);
    assert.ok(Number.isFinite(Number(light.projection)));
  }
  assert.ok(parseFloat(am.window) < 90 && parseFloat(dusk.window) > 90);
  assert.ok(parseFloat(noon.width) > parseFloat(am.width));
  assert.ok(parseFloat(noon.penumbra) < parseFloat(am.penumbra));
  assert.ok(parseFloat(dusk.blur) > parseFloat(am.blur));
  assert.ok(parseFloat(dusk.dy) > parseFloat(noon.dy));
  assert.ok(parseFloat(night.spread) < parseFloat(noon.spread));
  assert.ok(parseFloat(night.reach) < parseFloat(dusk.reach));
});

test("glazing is opaque with no effect and limits transmission as twilight reaches the text", () => {
  for (const effect of [{ gradient: false }, { intensity: 0 }]) {
    const { light } = appearanceScene({ ...defaultAppearance, ...effect }, date(17));
    assert.equal(light.glass, "100%");
    assert.equal(light.dim, "0%");
    assert.equal(light.line, "0%");
    assert.equal(parseFloat(light.dx), 0);
  }
  const daylight = parseFloat(scene(12).light.glass);
  assert.ok(daylight < 100);
  for (const minute of [1110, 1113, 1114, 1115]) {
    assert.ok(parseFloat(scene(0, minute).light.glass) > daylight);
  }
});

test("silver, pearl and berry retain different highlight and shadow hues under the same window", () => {
  const atNoon = (accent, bg) => appearanceScene({ ...defaultAppearance, ...customPair(accent, bg) }, date(12)).colors;
  const ice = atNoon("#8dbccb", "#111d26");
  const pearl = atNoon("#d0d9d5", "#19262d");
  const berry = atNoon("#cb8497", "#211e22");
  const [iceR, , iceB] = rgb(ice.reflection);
  const [pearlR, pearlG, pearlB] = rgb(pearl.reflection);
  const [berryR, berryG, berryB] = rgb(berry.reflection);
  assert.ok(iceB > iceR);
  assert.ok(pearlR > pearlG && pearlG > pearlB);
  assert.ok(berryR > berryG && berryR > berryB);
  assert.equal(new Set([ice.cold, pearl.cold, berry.cold]).size, 3);
});
