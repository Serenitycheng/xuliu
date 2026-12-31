"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from "react";
import { atBrightness, brightness } from "@/lib/air-palettes";
import { airScene } from "@/lib/air-appearance";
import { backgroundStorageKey } from "@/lib/background-appearance";
import { appearanceScene, backgroundSettings, defaultAppearance, designModeKey, interfaceColorKey, localDay, normalizeAppearance, type Appearance } from "@/lib/appearance-light";
import { normalizeSavedColor } from "@/lib/saved-colors";
import "./background-appearance.css";
import "./air-appearance.css";

type Finish = "air" | "original";
const finishKey = "xuliu-finish-v1";
const airKey = "xuliu-air-appearance-v1";
const legacyThemesKey = "xuliu-paper-page-colors";
const AppearanceContext = createContext<{
  finish: Finish;
  switchFinish: () => void;
  previewMinute: number | null;
  previewLight: (minute: number | null) => void;
  settings: Appearance;
  now: Date;
  choose: (value: Appearance) => boolean;
} | null>(null);
const ClassicFallbackContext = createContext<(accent: string) => void>(() => {});

function readAppearance(classicFallback: string) {
  let raw: unknown;
  try { raw = JSON.parse(localStorage.getItem(backgroundStorageKey) ?? "null"); } catch { /* Ignore a damaged preference only. */ }
  let accent = normalizeSavedColor(localStorage.getItem(interfaceColorKey));
  if (!accent) {
    try { accent = normalizeSavedColor(JSON.parse(localStorage.getItem(legacyThemesKey) ?? "null")?.today); } catch { /* Ignore damaged legacy data. */ }
    if (!accent && localStorage.getItem(designModeKey) === "classic") accent = classicFallback;
  }
  return normalizeAppearance(raw, accent);
}

function readAirSettings(original: Appearance): Appearance {
  try {
    const raw = JSON.parse(localStorage.getItem(airKey) ?? "null");
    if (raw && normalizeSavedColor(raw.themeColor)) {
      const settings = normalizeAppearance(raw, raw.themeColor);
      const source = normalizeSavedColor(raw.brightnessSource);
      const { mode, color } = settings.background;
      if (source && mode === "custom" && atBrightness(source, brightness(color)) === color) {
        settings.brightnessSource = source;
      }
      return settings;
    }
    if (!localStorage.getItem(backgroundStorageKey)) return { ...original, intensity: 72 };
  } catch { /* Fall back to the previous palette without modifying it. */ }
  return original;
}

function saveAirSettings(value: Appearance) {
  localStorage.setItem(airKey, JSON.stringify({ ...backgroundSettings(value), themeColor: value.themeColor, brightnessSource: value.brightnessSource }));
}

function applyAppearance(settings: Appearance, now: Date, finish: Finish) {
  const root = document.documentElement;
  const { colors, dark, light } = finish === "air" ? airScene(settings, now) : appearanceScene(settings, now);
  root.dataset.finish = finish;
  root.dataset.background = settings.background.mode;
  root.dataset.variation = settings.variation;
  root.toggleAttribute("data-background-gradient", settings.gradient && settings.intensity > 0);
  root.style.colorScheme = dark ? "dark" : "light";
  for (const [name, value] of Object.entries(colors)) root.style.setProperty("--appearance-" + name, value);
  for (const [name, value] of Object.entries(light)) root.style.setProperty("--light-" + name, value);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", colors.bg);
}

export function BackgroundAppearanceProvider({ children }: { children: React.ReactNode }) {
  const [previewMinute, previewLight] = useState<number | null>(null);
  const [finish, setFinish] = useState<Finish>("air");
  const [original, setOriginal] = useState(defaultAppearance);
  const [air, setAir] = useState(defaultAppearance);
  const settings = finish === "air" ? air : original;
  const [classicFallback, setClassicFallback] = useState("#718c7c");
  // No device clock or storage access during server rendering.
  const [now, setNow] = useState<Date | null>(null);

  useLayoutEffect(() => {
    const restore = () => {
      try {
        const previous = readAppearance(classicFallback);
        setOriginal(previous);
        setAir(readAirSettings(previous));
        setFinish(localStorage.getItem(finishKey) === "original" ? "original" : "air");
      } catch { /* A blocked store shouldn't disable local controls. */ }
    };
    const sync = (event: StorageEvent) => {
      if (event.key === null || [backgroundStorageKey, interfaceColorKey, airKey, finishKey].includes(event.key)) restore();
    };
    restore();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [classicFallback]);

  useLayoutEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const time = new Date();
      setNow(time);
      if (settings.variation === "fixed" || document.hidden) return;
      // Re-read local wall time at the next minute boundary, even across sleep, DST or a time-zone change.
      timer = window.setTimeout(refresh, 60000 - time.getSeconds() * 1000 - time.getMilliseconds());
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [settings.variation]);

  const day = now ? localDay(now) : 0;
  const minute = now && settings.variation === "daylight" ? now.getHours() * 60 + now.getMinutes() : 0;
  useLayoutEffect(() => {
    if (!now) return;
    const lightTime = new Date(now);
    if (finish === "air" && settings.variation === "daylight" && previewMinute !== null) {
      lightTime.setHours(0, previewMinute, 0, 0);
    }
    applyAppearance(settings, lightTime, finish);
  }, [settings, day, minute, finish, previewMinute]);

  const choose = useCallback((value: Appearance) => {
    if (finish === "air") {
      setAir(value);
      try { saveAirSettings(value); return true; } catch { return false; }
    }
    setOriginal(value);
    try {
      localStorage.setItem(interfaceColorKey, value.themeColor);
      localStorage.setItem(backgroundStorageKey, JSON.stringify(backgroundSettings(value)));
      return true;
    } catch { return false; }
  }, [finish]);

  const switchFinish = useCallback(() => {
    const next = finish === "air" ? "original" : "air";
    setFinish(next);
    try {
      if (finish === "air") saveAirSettings(air);
      localStorage.setItem(finishKey, next);
    } catch { /* Both versions remain available in memory. */ }
  }, [finish, air]);
  const value = useMemo(() => ({ settings, now: now ?? new Date(0), choose, finish, switchFinish, previewMinute, previewLight }),
    [settings, now, choose, finish, switchFinish, previewMinute]);
  return <ClassicFallbackContext.Provider value={setClassicFallback}>
    <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>
  </ClassicFallbackContext.Provider>;
}

export function useClassicFallback(accent: string) {
  const setFallback = useContext(ClassicFallbackContext);
  useLayoutEffect(() => { setFallback(normalizeSavedColor(accent) || "#718c7c"); }, [accent, setFallback]);
}

export function useAppearance() {
  const appearance = useContext(AppearanceContext);
  if (!appearance) throw new Error("Appearance controls require BackgroundAppearanceProvider");
  return appearance;
}
