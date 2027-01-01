import { useLayoutEffect, useRef, useState } from "react";
import { useAppearance } from "./BackgroundAppearance";

const destinations = [
  { id: "today", label: "今日", path: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z" },
  { id: "timetable", label: "课程表", path: "M5 3.5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM3 9h18M9 9v11m6-11v11M3 15h12" },
  { id: "tasks", label: "任务与事项", path: "m3 6 1.6 1.6L8 4m3 2h10M3 13l1.6 1.6L8 11m3 2h10M4 20h2m5 0h10" },
  { id: "calendar", label: "日历", path: "M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Zm1-3v5m10-5v5M3 10h18M8 15h2m4 0h2" },
  { id: "review", label: "每日复盘", path: "M3.5 5v5H8M4 10a8.4 8.4 0 1 1 .6 6M12 7v5l3 2" },
  { id: "finance", label: "个人记账", path: "M19 8V5a1.5 1.5 0 0 0-1.8-1.5L5 6a2.4 2.4 0 0 0-2 2.5V18a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2H4m17 4h-5a2 2 0 0 0 0 4h5" },
  { id: "school", label: "课内学习", path: "m2 9 10-5 10 5-10 5L2 9Zm4 2v6q6 5 12 0v-6m4-2v7" },
  { id: "learning", label: "课外学习", path: "M12 6q-4-3-10-1v14q6-2 10 1 4-3 10-1V5q-6-2-10 1Zm0 0v14" },
  { id: "thoughts", label: "思考集", path: "M4 19V6a2 2 0 0 1 2-2h8m6 7v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Zm5-3 1-4 9-9 3 3-9 9-4 1Z" },
  { id: "work", label: "工作研究", path: "M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm4 0V4h6v3M3 12q9 4 18 0m-9 1v3" },
  { id: "ideas", label: "想法池", path: "M9 17c0-4-4-4-4-8a7 7 0 0 1 14 0c0 4-4 4-4 8H9Zm1 4h4m-2-4v-5l-2-2m2 2 2-2" },
  { id: "tools", label: "工具集", path: "M9 3 5 10h8L9 3Zm-6 11h7v7H3Zm18 3.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM18 3v6m-3-3h6" },
  { id: "life", label: "生活管理", path: "m2 11 10-8 10 8M5 9v10a2 2 0 0 0 2 2h3v-7h4v7h3a2 2 0 0 0 2-2V9" },
  { id: "free", label: "自由空间", path: "M12 3v18M3 12h18" },
] as const;

type Destination = (typeof destinations)[number];
export type NavId = Destination["id"];
type NavigationProps = { active: NavId; onClick: (id: NavId) => void };

function Icon({ path }: { path: string }) {
  return <span aria-hidden="true">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  </span>;
}

function NavGroup({ items, active, onClick }: NavigationProps & { items: readonly Destination[] }) {
  const highlight = useRef<HTMLSpanElement>(null);
  return <div className="navGroup">
    <span ref={highlight} className="navHighlight" aria-hidden="true" />
    {items.map(({ id, label, path }) => <button
      key={id}
      data-page={id}
      className={active === id ? "navButton active" : "navButton"}
      aria-current={active === id ? "page" : undefined}
      onPointerEnter={({ currentTarget, pointerType }) => {
        if (pointerType === "touch" || !highlight.current) return;
        highlight.current.style.transform = `translateY(${currentTarget.offsetTop}px)`;
      }}
      onClick={() => onClick(id)}
    ><Icon path={path} />{label}</button>)}
  </div>;
}

const mainIds: NavId[] = ["today", "timetable", "tasks", "calendar"];
const spaceIds: NavId[] = ["finance", "school", "learning", "life"];
const primary = destinations.filter(item => mainIds.includes(item.id));
const spaces = spaceIds.map(id => destinations.find(item => item.id === id)!);
const more = destinations.filter(item => !mainIds.includes(item.id) && !spaceIds.includes(item.id));

export function WorkspaceNavigation(props: NavigationProps) {
  const { finish } = useAppearance();
  const current = more.find(item => item.id === props.active);
  const [expanded, setExpanded] = useState(!!current);
  const moreButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!expanded || finish !== "air") return;
    const button = moreButton.current;
    const list = button?.nextElementSibling;
    const rail = button?.closest<HTMLElement>(".sidebar");
    if (!button || !list || !rail) return;
    // Follow the visible part of the disclosure as it opens. Before the
    // first frame the rail cannot yet scroll far enough for all six links.
    const reveal = () => {
      const bounds = rail.getBoundingClientRect();
      const overflow = list.getBoundingClientRect().bottom + 12 - bounds.bottom;
      const distance = Math.min(overflow, button.getBoundingClientRect().top - bounds.top - 8);
      if (distance > 0) rail.scrollBy({ top: distance, behavior: "instant" });
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [expanded, finish]);
  if (finish === "air") return <>
    <NavGroup {...props} items={primary} />
    <div className="navCaption">我的空间</div>
    <NavGroup {...props} items={spaces} />
    <div className="moreSpaces">
      <button type="button" ref={moreButton} className="navButton" aria-expanded={expanded} aria-controls="extra-pages" onClick={() => setExpanded(!expanded)}>
        <Icon path="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5" />
        更多空间<small>{!expanded && current ? current.label : more.length}</small>
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m6 3 5 5-5 5"/></svg>
      </button>
      <div id="extra-pages" inert={!expanded}>
        <div><NavGroup {...props} items={more} /></div>
      </div>
    </div>
  </>;
  return <>
    <NavGroup {...props} items={destinations.slice(0, 5)} />
    <div className="navCaption">我的空间</div>
    <NavGroup {...props} items={destinations.slice(5)} />
  </>;
}

export function MobileTabs({ active, onClick, onOpen }: NavigationProps & { onOpen: () => void }) {
  return <nav className="mobileTabs">
    {destinations.slice(0, 3).map(({ id, label, path }) => <button
      key={id}
      className={active === id ? "active" : ""}
      aria-current={active === id ? "page" : undefined}
      onClick={() => onClick(id)}
    ><Icon path={path} />{label}</button>)}
    <button onClick={onOpen}><Icon path="M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm14.5 0v7M14 17.5h7" />空间</button>
  </nav>;
}
