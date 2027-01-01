import assert from "node:assert/strict";
import test from "node:test";
import { airScene } from "../lib/air-appearance.ts";
import {
  airBackgroundLabels, airBackgrounds, airInspiration, airPalettes,
  atBrightness, brightness, brightnessLabel, nextAirBackground,
} from "../lib/air-palettes.ts";
import { components, customPair, defaultAppearance } from "../lib/appearance-light.ts";
import { backgroundContrast } from "../lib/background-appearance.ts";

const range = (hex) => brightnessLabel(brightness(hex));

test("新版灵感优先展示中间色与柔暗，随机搭配仍覆盖五档", () => {
  const backgrounds = airPalettes.map(({ pair }) => pair.background.color);
  assert.equal(new Set(backgrounds).size, 12);
  for (const label of ["中间色", "柔暗"]) {
    assert.equal(backgrounds.filter(hex => range(hex) === label).length, 4);
  }
  const cycle = Array.from({ length: 10 }, (_, i) => range(airInspiration(71 + i, i).background.color));
  assert.deepEqual(new Set(cycle), new Set(airBackgroundLabels));
  assert.equal(cycle.filter(label => label === "中间色" || label === "柔暗").length, 7);
});

test("推荐背景与自动搭配按明度轮换，保留主题色选择", () => {
  for (const accent of ["#ffffff", "#000000", "#32a678", "#405bd7"]) {
    const choices = airBackgrounds(accent);
    assert.deepEqual(choices.map(range), airBackgroundLabels);
    assert.equal(range(nextAirBackground(accent, "#fefefe")), "中间色");
    assert.equal(range(nextAirBackground(accent, "#010101")), "柔暗");
    choices.forEach((hex, i) => assert.equal(nextAirBackground(accent, hex), choices[(i + 1) % choices.length]));
  }
});

test("从原色调节明暗可以无损返回，画布明度连续，时段不改变控件色和文字极性", () => {
  for (const source of ["#768998", "#ff0000", "#00ff00", "#0000ff", "#ff00ff", "#888888"]) {
    assert.equal(atBrightness(source, brightness(source)), source);
    let previous;
    for (let step = 0; step <= 100; step++) {
      const hex = atBrightness(source, step);
      assert.equal(brightness(hex), step);
      const settings = { ...defaultAppearance, ...customPair(source, hex), intensity: 100 };
      const day = airScene(settings, new Date(2026, 11, 31, 12));
      const lightness = components(day.colors.bg).l;
      if (previous !== undefined) {
        assert.ok(lightness >= previous - .001 && lightness - previous < .02, source + " at " + step);
      }
      previous = lightness;
      const night = airScene(settings, new Date(2026, 11, 31, 2));
      assert.equal(day.dark, night.dark);
      assert.equal(day.colors.accent, night.colors.accent);
      for (const { colors } of [day, night]) {
        for (const fill of ["surface", "bg", "sidebar", "soft", "selected"]) {
          for (const ink of ["text", "muted", "link", "danger"]) {
            assert.ok(backgroundContrast(colors[ink], colors[fill]) >= 4.5, [source, step, ink, fill].join(" "));
          }
        }
        assert.ok(backgroundContrast(colors["clock-on"], colors.surface) >= 4.5);
        assert.ok(backgroundContrast(colors["on-accent"], colors.accent) >= 4.5);
        assert.ok(backgroundContrast(colors.accent, colors.bg) >= 3);
      }
    }
  }
});

test("各配色的卡片正文、辅助文字和操作文字在昼夜光影下均可读", () => {
  for (const { pair } of airPalettes) {
    for (const hour of [1, 6, 12, 17, 20]) {
      const { colors } = airScene({ ...defaultAppearance, ...pair, gradient: true, intensity: 100, variation: "daylight" },
        new Date(2027, 0, 1, hour));
      for (const fill of ["surface", "soft"]) {
        for (const ink of ["text", "paper-muted", "paper-faint", "paper-link"]) {
          assert.ok(backgroundContrast(colors[ink], colors[fill]) >= 4.5, [pair.background.color, hour, ink, fill].join(" "));
        }
      }
      assert.notEqual(colors["paper-faint"], colors["paper-muted"]);
    }
  }
});
