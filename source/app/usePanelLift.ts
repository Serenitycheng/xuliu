import { useEffect, useRef } from "react";

// Share the lift between nearby surfaces. At the edge of a panel the weight
// is half, so crossing a gap doesn't toggle either surface abruptly.
function surfaceTransform(rect: DOMRect, x: number, y: number) {
  if (!rect.width || !rect.height) return "";
  const dx = Math.min(x - rect.left, rect.right - x);
  const dy = Math.min(y - rect.top, rect.bottom - y);
  const depth = dx < 0 || dy < 0
    ? -Math.hypot(Math.min(0, dx), Math.min(0, dy)) / 72
    : Math.min(2 * dx / rect.width, 2 * dy / rect.height);
  const t = Math.max(0, (1 + depth) / 2);
  const lift = Math.round(100 * t * t * (3 - 2 * t)) / 100;
  if (!lift) return "";

  // Keep the maximum expansion in pixels even for a long task list.
  const sx = 1 + 4.5 * lift / rect.width;
  const sy = 1 + 3 * lift / rect.height;
  return `translateY(${-1.5 * lift}px) scale(${sx}, ${sy})`;
}

export function usePanelLift() {
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const enabled = matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (prefers-contrast: no-preference) and (forced-colors: none)");
    let frame = 0, x = 0, y = 0;

    const active = new Set<HTMLElement>();
    const clear = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      active.forEach(panel => panel.style.removeProperty("--panel-motion"));
      active.clear();
    };

    const sample = () => {
      frame = 0;
      // Read the unchanging hit boxes together, before writing any styles.
      const panels = grid.querySelectorAll<HTMLElement>(":scope > .stack > .panel");
      const transforms = Array.from(panels, panel => surfaceTransform(panel.getBoundingClientRect(), x, y));
      panels.forEach((panel, i) => {
        const next = transforms[i];
        if (panel.style.getPropertyValue("--panel-motion") === next) return;
        panel.style.setProperty("--panel-motion", next);
        if (next) active.add(panel);
        else active.delete(panel);
      });
    };

    const move = (event: PointerEvent) => {
      if (!enabled.matches || document.documentElement.dataset.finish !== "air" ||
          event.pointerType !== "mouse" || event.buttons) return;
      x = event.clientX;
      y = event.clientY;
      if (!frame) frame = requestAnimationFrame(sample);
    };

    grid.addEventListener("pointermove", move);
    grid.addEventListener("pointerleave", clear);
    grid.addEventListener("pointercancel", clear);
    enabled.addEventListener("change", clear);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("blur", clear);
    return () => {
      clear();
      grid.removeEventListener("pointermove", move);
      grid.removeEventListener("pointerleave", clear);
      grid.removeEventListener("pointercancel", clear);
      enabled.removeEventListener("change", clear);
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("blur", clear);
    };
  }, []);
  return gridRef;
}
