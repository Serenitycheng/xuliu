"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppearance } from "./BackgroundAppearance";
import { backgroundColor, backgroundColorsStorageKey, loadSavedBackgroundColors, normalizeBackground } from "@/lib/background-appearance";
import { airBackgroundLabels, airBackgrounds, airInspiration, airPalettes, atBrightness, brightness, brightnessLabel, nextAirBackground } from "@/lib/air-palettes";
import { customPair, defaultAppearance, inspiration, localDay, matchingBackgrounds, nextBackground, phaseName, roam, type Appearance, type ColorPair, type Variation } from "@/lib/appearance-light";
import { appearancePresetKey, appearancePresetMatches, appearancePresetsStorageKey, normalizeAppearancePresets, renameAppearancePreset, saveAppearancePreset, type AppearancePreset } from "@/lib/appearance-presets";
import { backgroundColorNamesKey, normalizeColorCode, normalizeSavedColors, recentBackgroundColorsKey, themeColorNamesKey } from "@/lib/saved-colors";
import { InlineNameEditor, SavedColorLibrary, useSavedColorNames } from "./SavedColorLibrary";
import "./appearance-presets.css";

type DesignProps = { designMode: "classic" | "paper"; onDesignChange: (mode: "classic" | "paper") => void };
const savedThemeColorsKey = "xuliu-saved-interface-colors-v1";
const recentThemeColorsKey = "xuliu-recent-interface-colors-v1";
const oldThemes = ["#80674d", "#718c7c", "#657f91", "#80769a", "#8b7658", "#8a6f7d", "#738287"];
const palettes = [
  { label: "潮汐", pair: customPair(defaultAppearance.themeColor, defaultAppearance.background.color) },
  { label: "松烟", pair: customPair("#316960", "#e4eee6") },
  { label: "杏茶", pair: customPair("#935137", "#f5ead9") },
  { label: "紫藤", pair: customPair("#705081", "#f1e9f6") },
  { label: "蔷薇", pair: customPair("#934b61", "#f8eaeb") },
  { label: "青竹", pair: customPair("#556b34", "#edf2de") },
  { label: "夜航", pair: customPair("#9bc5eb", "#1c2736") },
];

const previousPalettes = [
  ...palettes.slice(0, 3),
  { label: "冰川夜色", pair: customPair("#8dbccb", "#111d26") },
  { label: "珠光贝母", pair: customPair("#d0d9d5", "#19262d") },
  { label: "莓果暖色", pair: customPair("#cb8497", "#211e22") },
  ...palettes.slice(3),
];

export function AppearanceSwitch() {
  const { finish, switchFinish } = useAppearance();
  return <button type="button" className="appearanceSwitch" onClick={switchFinish} title="两版分别保存配色">
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3v5h5M3.4 8a7 7 0 1 1 .6 5"/>
    </svg>{finish === "air" ? "切回原版" : "返回新版"}
  </button>;
}

function readColors(key: string) { return normalizeSavedColors(JSON.parse(localStorage.getItem(key) ?? "[]")); }
function readPresets() { return normalizeAppearancePresets(JSON.parse(localStorage.getItem(appearancePresetsStorageKey) ?? "[]")); }
function identity(pair: Pick<AppearancePreset, "themeColor" | "background">) { return appearancePresetKey(pair.themeColor, pair.background); }

export function AppearanceMenu(props: DesignProps) {
  const { finish } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const [panelStyle, setPanelStyle] = useState<{ top: number; right: number; width: number; maxHeight: number }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!expanded) return;
    const position = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      if (!anchor) return;
      const viewportWidth = document.documentElement.clientWidth;
      const bottomSpace = window.innerWidth <= 760 ? 83 : 16;
      const top = Math.max(16, Math.min(anchor.bottom + 10, window.innerHeight - bottomSpace - 160));
      setPanelStyle({ top, right: Math.max(16, viewportWidth - anchor.right), width: Math.min(354, viewportWidth - 32), maxHeight: Math.max(120, Math.min(620, window.innerHeight - bottomSpace - top)) });
    };
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [expanded]);
  useEffect(() => {
    if (!expanded) return;
    panel.current?.querySelector<HTMLButtonElement>(".appearanceMenuClose")?.focus();
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) { setExpanded(false); trigger.current?.focus(); } };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [expanded]);
  return <div className="appearanceMenu">
    <button ref={trigger} type="button" className="appearanceMenuButton" aria-label="外观设置" title="外观设置" aria-haspopup="dialog" aria-expanded={expanded} aria-controls="appearance-menu-panel" onClick={() => setExpanded(true)}>
      <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1.5a2 2 0 0 0 1.4-3.4 1.5 1.5 0 0 1 1.1-2.6h1a4 4 0 0 0 4-4c0-4.4-4-8-9-8Z" /><circle cx="7.5" cy="10" r=".8" /><circle cx="10.5" cy="6.8" r=".8" /><circle cx="15" cy="7.5" r=".8" /><circle cx="6.8" cy="14.5" r=".8" /></svg>
    </button>
    {expanded && <div ref={panel} id="appearance-menu-panel" className="appearanceMenuPanel" style={panelStyle} role="dialog" aria-label="外观设置"><ThemePicker key={finish} {...props} onClose={() => { setExpanded(false); trigger.current?.focus(); }} /></div>}
  </div>;
}

function PairDots({ pair }: { pair: ColorPair }) {
  return <span className="appearancePresetDots" aria-hidden="true">
    <i style={{ backgroundColor: pair.themeColor }} /><i style={{ backgroundColor: backgroundColor(pair.background) }} />
  </span>;
}

function PairInput({ label, value, onSelect }: { label: string; value: string; onSelect: (color: string, drag: boolean) => void }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState(false);
  const changing = useRef(false);
  useEffect(() => { setDraft(value); setError(false); }, [value]);
  const commit = () => {
    const code = normalizeColorCode(draft);
    if (!code) { setError(true); return; }
    setDraft(code); setError(false);
    if (code !== value) onSelect(code, false);
  };
  return <div className="pairInput">
    <input type="color" aria-label={"选择" + label} value={value}
      onPointerDown={() => { changing.current = false; }}
      onBlur={() => { changing.current = false; }}
      onChange={e => { onSelect(e.currentTarget.value, changing.current); changing.current = true; }} />
    <span>{label}</span>
    <input type="text" maxLength={7} aria-label={label + "编码"} spellCheck={false} autoComplete="off"
      aria-invalid={error} value={draft} onFocus={e => e.currentTarget.select()} onBlur={commit}
      onChange={e => {
        const next = e.target.value;
        setDraft(next); setError(false);
        const code = normalizeColorCode(next);
        if (code && code !== value) onSelect(code, false);
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") { e.preventDefault(); commit(); }
        if (e.key === "Escape" && draft !== value) { e.preventDefault(); e.stopPropagation(); setDraft(value); setError(false); }
      }} />
    {error && <small role="alert">请输入六位 HEX 色值</small>}
  </div>;
}

function ColorLibrary({ kind, color, onSelect, report }: {
  kind: "主题色" | "背景色"; color: string; onSelect: (tone: string) => void; report: (text: string) => void;
}) {
  const theme = kind === "主题色";
  const storageKey = theme ? savedThemeColorsKey : backgroundColorsStorageKey;
  const recentKey = theme ? recentThemeColorsKey : recentBackgroundColorsKey;
  const { names, rename } = useSavedColorNames(theme ? themeColorNamesKey : backgroundColorNamesKey);
  const [saved, setSaved] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    const refresh = () => {
      try {
        setSaved(theme ? readColors(storageKey) : loadSavedBackgroundColors(localStorage));
        setRecent(readColors(recentKey).slice(0, 4));
      } catch { /* Keep in-memory colors. */ }
    };
    const sync = (e: StorageEvent) => { if (e.key === null || e.key === storageKey || e.key === recentKey) refresh(); };
    refresh();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [theme, storageKey, recentKey, color]);
  function update(tone: string, remove = false) {
    try {
      const current = readColors(storageKey);
      const next = remove ? current.filter(c => c !== tone) : [...new Set([...current, tone])];
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaved(next);
      if (remove) {
        const nextRecent = readColors(recentKey).filter(c => c !== tone);
        localStorage.setItem(recentKey, JSON.stringify(nextRecent));
        setRecent(nextRecent);
      }
      report(remove ? "已移除" + kind : "已收藏" + kind);
    } catch { report("浏览器暂时无法保存颜色"); }
  }
  const quick = [...new Set([...recent, ...(theme ? oldThemes : [])])];
  return <div className="toneLibrary">
    <div className="paletteRow"><span>{kind}</span><button type="button" className="paletteAction" disabled={saved.includes(color)} onClick={() => update(color)}>{saved.includes(color) ? "已收藏" : "收藏当前" + kind}</button></div>
    {quick.length > 0 && <div className="quickTones" role="group" aria-label={"最近与常用" + kind}>
      {quick.map(c => <button key={c} type="button" className="toneDot" aria-label={"使用" + kind + " " + c} title={names[c] || c} aria-pressed={c === color} onClick={() => onSelect(c)} style={{ backgroundColor: c }} />)}
    </div>}
    <SavedColorLibrary title={"我的" + kind} colors={saved} names={names} selected={color} chooseLabel={"使用" + kind}
      onChoose={onSelect} onRename={rename} onRemove={tone => update(tone, true)} />
  </div>;
}

function LightPreview({ now }: { now: Date }) {
  const { previewMinute, previewLight } = useAppearance();
  useLayoutEffect(() => () => previewLight(null), [previewLight]);
  const minutes = previewMinute ?? now.getHours() * 60 + now.getMinutes();
  const time = String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");
  return <div className="localSky">
    {previewMinute === null ? <span>跟随系统时间</span> :
      <button type="button" className="paletteAction" onClick={() => previewLight(null)}>恢复实时</button>}
    <input className="lightPreview" aria-label="预览昼夜光影" type="range" min="0" max="1439"
      value={minutes} aria-valuetext={time} onChange={event => previewLight(event.currentTarget.valueAsNumber)} />
    <time dateTime={time}>{phaseName(minutes / 60)} {time}</time>
  </div>;
}

function LocalSky({ now }: { now: Date }) {
  const minutes = now.getHours() * 60 + now.getMinutes();
  const position = minutes / 1440;
  const night = minutes < 324 || minutes >= 1134;
  const time = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  return <div className="localSky">
    <span>跟随系统时间</span>
    <div className="skyBand" aria-hidden="true">
      <svg viewBox="0 0 300 28" preserveAspectRatio="none" fill="none">
        <path d="M0 12 Q38 5 75 17 Q150 0 225 17 Q262 5 300 12" stroke="#fff9" strokeWidth=".9"/>
        <path d="M0 17L18 14 41 22 63 18 86 24 114 15 154 23 188 18 215 22 245 16 261 19 285 12 300 16V28H0Z" fill="#ffffff4a" />
        <path d="M0 19L19 22 40 18 63 24 83 21 120 26 155 20 174 24 204 20 219 25 255 18 270 21 300 14V28H0Z" fill="#2524454a"/>
        <path d="M17 8h.1M41 5h.1M58 10h.1M253 6h.1M283 9h.1M269 12h.1" stroke="#fff" strokeLinecap="round" strokeWidth="1.6"/>
      </svg>
      <i className={night ? "moon" : ""} style={{ left: "calc(" + position * 100 + "% + " + (8 - 16 * position) + "px)", top: 60 - 26 * Math.abs(Math.cos(position * Math.PI * 2)) + "%" }} />
    </div>
    <time dateTime={time}>{phaseName(minutes / 60)} {time}</time>
  </div>;
}

function BrightnessSlider({ source, color, onChange }: {
  source: string; color: string; onChange: (color: string, first: boolean) => void;
}) {
  const dragging = useRef(false);
  const value = brightness(color);
  const label = brightnessLabel(value);
  const ramp = [0, 20, 40, 60, 80, 100].map(step => atBrightness(source, step)).join(", ");
  const finish = () => { dragging.current = false; };
  return <label className="paletteRow brightnessControl">
    <span>整体明暗</span>
    <input type="range" min="0" max="100" value={value} aria-label="整体明暗" aria-valuetext={label + " " + value + "%"}
      style={{ "--brightness-ramp": "linear-gradient(90deg, " + ramp + ")", "--picked-color": color } as React.CSSProperties}
      onPointerDown={finish} onPointerUp={finish} onPointerCancel={finish} onBlur={finish} onKeyUp={finish}
      onChange={event => {
        onChange(atBrightness(source, event.currentTarget.valueAsNumber), !dragging.current);
        dragging.current = true;
      }} />
    <output>{label} {value}%</output>
  </label>;
}

function PaletteStrip({ settings, now, onSelect }: { settings: Appearance; now: Date; onSelect: (pair: ColorPair) => void }) {
  const { finish } = useAppearance();
  const wander = settings.variation === "wander";
  const today = localDay(now);
  const weekday = (now.getDay() + 6) % 7;
  const options = wander ? ["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map((name, index) => ({
    label: index === weekday ? "今天" : name, pair: roam(settings, today + index - weekday),
  })) : finish === "air" ? airPalettes : palettes;
  const air = finish === "air" && !wander;
  function strip(items: typeof palettes, group: string) {
    return <div className={air ? "paletteStrip airPalettes" : "paletteStrip"} role="group" aria-label={group}>
      {items.map(({ label, pair }, index) => <button key={label} type="button" title={wander ? "固定" + label + "的配色" : label}
        aria-label={wander ? "固定" + label + "的配色" : label} aria-pressed={wander ? index === weekday : identity(settings) === identity(pair)}
        onClick={() => onSelect(pair)}><PairDots pair={pair} />{label}</button>)}
    </div>;
  }
  const classic = air && previousPalettes.find(item => identity(settings) === identity(item.pair));
  return <>
    {strip(options, wander ? "选择本周配色并固定" : "配色灵感")}
    {air && <details className="previousPalettes">
      <summary>经典配色{classic ? " · " + classic.label : ""}</summary>
      {strip(previousPalettes, "经典配色")}
    </details>}
  </>;
}

function Options<T extends string>({ label, options, value, onChange }: {
  label: string; options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (key: T) => void;
}) {
  const active = options.findIndex(([key]) => key === value);
  return <div className="paletteRow"><span>{label}</span>
    <div className="paletteOptions" role="group" aria-label={label}>
      <i aria-hidden="true" style={{ width: 100 / options.length + "%", transform: "translateX(" + active * 100 + "%)" }} />
      {options.map(([key, text]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>)}
    </div>
  </div>;
}

const variationOptions = [["fixed", "固定"], ["wander", "漫游"], ["daylight", "昼夜光影"]] as const;
const backgrounds = ["同色", "邻近色", "浅对比色", "深邻近色", "深灰"];

function ThemePicker({ designMode, onDesignChange, onClose }: DesignProps & { onClose: () => void }) {
  const { settings, choose, now, finish } = useAppearance();
  const { themeColor, background, variation, intensity, gradient } = settings;
  const [combinations, setCombinations] = useState<AppearancePreset[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [history, setHistory] = useState<Appearance[]>([]);
  const sequence = useRef(0);
  const bg = backgroundColor(background);
  const air = finish === "air";
  const [pane, setPane] = useState<"colors" | "light" | "saved">("colors");
  const suggestions = air ? airBackgrounds(themeColor) : matchingBackgrounds(themeColor);
  const labels = air ? airBackgroundLabels : backgrounds;
  const shuffleStep = useRef(0);
  const brightnessStart = useRef({ color: "", recent: [] as string[] });
  const wander = variation === "wander";
  const current = wander ? roam(settings, localDay(now)) : settings;
  const favorite = combinations.find(p => identity(p) === identity(current));
  const filtered = combinations.filter(p => appearancePresetMatches(p, query));

  useEffect(() => {
    const restore = () => {
      try { setCombinations(readPresets()); } catch { /* Keep the current library intact. */ }
    };
    const sync = (event: StorageEvent) => { if (event.key === appearancePresetsStorageKey || event.key === null) restore(); };
    restore();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function update(next: Partial<Appearance>, remember = false) {
    const value = { ...settings, ...next };
    if (next.background && !next.brightnessSource) delete value.brightnessSource;
    if (remember && (identity(value) !== identity(settings) || value.variation !== variation)) {
      setHistory(items => [...items.slice(-19), settings]);
    }
    const saved = choose(value);
    setMessage(saved ? "" : "已应用，浏览器暂时无法保存外观");
    if (!saved) return;
    try {
      for (const [key, previous, selected] of [
        [recentThemeColorsKey, themeColor, value.themeColor],
        [recentBackgroundColorsKey, bg, backgroundColor(value.background)],
      ]) {
        if (previous === selected) continue;
        // A drag counts as one choice, even though the page updates live.
        const slider = key === recentBackgroundColorsKey && next.brightnessSource && !next.themeColor;
        if (slider && remember) brightnessStart.current = { color: previous, recent: readColors(key) };
        const before = slider ? brightnessStart.current : { color: previous, recent: readColors(key) };
        const recent = [...new Set([selected, before.color, ...before.recent])].slice(0, 4);
        localStorage.setItem(key, JSON.stringify(recent));
      }
    } catch { setMessage("已应用，最近使用的颜色暂时无法保存"); }
  }
  function applyPair(pair: ColorPair, pin = false) {
    update({ themeColor: pair.themeColor, background: pair.background, variation: pin && wander ? "fixed" : variation }, true);
  }
  function another() {
    if (!sequence.current) sequence.current = Math.floor(Math.random() * 10000);
    if (air) {
      applyPair(airInspiration(++sequence.current, shuffleStep.current++));
      return;
    }
    let next = inspiration(++sequence.current, settings);
    if (identity(next) === identity(settings)) next = inspiration(++sequence.current, settings);
    applyPair(next);
  }
  function storePresets(action: (all: AppearancePreset[]) => AppearancePreset[] | null, status: string) {
    try {
      const next = action(readPresets());
      if (!next) { setMessage("请检查名称或重新选择配色"); return false; }
      localStorage.setItem(appearancePresetsStorageKey, JSON.stringify(next));
      setCombinations(next); setRenaming(null); setMessage(status); return true;
    } catch { setMessage("浏览器暂时无法保存收藏"); return false; }
  }
  function toggleFavorite() {
    if (favorite) {
      storePresets(all => all.filter(p => p.id !== favorite.id), "已取消收藏");
      return;
    }
    const ok = storePresets(all => saveAppearancePreset(all, {
      name: "", themeColor: current.themeColor, background: current.background,
    }, crypto.randomUUID())?.presets ?? null, "已收藏，可在我的配色中改名");
    if (ok) setQuery("");
  }
  const selectTheme = (color: string, drag = false) => update({ themeColor: color }, !drag);
  const selectBg = (color: string, drag = false) => update({ background: { mode: "custom", color } }, !drag);
  const reset = () => applyPair(palettes[0].pair);
  return <>
    <header className="appearanceMenuHeader">
      <strong>外观设置</strong>
      <button type="button" className="paletteAction favoritePair" aria-pressed={!!favorite} aria-label={favorite ? "取消收藏配色" : "收藏当前配色"} onClick={toggleFavorite}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill={favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 21 3.7 12C-1.6 6.3 6.5-.4 12 5.8 17.5-.4 25.6 6.3 20.3 12Z" /></svg>
        {favorite ? "已收藏" : wander ? "收藏今天" : "收藏"}
      </button>
      <button type="button" className="appearanceMenuClose" aria-label="关闭外观设置" onClick={onClose}>×</button>
    </header>
    {air && <div className="appearancePanes">
      <Options label="设置分区" value={pane} onChange={setPane}
        options={[["colors", "配色"], ["light", "光影与风格"], ["saved", "已收藏"]]} />
    </div>}
    {(!air || pane === "colors") && <>
    <div className="paletteInputs">
      <PairInput label="主题色" value={themeColor} onSelect={selectTheme} />
      <PairInput label="背景色" value={bg} onSelect={selectBg} />
    </div>
    <div className="paletteRow suggestedRow">
      <span>推荐背景</span>
      <div className="suggestedTones">{suggestions.map((color, i) => <button key={i} type="button"
        aria-pressed={color === bg} title={labels[i] + " " + color} aria-label={"使用" + labels[i] + "背景 " + color} onClick={() => selectBg(color)}><i style={{ backgroundColor: color }} /></button>)}</div>
    </div>
    {air && <BrightnessSlider source={settings.brightnessSource ?? bg} color={bg} onChange={(color, first) =>
      update({ background: { mode: "custom", color }, brightnessSource: settings.brightnessSource ?? bg }, first)
    } />}
    <div className="paletteActions">
      <button type="button" className="paletteAction autoMatch" onClick={() => selectBg(air ? nextAirBackground(themeColor, bg) : nextBackground(themeColor, bg))}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 18 11-11 3 3L6 21zM5 4v6M2 7h6m10-5v4m-2-2h4m-2 10v7m-3.5-3.5h7" /></svg>自动搭配
      </button>
      <button type="button" className="paletteAction" onClick={another}>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h2c5 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3.2-1.7 4.4-3.3M14 8.4C15.2 7 16.2 6 18 6h3m-3-3 3 3-3 3"/></svg>换一组
      </button>
      <button type="button" className="paletteAction undoPalette" aria-label="撤销上次配色" title="撤销上次配色" disabled={!history.length}
        onClick={() => {
          const last = history.at(-1);
          if (!last) return;
          setHistory(items => items.slice(0, -1));
          update({ themeColor: last.themeColor, background: last.background, brightnessSource: last.brightnessSource, variation: last.variation });
        }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 9h11a5.5 5.5 0 0 1 0 11h-2M8 4 3 9l5 5"/></svg></button>
    </div>
    </>}
    {message && <p className="appearanceStatus" role="status">{message}</p>}
    {(!air || pane === "light") && <>
    <section className="paletteSection">
      <Options label="自动变化" value={variation} options={variationOptions} onChange={(value: Variation) => update({ variation: value })} />
      {variation === "daylight" && (finish === "air"
        ? gradient && intensity > 0 && <LightPreview now={now} />
        : <LocalSky now={now} />)}
    </section>
    </>}
    {(!air || pane === "colors") && (variation !== "daylight" || air) && <section className="paletteSection">
        {wander && <small>每天微调两种基色，点击色组可固定。</small>}
        <PaletteStrip settings={settings} now={now} onSelect={pair => applyPair(pair, true)} />
    </section>}
    {(!air || pane === "light") && <section className="paletteSection">
      <Options label="背景效果" value={gradient ? "gradient" : "solid"} options={[["solid", "纯色"], ["gradient", "渐变"]]} onChange={effect => update({ gradient: effect === "gradient" })} />
      <label className="paletteRow paletteStrength"><span>{air ? "渐变浓度" : "色彩浓度"}</span><input type="range" min={0} max={100} value={intensity} disabled={!gradient} aria-label={air ? "渐变浓度" : "色彩浓度"} aria-valuetext={intensity + "%"} onChange={e => update({ intensity: e.currentTarget.valueAsNumber })} /><output>{gradient ? intensity + "%" : "—"}</output></label>
      <Options label="界面风格" value={designMode} options={[["classic", "经典"], ["paper", "纸页"]]} onChange={onDesignChange} />
    </section>}
    {(!air || pane === "saved") && <section className="paletteSection">
      <div className="paletteRow"><span>我的配色</span><button className="defaultPair" type="button" onClick={reset}><PairDots pair={defaultAppearance} />默认配色</button></div>
      {combinations.length > 0 && <>
        <input className="savedLibrarySearch" type="search" aria-label="搜索配色组合" placeholder="搜索名称或颜色值" value={query} onChange={e => { setQuery(e.target.value); setRenaming(null); }} />
        <div className="appearancePresetList">
          {filtered.map(item => {
            const pair = { themeColor: item.themeColor, background: normalizeBackground(item.background) };
            return <div className="appearancePresetRow" key={item.id}>
              {renaming === item.id ? <InlineNameEditor label="组合名称" initialName={item.name} onCancel={() => setRenaming(null)}
                onSave={name => storePresets(all => renameAppearancePreset(all, item.id, name), "已修改组合名称")} /> : <>
                <button type="button" className="appearancePresetChoice" aria-label={"使用配色组合 " + item.name} aria-pressed={identity(item) === identity(current)}
                  title={item.name + " · " + item.themeColor + " / " + backgroundColor(pair.background)} onClick={() => applyPair(pair, true)}>
                  <PairDots pair={pair} /><span>{item.name}</span>
                </button>
                <button type="button" className="appearancePresetRename" aria-label={"修改组合名称 " + item.name} onClick={() => setRenaming(item.id)}>改名</button>
                <button type="button" className="appearancePresetRemove" aria-label={"移除配色组合 " + item.name} onClick={() => storePresets(all => all.filter(p => p.id !== item.id), "已移除配色组合")}>×</button>
              </>}
            </div>;
          })}
          {!filtered.length && <p className="savedLibraryEmpty">没有匹配的组合</p>}
        </div>
      </>}
      <details className="singleColors">
        <summary>单色收藏与常用色</summary>
        <ColorLibrary kind="主题色" color={themeColor} onSelect={selectTheme} report={setMessage} />
        <ColorLibrary kind="背景色" color={bg} onSelect={selectBg} report={setMessage} />
        <div className="paletteRow"><span>基础背景</span>{(["light", "dark"] as const).map(mode => <button key={mode} type="button" className="paletteAction" aria-pressed={background.mode === mode} onClick={() => update({ background: { ...background, mode } }, true)}>{mode === "light" ? "浅色" : "深色"}</button>)}</div>
      </details>
    </section>}
  </>;
}
