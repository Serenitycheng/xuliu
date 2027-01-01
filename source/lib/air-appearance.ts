import { clamp, components, localDay, roam, tone, towardHue, type Appearance } from "./appearance-light.ts";
import { backgroundColor, luminance, mix, readable, surfaceInk } from "./background-appearance.ts";

// Minute of local day, horizontal position, exposure, warmth, blue skylight, low sun.
const daylight = [
  [0, .30, .76, 0, .92, -.10], [240, .23, .72, .02, .86, -.08],
  [315, .13, .79, .20, .62, .18], [385, .10, .96, .88, .30, .92],
  [510, .18, 1.02, .47, .09, .42], [645, .34, 1.06, .13, .15, .15],
  [760, .50, 1.09, .04, .12, 0], [930, .71, 1.02, .36, .06, .24],
  [1055, .85, .98, 1, .16, 1], [1110, .87, .92, .83, .46, .88],
  [1180, .72, .88, .16, 1, .40], [1305, .39, .83, 0, .94, .12],
  [1440, .30, .76, 0, .92, -.10],
];

function atmosphere(minute: number) {
  let i = 1;
  while (minute > daylight[i][0]) i++;
  const a = daylight[i - 1], b = daylight[i];
  const t = (minute - a[0]) / (b[0] - a[0]);
  const weight = t * t * (3 - 2 * t);
  return a.slice(1).map((v, k) => v + (b[k + 1] - v) * weight);
}

const white = "#ffffff";
const spectral = (l: number, c: number, h: number) => tone(l, c, h, true);
const percent = (v: number) => Math.round(v * 10000) / 100 + "%";

export function airScene(settings: Appearance, date: Date) {
  // Use the same daily pair as the swatches, pin action and saved favorites.
  const pair = settings.variation === "wander" ? roam(settings, localDay(date)) : settings;
  const level = settings.gradient ? settings.intensity / 100 : 0;
  const live = settings.variation === "daylight" && level > 0;
  const minute = live ? date.getHours() * 60 + date.getMinutes() : 720;
  const [x, power, warm, cool, low] = live ? atmosphere(minute) : [.20, 1, .08, .10, .26];
  const base = backgroundColor(pair.background);
  const a = components(pair.themeColor, 260, .004);
  const b = components(base, a.h, .003);
  const pigment = clamp((a.c - .004) / .052), ground = clamp((b.c - .001) / .021);
  // Keep the selected lightness on the canvas. Reserve a little contrast
  // around the black/white text crossover; do not remap the two entire ranges.
  const skyChroma = Math.min(b.c, .092);
  const baseY = luminance(spectral(b.l, skyChroma, b.h));
  const dark = baseY < .179;
  const lightRoom = clamp(Math.abs(baseY - .179) / .13);
  const ambientL = clamp(b.l, .145, .982);
  const skyL = clamp(ambientL + .05 * (power - 1) * level * lightRoom, .13, .986);
  const bg = spectral(skyL, skyChroma, b.h);

  // A muted version of the same pigment gives the paper and rail their
  // color. At dusk only the exposure changes, never the chosen text polarity.
  const neutral = (l: number) => spectral(l, .004 * clamp(ground + pigment), 264);
  const material = (l: number, fraction: number) =>
    spectral(l, Math.min(.044, b.c * fraction), b.h);
  const paperL = dark ? .17 + skyL * .46 : .996 - .30 * ((1 - skyL) / .43) ** 1.8;
  const paper = material(paperL, dark ? .54 : .38);
  const sidebar = material(dark ? .129 + .52 * skyL : .197 + .795 * skyL, .59);
  const foreground = dark ? white : "#000000";
  const text = readable(neutral(dark ? .964 : .235), [luminance(bg)], 6, foreground);
  const soft = mix(paper, text, dark ? .074 : .044);

  const hue = a.c > .004 ? a.h : b.h;
  const family = towardHue(b.h, hue, b.c > .003 ? .23 * pigment : 1);
  const rad = Math.PI / 180;
  const blue = clamp((Math.cos((hue - 233) * rad) - .78) / .18) * pigment;
  const actionHue = towardHue(hue, 258, .37 * blue);
  const chroma = Math.min(dark ? .162 : .202, a.c * (1 + pigment * (dark ? .62 : 1.02) + blue * .61));
  const action = (l: number, scale = 1) => spectral(l, scale * chroma, actionHue);
  const tint = dark ? action(clamp(.793 + (a.l - .74) * .32, .756, .891))
    : readable(action(clamp(.559 + (a.l - .49) * .21, .445, .583)), [1], 4.82, "#000000");
  // Size the accent's contrast margin for the full day so the control
  // color never steps between different values as the clock advances.
  const canvasY = luminance(spectral(ambientL, skyChroma, b.h));
  const accent = readable(tint, [canvasY], 3.35, foreground);
  const onAccent = dark ? readable(action(.187, .145), [luminance(accent)], 6, "#000000") : white;

  const carrier = clamp(pigment * .84 + ground * .47);
  const skyHue = towardHue(family, actionHue, .64);
  const sunlight = spectral(.87, .093, minute < 720 ? 69 : 42);
  const sky = spectral(.824, Math.min(.129, .078 * carrier + .39 * chroma), skyHue);
  const beam = mix(mix(sky, spectral(.812, .10, 251), .36 * cool), sunlight, .77 * warm);
  const angle = Math.sin((skyHue - 143) * rad);
  const cold = mix(spectral(.738, .087 * carrier, skyHue + 39 * angle), beam, .21);
  const glow = mix(beam, action(.821, .78), .24);
  const printHue = towardHue(family, actionHue, .31);
  const print = (l: number, c: number, k: number) => spectral(l, c * carrier, printHue + k * angle);

  const exposure = level * power;
  // Reduce the ambient wash at intermediate values where a bright beam
  // behind a label would otherwise make white text illegible.
  const skyAmount = exposure * (dark ? .19 : .16) * lightRoom;
  const bounceAmount = level * (dark ? .095 : .12) * lightRoom;
  const top = mix(bg, beam, skyAmount);
  const bottom = mix(bg, cold, bounceAmount);
  const selected = mix(sidebar, accent, dark ? .16 : .10);
  const reading = [paper, soft, mix(soft, accent, .08), mix(paper, glow, dark ? .17 : .04)].map(luminance);
  const surfaces = [...reading, ...[bg, sidebar, selected, top, bottom].map(luminance)];
  const ink = (hex: string, minimum = 4.65) => readable(hex, surfaces, minimum, foreground);
  const { income, expense } = surfaceInk(paper, accent, dark, surfaces);
  // Panels never sit directly on the brightest part of the sky. Compute
  // secondary text against their actual fills, including hover and soft rows.
  const panelInk = (minimum: number) => readable(paper, reading, minimum, ink(text));
  return {
    dark,
    colors: {
      bg, sidebar, surface: paper, soft, text: ink(text), accent, "on-accent": onAccent, income, expense,
      "paper-muted": panelInk(5.25), "paper-faint": panelInk(4.56),
      "paper-link": readable(action(dark ? .79 : .51, .98), reading, 4.85, foreground),
      muted: ink(neutral(dark ? .811 : .452)), faint: ink(neutral(dark ? .777 : .488)),
      link: ink(action(dark ? .841 : .46, .91)), danger: ink(dark ? "#ffa69d" : "#b0282f"),
      line: mix(paper, text, dark ? .125 : .105), "line-strong": ink(neutral(dark ? .665 : .562), 3),
      header: ink(text), "header-detail": ink(mix(neutral(dark ? .811 : .452), accent, .16)),
      cold, warm: glow, glow: beam, shadow: neutral(dark ? .074 : .305),
      flare: mix(white, beam, dark ? .19 : .065), reflection: mix(neutral(.944), glow, dark ? .55 : .32),
      selected,
      clock: ink(neutral(dark ? .918 : .318)), "clock-on": readable(dark ? mix(accent, white, .46) : action(.369, .89), reading, 4.8, foreground),
      "poem-top": dark ? mix(print(.382, .070, -12), beam, .134) : mix(print(.928, .043, -14), beam, .17),
      "poem-mid": dark ? print(.412, .056, 23) : print(.901, .039, 25),
      "poem-base": dark ? print(.321, .078, 47) : print(.842, .061, 49),
      "poem-ink": dark ? neutral(.993) : print(.267, .049, 26),
      "poem-sub": dark ? neutral(.943) : print(.346, .045, 26),
    },
    light: {
      x: percent(x), y: (-92 + low * 86) + "px", strength: percent(exposure),
      sky: percent(skyAmount), bounce: percent(bounceAmount),
      sheen: percent(exposure * (dark ? .075 : .026)), card: percent(level * .55),
      tint: dark ? "14%" : "8.1%", rail: "90%", rim: "transparent",
      dx: ((.5 - x) * 7 * level) + "px", dy: (3 + low * 3 * level) + "px",
      blur: (14 + 6 * level) + "px", shadow: dark ? "13%" : "5%",
    },
  };
}
