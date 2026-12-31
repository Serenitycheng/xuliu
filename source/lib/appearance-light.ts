import { backgroundColor, backgroundContrast, linearChannel, luminance, mix, normalizeBackgroundSettings, readable, rgb, surfaceInk, type BackgroundPreference } from "./background-appearance.ts";
import { normalizeSavedColor } from "./saved-colors.ts";

export type ColorPair = { themeColor: string; background: BackgroundPreference };
export type Variation = "fixed" | "wander" | "daylight";
export type Appearance = ColorPair & { gradient: boolean; intensity: number; variation: Variation; brightnessSource?: string };
export const interfaceColorKey = "xuliu-interface-color";
export const designModeKey = "xuliu-design-mode-v2";
export const defaultAppearance: Appearance = {
  themeColor: "#385c79", background: { mode: "custom", color: "#e7eff7" },
  gradient: true, intensity: 68, variation: "daylight",
};

export function normalizeAppearance(raw: unknown, theme: unknown): Appearance {
  const item = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const { gradient, ...background } = item.mode === "dark" || item.mode === "light" || item.mode === "custom" || item.mode === "gradient"
    ? normalizeBackgroundSettings(item) : { ...defaultAppearance.background, gradient: defaultAppearance.gradient };
  return {
    themeColor: normalizeSavedColor(theme) || defaultAppearance.themeColor,
    background, gradient,
    intensity: typeof item.intensity === "number" && Number.isFinite(item.intensity) ? Math.round(clamp(item.intensity, 0, 100)) : defaultAppearance.intensity,
    variation: item.variation === "fixed" || item.variation === "wander" ? item.variation : "daylight",
  };
}

export function backgroundSettings({ background, gradient, intensity, variation }: Appearance) {
  return { ...background, gradient, intensity, variation };
}

export function customPair(themeColor: string, color: string): ColorPair {
  return { themeColor, background: { mode: "custom", color } };
}

export const clamp = (x: number, min = 0, max = 1) => Math.max(min, Math.min(max, x));
function smooth(min: number, max: number, x: number) {
  const t = clamp((x - min) / (max - min));
  return t * t * (3 - 2 * t);
}

// OKLCH keeps hue changes independent of the lightness of the chosen color.
export function components(hex: string, neutralHue = 233, threshold = .01) {
  const [r, g, b] = rgb(hex).map(value => linearChannel(value / 255));
  const l = Math.cbrt(.41222147 * r + .53633254 * g + .05144599 * b);
  const m = Math.cbrt(.2119035 * r + .68069955 * g + .10739696 * b);
  const s = Math.cbrt(.08830246 * r + .28171884 * g + .6299787 * b);
  const x = 1.9779985 * l - 2.4285922 * m + .4505937 * s;
  const y = .025904 * l + .7827718 * m - .8086758 * s;
  const c = Math.hypot(x, y);
  return { l: .21045426 * l + .79361779 * m - .00407205 * s, c, h: c < threshold ? neutralHue : Math.atan2(y, x) * 180 / Math.PI };
}

function linearChannels(lightness: number, chroma: number, hue: number) {
  const a = chroma * Math.cos(hue * Math.PI / 180);
  const b = chroma * Math.sin(hue * Math.PI / 180);
  const l = (lightness + .39633778 * a + .21580376 * b) ** 3;
  const m = (lightness - .10556135 * a - .06385417 * b) ** 3;
  const s = (lightness - .08948418 * a - 1.29148555 * b) ** 3;
  return [4.0767417 * l - 3.30771159 * m + .23096993 * s, -1.268438 * l + 2.6097574 * m - .3413194 * s, -.00419609 * l - .70341861 * m + 1.7076147 * s];
}

export function tone(lightness: number, chroma: number, hue: number, mapGamut = false) {
  let channels = linearChannels(lightness, chroma, hue);
  // Reduce chroma before clipping so vivid accents retain their chosen hue.
  if (mapGamut && !inGamut(channels)) {
    let low = 0, high = chroma;
    for (let i = 0; i < 9; i++) {
      const mid = (low + high) / 2;
      if (inGamut(linearChannels(lightness, mid, hue))) low = mid;
      else high = mid;
    }
    channels = linearChannels(lightness, low, hue);
  }
  return "#" + channels.map(v => {
    const channel = v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055;
    return Math.round(255 * clamp(channel)).toString(16).padStart(2, "0");
  }).join("");
}

function inGamut(channels: number[]) {
  return channels.every(channel => channel >= -.000001 && channel <= 1.000001);
}

export function matchingBackgrounds(accent: string) {
  const { h, c } = components(accent);
  const vivid = clamp(c * .32, .016, .039);
  // Alternatives include ink and tinted charcoal even for a light theme color.
  return [
    tone(.945, vivid, h - 5), tone(.937, vivid * .85, h + 33), tone(.954, .019, h + 156),
    tone(.275, .012 + vivid * .87, h + 24), tone(.19, vivid * .48, h - 21),
  ];
}

export function nextBackground(accent: string, base: string) {
  const choices = matchingBackgrounds(accent).filter(color => darkColor(color) === darkColor(base));
  return choices[(choices.indexOf(base) + 1) % choices.length];
}

export function inspiration(index: number, current?: ColorPair) {
  const hue = (index * 137.508 + 30) % 360;
  const shift = [-17, 32, 9, -38, 26, 8, 38, -14][index % 8];
  if (current && darkColor(backgroundColor(current.background))) {
    // Light mineral tones on tinted ink. Vary the value contrast as well as the hue.
    return customPair(tone(.78 + .06 * Math.sin(index * 2.46), .064 + .026 * Math.cos(index * 1.39), hue),
      tone(.23 + .045 * Math.cos(index * .9), .021 + .009 * Math.sin(index), hue + shift));
  }
  return customPair(tone(.45 + .045 * Math.sin(index * 2.46), .082 + .02 * Math.cos(index * 1.39), hue),
    tone(.941 + .015 * Math.cos(index * .9), .023 + .009 * Math.sin(index), hue + shift));
}

// Convert only the local calendar fields. A daylight saving change must not skip or repeat a palette.
export function localDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}

export function roam(pair: ColorPair, day: number) {
  const bg = backgroundColor(pair.background);
  const accent = components(pair.themeColor, components(bg).h);
  const base = components(bg, accent.h);
  const shift = Math.sin(day * 1.91) * 24 + Math.sin(day * .91) * 9;
  const warm = Math.sin(day * 2.391);
  return customPair(
    tone(clamp(accent.l + .042 * warm, .27, .89), clamp(accent.c + .018 * Math.sin(day * .94), .037, .18), accent.h + shift),
    tone(clamp(base.l + .011 * warm, .16, .965), clamp(base.c + .01 * Math.cos(day * 1.71), .015, .11), base.h + shift * 1.35 + 14 * warm),
  );
}

// Local hour, ambient darkness and warmth of the incident light.
// The light travels east to west, then returns through the night without a midnight jump.
const lightStops = [
  [0, 1, 0], [4.5, .94, .12], [5.45, .49, .78], [6.25, .12, 1],
  [8, .02, .44], [12.5, 0, .08], [15.5, .01, .28], [17.6, .10, .9],
  [18.2, .29, 1], [18.85, .65, .72], [19.8, .91, .23], [22.5, .99, .02], [24, 1, 0],
];

function lightAt(hour: number) {
  const i = lightStops.findIndex(([h], index) => index > 0 && h >= hour);
  const start = lightStops[i - 1], end = lightStops[i];
  const t = smooth(start[0], end[0], hour);
  const angle = (hour - 6) * Math.PI / 12;
  return {
    night: start[1] + (end[1] - start[1]) * t,
    warmth: start[2] + (end[2] - start[2]) * t,
    position: .5 - .215 * Math.cos(angle),
    height: Math.abs(Math.sin(angle)),
  };
}

export function phaseName(hour: number) {
  if (hour < 4.5 || hour >= 22) return "深夜";
  if (hour < 5.6) return "破晓";
  if (hour < 7.5) return "清晨";
  if (hour < 11) return "上午";
  if (hour < 14) return "正午";
  if (hour < 16.7) return "午后";
  if (hour < 18.15) return "黄昏";
  return hour < 19.5 ? "暮色" : "入夜";
}

const darkColor = (color: string) => luminance(color) < .179;
const foreground = (color: string) => darkColor(color) ? "#ffffff" : "#000000";
const percent = (fraction: number) => Math.round(fraction * 100000) / 1000 + "%";

// Interpolate on the short arc, including color pairs on opposite sides of red.
export function towardHue(start: number, end: number, amount: number) {
  return start + (((end - start) % 360 + 540) % 360 - 180) * amount;
}

export function appearanceScene(settings: Appearance, date: Date) {
  const pair = settings.variation === "wander" ? roam(settings, localDay(date)) : settings;
  const accent = pair.themeColor, base = backgroundColor(pair.background);
  const a = components(accent, components(base).h);
  const b = components(base, a.h);
  const daylight = settings.variation === "daylight";
  const hour = daylight ? date.getHours() + date.getMinutes() / 60 : 12;
  const { night, warmth, position, height } = daylight ? lightAt(hour)
    : { night: 0, warmth: 0, position: .61, height: .7 };
  const strength = settings.gradient ? settings.intensity / 100 : 0;
  const darkBase = darkColor(base);
  const hue = towardHue(b.h, a.h, .28);
  const lightHue = towardHue(a.h, b.h, .13);
  const chroma = clamp(.02 + a.c * .82, .034, .113);

  // Keep the pigment of the chosen pair in the midtones between daylight and ink.
  // The reading surface catches the last light a little longer than the sky.
  const inkBase = tone(.19, clamp(b.c * .5 + .016, .017, .038), hue);
  const twilight = Math.sin(night * Math.PI);
  const skyFade = smooth(.06, .78, night);
  const ambient = darkBase ? mix(base, "#000000", .12 * night)
    : mix(mix(base, inkBase, skyFade), tone(.93 - .71 * skyFade, chroma, hue + 15), twilight * .73);
  const paperFade = darkBase ? 1 : smooth(.4, .6, night);
  const dayPaper = mix(mix("#ffffff", base, .12), tone(.975, .035, 78), warmth * .34);
  const nightPaper = darkBase
    ? mix(base, tone(.27, .025, hue), .28 + .6 * smooth(.045, .17, luminance(base)))
    : tone(.232, .028, hue);
  const paper = mix(mix(dayPaper, nightPaper, paperFade), tone(.99 - .75 * paperFade, chroma, hue + 12), .77 * Math.sin(paperFade * Math.PI));
  const dark = darkColor(paper);
  const coverage = smooth(.039, .161, Math.abs(luminance(paper) - .179));
  const rail = 1 - .32 * coverage * (1 - Math.abs(luminance(ambient) - luminance(paper)));

  // Both the glass and the space behind it use the same off-screen source.
  // Keep a hint of the chosen hue even when the sun is low or the moon is up.
  const side = (position - .5) / .215;
  const west = smooth(.4, .71, position);
  const high = height * (1 - night);
  const oblique = (1 - height) * (1 - night * .78);
  const moon = smooth(.52, .99, night);
  const amber = warmth ** 1.35 * (1 - moon);
  const pearl = 1 - smooth(.012, .063, a.c);
  const drift = (h: number, goal: number, spread: number) => h + spread * Math.sin((goal - h) * Math.PI / 180);
  // Turn shadows towards indigo and highlights towards gold without a hue
  // discontinuity at their opposite colors. Near-neutral pairs catch champagne.
  const coolHue = drift(lightHue, 292, 44 - 20 * pearl);
  const warmHue = drift(lightHue, 72, 21);
  const cold = tone(dark ? .605 : .725, chroma * .98, coolHue);
  const warm = mix(tone(dark ? .82 : .83, chroma * .85, warmHue), tone(.915, .046, 84), pearl * .86);
  const edge = tone(.973, .015, lightHue);
  const sun = tone(.84, .125, 79 - west * 39);
  const silver = tone(.866, .046 + chroma * .21, towardHue(lightHue, coolHue, .66));
  const flare = mix(mix(edge, tone(.962, .069, 85 - west * 18), amber), silver, moon * .48);
  const daylightColor = mix(tone(.795, chroma * 1.44, warmHue), warm, .18 + .53 * pearl);
  const glow = mix(mix(daylightColor, sun, amber), silver, moon * .83);
  const skyHue = towardHue(hue, lightHue, .59);
  const level = components(ambient).l;
  const sky = tone(.237 + .59 * level, chroma * .9, drift(skyHue, 293, 11 + warmth * 19));
  const shade = tone(clamp(level - .117, .12, .81), chroma * .54, coolHue);
  const reflection = mix(mix(mix(warm, sun, amber * .84), silver, moon * .86), flare, dark ? .26 : .05);
  // CSS gradients are centered on their bounding box. Compensate for the
  // projected height to keep the light near the heading on any aspect ratio.
  const tilt = Math.sin(side * 1.54) * (32 + west * 13) + 13 * moon;
  const incidence = Math.sin(tilt * Math.PI / 180);
  const focus = position + .057 - .05 * west;
  const projection = (.5 - focus) * Math.abs(incidence) - .36 * incidence;
  const card = strength * coverage;
  const sheen = card * (dark ? .345 : .395) * (1 - moon * .39);
  const bounce = card * (dark ? .228 : .26) * (1 - moon * .29);
  // During twilight the sky and reading surface cross the ink threshold at
  // different times. Let the glass frost over until their tones agree again.
  const room = 1 - smooth(.14, .46, Math.abs(luminance(paper) - luminance(ambient)));
  const transmission = card * (dark ? .265 - .11 * amber : .38 * smooth(.295, .66, luminance(paper))) * room * (1 - moon * .14);
  const shadow = tone(dark ? .123 : .255, chroma * .52, coolHue);
  const soft = mix(paper, foreground(paper), .047 * coverage);
  const button = daylight && backgroundContrast(accent, paper) < 3
    ? tone(dark ? .766 : .43, chroma, lightHue) : accent;
  // Include the brightest part of the reflection behind labels, not just plain paper.
  const through = mix(paper, glow, transmission * strength * .25);
  const underText = mix(mix(through, reflection, sheen * .84), flare, bounce * .32);
  const inShade = mix(mix(paper, mix(ambient, shade, .83), transmission), shade, transmission * .27);
  // Even a solid fill may differ by a channel or two after compositing.
  const tinted = mix(paper, foreground(paper), Math.max(.009, .13 * coverage));
  const surfaces = [paper, soft, underText, inShade, mix(paper, cold, bounce), tinted].map(luminance);
  const ink = surfaceInk(paper, mix(button, foreground(paper), dark ? .12 : .08), dark, surfaces,
    tone(dark ? .956 : .255, .012, hue));
  const onButton = readable(tone(darkColor(button) ? .99 : .17, .015, hue), [luminance(button)], 4.5, foreground(button));
  const headInk = readable(tone(darkColor(ambient) ? .97 : .243, .017, hue), [luminance(ambient)], 7, foreground(ambient));
  const headDetail = readable(mix(headInk, ambient, .17), [luminance(ambient)], 6, foreground(ambient));
  return {
    pair, dark, hour,
    colors: {
      bg: ambient, surface: paper, soft, sidebar: mix(ambient, paper, rail),
      text: ink.text, muted: ink.muted, faint: ink.faint, line: mix(ink.text, paper, .86), "line-strong": ink.strongLine,
      danger: ink.danger, income: ink.income, expense: ink.expense, link: ink.link,
      accent: button, "on-accent": onButton, header: headInk, "header-detail": headDetail, cold, warm, flare, sky, shade, glow,
      reflection, edge, shadow,
    },
    light: {
      strength: percent(strength), card: percent(card), rail: percent(rail), tint: percent(.12 * coverage),
      ground: percent(strength * smooth(.014, .14, Math.abs(luminance(ambient) - .179))),
      rim: `color-mix(in srgb, ${edge} ${percent(dark ? .15 : .79)}, transparent)`,
      sky: percent(strength * (.47 + level * .31)),
      glow: percent(strength * (.50 + .43 * amber - .21 * moon)),
      sheen: percent(sheen), bounce: percent(bounce), line: percent(card * (dark ? .81 : 1) * (1 - moon * .23)),
      glass: percent(1 - transmission), dim: percent(transmission * .22),
      penumbra: percent((dark ? .31 : .107) * (1 - .8 * smooth(.92, 1, high))),
      shadow: percent((dark ? .27 : .128) * (1 + west * oblique * .34 - high * .27)),
      stars: String(strength * moon * .68),
      rays: String(strength * (.77 + .17 * oblique - .31 * high - .33 * moon)),
      x: percent(position), y: `${-32 - height * 75}px`,
      angle: `${180 + side * 51}deg`,
      // As the sun rises the opening widens, then narrows to moonlight.
      width: percent(.405 + high * .355 - moon * .114),
      reach: `${415 + high * 172 + west * oblique * 80 - moon * 103}px`,
      window: `${90 + tilt}deg`,
      focus: percent(focus), projection: String(projection),
      spread: percent(.14 + high * .092 - moon * .049),
      dx: `${-side * (2 + oblique * (4 + west * 4)) * strength}px`,
      dy: `${4 + (2 + oblique * (4 + 5 * west) - moon * 1.5) * strength}px`,
      blur: `${14 + strength * (8 + oblique * (5 + 10 * west) - moon * 3)}px`,
    },
  };
}
