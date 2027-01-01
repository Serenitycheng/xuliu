import { useLayoutEffect, useRef } from "react";

type Position = { top: number; open: string[] };

// Only keep list state in this mounted workspace. Details always open at the top.
export function useWorkspacePosition(owner: string, page: string, detail: string | null, ready: boolean) {
  const positions = useRef(new Map<string, Position>());
  useLayoutEffect(() => {
    if (!ready) return;
    const key = JSON.stringify([owner, page]);
    if (detail) {
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    const state = positions.current.get(key) ?? { top: 0, open: [] };
    positions.current.set(key, state);
    const disclosures = document.querySelectorAll<HTMLDetailsElement>("main details[data-section]");
    for (const item of disclosures) {
      if (state.open.includes(item.dataset.section!)) item.open = true;
    }
    window.scrollTo({ top: state.top, behavior: "instant" });
    const remember = () => { state.top = window.scrollY; };
    const toggle = (event: Event) => {
      const item = event.target;
      if (!(item instanceof HTMLDetailsElement) || !item.dataset.section) return;
      state.open = state.open.filter(id => id !== item.dataset.section);
      if (item.open) state.open.push(item.dataset.section);
    };
    window.addEventListener("scroll", remember, { passive: true });
    document.addEventListener("toggle", toggle, true);
    return () => {
      window.removeEventListener("scroll", remember);
      document.removeEventListener("toggle", toggle, true);
    };
  }, [owner, page, detail, ready]);
}
