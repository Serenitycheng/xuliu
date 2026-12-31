const backgroundModes = ["light", "dark", "custom"] as const;
export type BackgroundMode = typeof backgroundModes[number];
export type BackgroundPreference = { mode: BackgroundMode; color: string };
export type BackgroundSettings = BackgroundPreference & { gradient: boolean };
export const backgroundStorageKey = "xuliu-background-v1";
export const backgroundColorsStorageKey = "xuliu-saved-background-colors-v1";
const backgroundColorDefaultsKey = "xuliu-background-color-defaults-v1";
export const defaultBackground: BackgroundPreference = { mode: "light", color: "#e9eeeb" };

export function isBackgroundMode(value: unknown): value is BackgroundMode {
  return backgroundModes.some((mode) => mode === value);
}

export function normalizeBackgroundColors(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((color): color is string => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color.trim())).map((color) => color.trim().toLowerCase()))];
}

export function loadSavedBackgroundColors(storage: Pick<Storage, "getItem" | "setItem">): string[] {
  const colors = normalizeBackgroundColors(JSON.parse(storage.getItem(backgroundColorsStorageKey) ?? "[]"));
  if (storage.getItem(backgroundColorDefaultsKey) === "1") return colors;
  const next = normalizeBackgroundColors([...colors, "#1a2122"]);
  storage.setItem(backgroundColorsStorageKey, JSON.stringify(next));
  storage.setItem(backgroundColorDefaultsKey, "1");
  return next;
}

export function normalizeBackground(value: unknown): BackgroundPreference {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...defaultBackground };
  const raw = value as Record<string, unknown>;
  const mode = raw.mode === "gradient" ? "custom" : isBackgroundMode(raw.mode) ? raw.mode : "light";
  const color = typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color.toLowerCase() : defaultBackground.color;
  return { mode, color };
}

export function normalizeBackgroundSettings(value: unknown): BackgroundSettings {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const gradient = typeof raw.gradient === "boolean" ? raw.gradient : raw.mode === "gradient";
  return { ...normalizeBackground(value), gradient };
}

export const rgb = (color: string) => [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16));
export const mix = (base: string, target: string, amount: number) => {
  const targetRgb = rgb(target);
  return "#" + rgb(base).map((value, index) => Math.round(value * (1 - amount) + targetRgb[index] * amount).toString(16).padStart(2, "0")).join("");
};
export const linearChannel = (value: number) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
export const luminance = (color: string) => rgb(color).map((value) => linearChannel(value / 255)).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
const contrastRatio = (first: number, second: number) => (Math.max(first, second) + .05) / (Math.min(first, second) + .05);
export function backgroundContrast(first: string, second: string) {
  return contrastRatio(luminance(first), luminance(second));
}

export function readable(color: string, surfaceLuminances: number[], minimum: number, foreground: string) {
  for (let step = 0; step <= 20; step++) {
    const candidate = mix(color, foreground, step / 20);
    const candidateLuminance = luminance(candidate);
    if (surfaceLuminances.every((surface) => contrastRatio(candidateLuminance, surface) >= minimum)) return candidate;
  }
  return foreground;
}

export function backgroundColor(settings: BackgroundPreference) {
  return settings.mode === "light" ? "#f4f5f2" : settings.mode === "dark" ? "#171c20" : settings.color;
}

export function backgroundPalette(preference: BackgroundPreference, accent = "#718c7c", gradient = false) {
  const settings = normalizeBackground(preference);
  if (settings.mode === "light" && !gradient) return null;
  const background = backgroundColor(settings);
  const dark = backgroundContrast("#ffffff", background) >= backgroundContrast("#000000", background);
  const surfaceTarget = dark && luminance(background) > .10 ? "#000000" : "#ffffff";
  const paper = mix(background, surfaceTarget, dark ? .045 : .88);
  const soft = mix(background, surfaceTarget, dark ? .085 : .70);
  const foreground = dark ? "#ffffff" : "#000000";
  const themeColor = /^#[0-9a-f]{6}$/i.test(accent) ? accent : "#718c7c";
  const foregroundLuminance = luminance(foreground);
  const gradientTint = gradient
    ? readable(mix(background, foreground, .18), [foregroundLuminance], 4.5, background)
    : background;
  const gradientAccent = gradient
    ? readable(mix(gradientTint, themeColor, .26), [foregroundLuminance], 4.5, gradientTint)
    : background;
  const surfaces = [background, paper, soft, gradientTint, gradientAccent].map(luminance);
  return {
    background, paper, soft, dark, gradientTint, gradientAccent,
    sidebar: mix(background, dark ? "#000000" : "#ffffff", dark ? .08 : .38),
    ...surfaceInk(background, themeColor, dark, surfaces),
  };
}

export function surfaceInk(background: string, themeColor: string, dark: boolean, surfaces: number[], preferred?: string) {
  const foreground = dark ? "#ffffff" : "#000000";
  const text = readable(preferred ?? (dark ? "#e9edf0" : "#28312c"), surfaces, 4.5, foreground);
  return {
    text,
    muted: readable(mix(text, background, .34), surfaces, 4.5, foreground),
    faint: readable(mix(text, background, .44), surfaces, 4.5, foreground),
    line: mix(text, background, .78),
    strongLine: mix(text, background, .62),
    link: readable(themeColor, surfaces, 4.5, foreground),
    danger: readable("#bf514b", surfaces, 4.5, foreground),
    income: readable("#4d8063", surfaces, 4.5, foreground),
    expense: readable("#a05f59", surfaces, 4.5, foreground),
  };
}
