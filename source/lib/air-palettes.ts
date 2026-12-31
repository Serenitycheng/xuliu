import { clamp, components, customPair, tone, type ColorPair } from "./appearance-light.ts";

// A slider position is perceptual lightness, independent of gradient strength.
// Always project from the source hue and chroma. Using the last rendered hex
// would progressively desaturate colors when crossing the sRGB boundary.
const floor = .16, span = .82;
const lightness = (position: number) => floor + span * clamp(position / 100);
export const brightness = (hex: string) => Math.round(100 * clamp((components(hex).l - floor) / span));

export function atBrightness(source: string, position: number) {
  if (position === brightness(source)) return source;
  const { c, h } = components(source, 260, 0);
  return tone(lightness(position), c, h, true);
}

export function brightnessLabel(position: number) {
  if (position < 22) return "深色";
  if (position < 49) return "柔暗";
  if (position < 79) return "中间色";
  if (position < 93) return "浅色";
  return "极浅";
}

export const airPalettes = [
  { label: "雨后青石", pair: customPair("#326778", "#91aab1") },
  { label: "暮色海岸", pair: customPair("#97cbec", "#485f74") },
  { label: "伦敦雾", pair: customPair("#445a78", "#adb5c3") },
  { label: "月岩", pair: customPair("#c1bcdf", "#626270") },
  { label: "橄榄书房", pair: customPair("#4e663d", "#989f86") },
  { label: "松间雨", pair: customPair("#99d6b9", "#405b52") },
  { label: "旧玫瑰", pair: customPair("#903b59", "#c9a8ae") },
  { label: "红茶木", pair: customPair("#efbc92", "#61423f") },
  { label: "麦芽奶茶", pair: customPair("#8e582d", "#dcc5ab") },
  { label: "海盐薄荷", pair: customPair("#28665f", "#cde0d8") },
  { label: "初雪", pair: customPair("#526790", "#f1f3fa") },
  { label: "蓝调深夜", pair: customPair("#93afdf", "#1b2439") },
];

export const airBackgroundLabels = ["深色", "柔暗", "中间色", "浅色", "极浅"];

export function airBackgrounds(accent: string) {
  const { c, h } = components(accent);
  const chroma = clamp(c * .46, .013, .05);
  return [
    tone(.245, chroma * .63, h + 5, true),
    tone(.453, chroma, h + 17, true),
    tone(.712, chroma * .97, h - 8, true),
    tone(.857, chroma * .73, h + 31, true),
    tone(.954, chroma * .42, h - 14, true),
  ];
}

// First suggest a mid tone or a soft shadow near the user's current value.
// Subsequent clicks traverse the whole scale without changing the accent.
export function nextAirBackground(accent: string, base: string) {
  const choices = airBackgrounds(accent);
  const index = choices.indexOf(base);
  if (index < 0) return choices[brightness(base) < 49 ? 1 : 2];
  return choices[(index + 1) % choices.length];
}

// Include all five ranges in each cycle, with extra middle and low-mid choices.
const levels = [.726, .437, .845, .66, .288, .765, .496, .952, .386, .692];
export function airInspiration(index: number, step: number): ColorPair {
  const l = levels[step % levels.length];
  const hue = (index * 137.508 + 30) % 360;
  const offset = Math.sin(index * 2.46) * 30;
  const strength = .035 + .013 * Math.sin(index * 1.39);
  return customPair(
    tone(l < .56 ? .795 : .45, .079 + .023 * Math.cos(index), hue, true),
    tone(l, l > .91 ? strength * .52 : strength, hue + offset, true),
  );
}
