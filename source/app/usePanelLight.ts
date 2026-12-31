import { useEffect, useRef } from "react";

type Axis = { value: number; velocity: number };
type Trace = { x: Axis; y: Axis; time: number; width: number; height: number; targetX: number; targetY: number };

// A short spring (duration 0.5s, bounce 0.2). Use its analytic solution so
// reversing the pointer preserves velocity, even when frames are uneven.
const decay = Math.log(1000) / .5;
const frequency = decay * Math.sqrt(1 / (1 - .2) ** 2 - 1);

function advance(axis: Axis, target: number, dt: number) {
  const gap = axis.value - target;
  const sine = Math.sin(frequency * dt), cosine = Math.cos(frequency * dt);
  const residual = (axis.velocity + decay * gap) / frequency;
  const envelope = Math.exp(-decay * dt);
  const offset = envelope * (gap * cosine + residual * sine);
  const velocity = envelope * frequency * (residual * cosine - gap * sine) - decay * offset;
  const moving = Math.abs(offset) > .25 || Math.abs(velocity) > 3;
  axis.value = moving ? target + offset : target;
  axis.velocity = moving ? velocity : 0;
  return moving;
}

// Only the reflection moves. The card and its contents stay in place.
export function usePanelLight() {
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const root = document.documentElement;
    const motion = matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (prefers-contrast: no-preference) and (forced-colors: none)");
    const traces = new WeakMap<HTMLElement, Trace>();
    let panel: HTMLElement | null = null;
    let frame = 0, x = 0, y = 0, dirty = false;
    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      panel?.removeAttribute("data-lit");
      panel = null;
    };
    const leave = () => {
      // Continue settling under the opacity transition, without another timer.
      panel?.removeAttribute("data-lit");
      dirty = false;
      if (!frame) panel = null;
    };
    const draw = (time: number) => {
      frame = 0;
      if (!panel?.isConnected || !root.hasAttribute("data-background-gradient")) return stop();
      if (!dirty && root.dataset.finish === "air") return stop();
      let trace = traces.get(panel);
      if (dirty) {
        dirty = false;
        const rect = panel.getBoundingClientRect();
        if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom || !rect.height || !rect.width) return stop();
        // Air crossfades two stationary reflections. Vertical movement through
        // the list should never move a spot or leave a trail under the cursor.
        if (root.dataset.finish === "air") {
          const balance = Math.round(100 * (x - rect.left) / rect.width) / 100;
          if (panel.style.getPropertyValue("--light-balance") !== String(balance)) {
            panel.style.setProperty("--light-balance", String(balance));
          }
          if (!panel.hasAttribute("data-lit")) panel.setAttribute("data-lit", "");
          return;
        }
        const targetX = x - rect.left, targetY = y - rect.top;
        const entering = !panel.hasAttribute("data-lit");
        if (!trace || (entering && Number(getComputedStyle(panel, "::before").opacity) === 0)) {
          trace = { x: { value: targetX, velocity: 0 }, y: { value: targetY, velocity: 0 },
            time, targetX, targetY, width: rect.width, height: rect.height };
          traces.set(panel, trace);
        } else {
          trace.targetX = targetX;
          trace.targetY = targetY;
          trace.width = rect.width;
          trace.height = rect.height;
        }
        if (entering) panel.setAttribute("data-lit", "");
      }
      // A fast exit can finish fading well before the spring has settled.
      if (!trace || (!panel.hasAttribute("data-lit") && Number(getComputedStyle(panel, "::before").opacity) === 0)) return stop();
      const dt = Math.max(0, Math.min((time - trace.time) / 1000, 1 / 30));
      trace.time = time;
      const movingX = advance(trace.x, trace.targetX, dt);
      const movingY = advance(trace.y, trace.targetY, dt);
      const left = Math.min(trace.width, Math.max(0, trace.x.value));
      const top = Math.min(trace.height, Math.max(0, trace.y.value));
      panel.style.setProperty("--edge-x", left.toFixed(2) + "px");
      panel.style.setProperty("--edge-y", top.toFixed(2) + "px");
      panel.style.setProperty("--edge-depth", (top / trace.height).toFixed(3));
      if (movingX || movingY) frame = requestAnimationFrame(draw);
      else if (!panel.hasAttribute("data-lit")) panel = null;
    };
    const highlight = (hit: HTMLElement | null) => {
      if (!motion.matches || !root.hasAttribute("data-background-gradient")) return stop();
      if (!hit) return leave();
      if (panel !== hit) panel?.removeAttribute("data-lit");
      panel = hit;
      dirty = true;
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const follow = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return stop();
      x = event.clientX;
      y = event.clientY;
      highlight(event.target instanceof Element ? event.target.closest<HTMLElement>(".stack > .panel") : null);
    };
    // WebKit may deliver the preference change after the first mouse move.
    // Recheck the live target so the user doesn't have to move a second time.
    const refresh = () => highlight(grid.querySelector<HTMLElement>(".stack > .panel:hover"));
    const preferences = new MutationObserver(refresh);
    preferences.observe(root, { attributes: true, attributeFilter: ["data-background-gradient", "data-finish"] });
    grid.addEventListener("pointermove", follow);
    grid.addEventListener("pointerleave", leave);
    grid.addEventListener("pointercancel", stop);
    motion.addEventListener("change", refresh);
    window.addEventListener("blur", stop);
    window.addEventListener("scroll", stop, { passive: true });
    return () => {
      preferences.disconnect();
      grid.removeEventListener("pointermove", follow);
      grid.removeEventListener("pointerleave", leave);
      grid.removeEventListener("pointercancel", stop);
      motion.removeEventListener("change", refresh);
      window.removeEventListener("blur", stop);
      window.removeEventListener("scroll", stop);
      stop();
    };
  }, []);
  return gridRef;
}
