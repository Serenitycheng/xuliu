"use client";

import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { type PoolGroup, type PoolTarget, groupsForTarget, addReviewPoolStage, createReviewPoolStep, editReviewPoolItem, editReviewPoolStep, groupReviewPoolItems, movePoolEntry, setPoolEntryArchived, reviewPoolItemVisibleOnDate, reviewPoolStepVisibleOnDate, reviewPoolStepTodayCounts, sameReviewCourse, type ReviewPoolItem, type ReviewPoolStep, type ReviewPoolTransferDraft } from "../lib/course-review-pool";
import { reviewChapterKey } from "../lib/review-chapter";
import { submitFormOnEnter } from "./form-keyboard";
import PoolStageDeletion from "./PoolStageDeletion";
import { stageTodayStatus, type PoolStage } from "../lib/pool-today";
import type { GroupRemoval } from "../lib/pool-deletion";
import "./course-review-pool.css";

type ReviewPoolChange = (id: string, patch: Partial<Pick<ReviewPoolItem, "course" | "chapter" | "note" | "done" | "selectedDate" | "steps">>) => void;

type ReviewPoolProps = {
  groups?: PoolGroup[];
  items: ReviewPoolItem[];
  today: string;
  readOnly: boolean;
  onChange: ReviewPoolChange;
};

const courseSearchKey = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

function ReviewPoolPicker({ options, value, onChange, label, placeholder, listLabel, expandLabel, searchKey = courseSearchKey }: {
  options: string[]; value: string; onChange: (value: string) => void;
  label: string; placeholder: string; listLabel: string; expandLabel: string;
  searchKey?: (value: string) => string;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const activeOptionRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const query = searchKey(value);
  const choices = [...new Set(options)].filter((name) => {
    if (showAll || !query) return true;
    let index = 0;
    for (const letter of searchKey(name)) if (letter === query[index]) index++;
    return index === query.length;
  });
  const active = Math.min(activeIndex, choices.length - 1);
  useEffect(() => {
    if (open) activeOptionRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, active, query, showAll]);
  const choose = (name: string) => { onChange(name); setOpen(false); setShowAll(false); };
  return <div className="reviewPoolCoursePicker" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
    <div className="reviewPoolCourseInput"><input ref={inputRef} autoFocus role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={open}
      aria-controls={open ? listId : undefined} aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
      required maxLength={500} value={value} placeholder={placeholder} onFocus={() => setOpen(true)}
      onChange={(event) => { onChange(event.target.value); setShowAll(false); setActiveIndex(0); setOpen(true); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault(); event.stopPropagation();
          if (!open) { setOpen(true); setActiveIndex(0); }
          else if (choices.length) setActiveIndex((active + (event.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length);
        } else if (event.key === "Enter" && open && active >= 0) {
          event.preventDefault(); event.stopPropagation(); choose(choices[active]);
        } else if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
      }} />
      <button type="button" className="reviewPoolAllCourses" aria-label={expandLabel} aria-expanded={open && showAll} aria-controls={open ? listId : undefined}
        onMouseDown={(event) => event.preventDefault()} onClick={() => { inputRef.current?.focus(); setShowAll(true); setActiveIndex(0); setOpen(!(open && showAll)); }}>⌄</button>
    </div>
    {open && <div className="reviewPoolCourseOptions" id={listId} role="listbox" aria-label={listLabel}>{choices.map((name, index) => <button type="button" role="option" tabIndex={-1} ref={index === active ? activeOptionRef : undefined} id={`${listId}-${index}`} key={name} aria-selected={index === active}
      onMouseDown={(event) => event.preventDefault()} onClick={() => choose(name)}>{name}</button>)}{!choices.length && <span>无匹配项，可直接填写</span>}</div>}
  </div>;
}

export function DeferStudyDialog({ course, groups = [], items, onSave, onClose, title = "以后再学", initialDraft }: {
  course: string; groups?: PoolGroup[]; items: ReviewPoolItem[]; onSave: (draft: ReviewPoolTransferDraft) => void; onClose: () => void;
  title?: string; initialDraft?: ReviewPoolTransferDraft;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [draft, setDraft] = useState<ReviewPoolTransferDraft>(() => ({ chapter: "", note: "", completedToday: false, ...initialDraft }));
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    dialog?.querySelector("input")?.focus();
    return () => { dialog?.close(); if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);
  return <dialog ref={dialogRef} className="reviewPoolDialog reviewPoolDeferDialog" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="reviewPoolHead"><h2 id={titleId}>{title}</h2><button type="button" className="reviewPoolClose" aria-label={`关闭${title}`} onClick={onClose}>×</button></header>
    <div className="reviewPoolContents"><form className="reviewPoolAddForm" onKeyDown={submitFormOnEnter} onSubmit={(event) => {
      event.preventDefault();
      try { onSave(draft); } catch (cause) { setError(cause instanceof Error ? cause.message : "暂时无法放入知识学习池"); }
    }}>
      <div className="reviewPoolCourseField"><span>课程</span><strong className="reviewPoolDeferCourse">{course}</strong></div>
      <GroupSelect groups={groupsForTarget(groups, { kind: "learning", course })} value={draft.poolGroupId} onChange={(poolGroupId) => setDraft({ ...draft, poolGroupId, chapter: "" })} />
      <div className="reviewPoolCourseField"><span>学习阶段</span><ReviewPoolPicker options={items.filter((item) => item.poolGroupId === draft.poolGroupId && !item.archived && !item.done && sameReviewCourse(item.course, course)).map((item) => item.chapter)} value={draft.chapter}
        label="以后再学的章节" placeholder="选择或填写章节" listLabel="已有学习阶段" expandLabel="展开已有学习阶段" searchKey={reviewChapterKey} onChange={(chapter) => { setDraft({ ...draft, chapter }); setError(""); }} /></div>
      <label className="reviewPoolAddNote"><span>备注（可选）</span><textarea aria-label="以后再学备注" rows={2} maxLength={4000} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></label>
      <label className="reviewPoolCompleteToday"><input type="checkbox" checked={Boolean(draft.completedToday)} onChange={(event) => setDraft({ ...draft, completedToday: event.target.checked })} /><span>今日完成</span></label>
      {error && <p role="alert">{error}</p>}
      <div className="reviewPoolAddActions"><button type="button" className="textButton" onClick={onClose}>取消</button><button type="submit" className="primaryButton">放入知识学习池</button></div>
    </form></div>
  </dialog>;
}

export function ReviewPoolEntry({ onOpen }: { onOpen: () => void }) {
  return <button type="button" className="panel reviewPoolEntry" onClick={onOpen} aria-haspopup="dialog">
    <svg width="25" height="25" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 5.5C9 3.5 5.5 3.5 3 4.5v14c2.5-1 6-1 9 1 3-2 6.5-2 9-1v-14c-2.5-1-6-1-9 1Zm0 0v14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
    <span>知识学习池</span>
    <span className="reviewPoolEntryArrow" aria-hidden="true">↗</span>
  </button>;
}

export function PoolStepProgress({ steps }: { steps: ReviewPoolStep[] }) {
  if (!steps.length) return null;
  const completed = steps.filter(step => step.done).length;
  return <span className="poolStepProgress" data-complete={completed === steps.length}
    aria-label={`已完成 ${completed}/${steps.length} 项小任务`}>
    {completed}/{steps.length}
    <span aria-hidden="true"><i style={{ transform: `scaleX(${completed / steps.length})` }} /></span>
  </span>;
}

function ReviewPoolCheck({ item, readOnly, onChange }: { item: ReviewPoolItem; readOnly: boolean; onChange: ReviewPoolChange }) {
  return <button type="button" role="checkbox" aria-checked={item.done}
    aria-label={`${item.done ? "标记未完成" : "标记完成"}：${item.course} ${item.chapter}`}
    className="checkButton reviewPoolCheck" disabled={readOnly}
    onClick={() => onChange(item.id, { done: !item.done })}>{item.done ? "✓" : ""}</button>;
}

export function ReviewPoolStepCheck({ label, step, readOnly, onToggle }: { label: string; step: ReviewPoolStep; readOnly: boolean; onToggle: () => void }) {
  return <button type="button" role="checkbox" className="checkButton reviewPoolCheck" aria-checked={step.done}
    aria-label={`${step.done ? "标记小任务未完成" : "标记小任务完成"}：${label} ${step.title}`} disabled={readOnly}
    onClick={onToggle}>{step.done ? "✓" : ""}</button>;
}

export function toggleReviewPoolStep(steps: ReviewPoolStep[], id: string) {
  return steps.map((step) => step.id === id ? { ...step, done: !step.done, completedDate: undefined } : step);
}

export function PoolActions({ label, children, triggerRef }: { label: string; children: ReactNode; triggerRef?: RefObject<HTMLElement | null> }) {
  return <details className="poolActions" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={(event) => {
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.open = false;
    event.currentTarget.querySelector("summary")?.focus();
  }}>
    <summary ref={triggerRef} aria-label={label}>⋯</summary>
    <div className="poolActionList" onMouseDown={(event) => {
      // WebKit otherwise focuses the dialog and closes this menu before click.
      if (event.button !== 0 || !(event.target instanceof HTMLButtonElement)) return;
      event.preventDefault();
      event.target.focus({ preventScroll: true });
    }} onClick={(event) => {
      if (!(event.target instanceof HTMLButtonElement)) return;
      const menu = event.currentTarget.closest("details");
      if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); }
    }}>{children}</div>
  </details>;
}

export function PoolNote({ label, note, readOnly, onChange }: { label: string; note: string; readOnly: boolean; onChange: (note: string) => void }) {
  const [open, setOpen] = useState(() => Boolean(note.trim()));
  if (readOnly && !note.trim()) return null;
  return <details className="poolNote" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>备注</summary>
    <textarea aria-label={label} value={note} readOnly={readOnly} maxLength={4000} rows={3} onChange={(event) => onChange(event.target.value)} />
  </details>;
}

export function ReviewPoolSteps({ label, steps = [], today, readOnly, onChange }: {
  label: string; steps?: ReviewPoolStep[]; today?: string; readOnly: boolean; onChange: (steps: ReviewPoolStep[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [focusStep, setFocusStep] = useState<string | null>(null);
  const editRef = useRef<HTMLElement>(null);
  useEffect(() => { if (focusStep) { editRef.current?.focus(); setFocusStep(null); } }, [focusStep]);
  const activeSteps = steps.filter((step) => !step.archived);
  const archivedSteps = steps.filter((step) => step.archived);
  return <section className="reviewPoolSteps" aria-label={`${label} 小任务`}>
    <div className="reviewPoolStepsHead">{activeSteps.length > 0 && <span>小任务</span>}
      {!readOnly && !adding && <button type="button" className="textButton" disabled={steps.length >= 50} onClick={() => { setEditing(null); setError(""); setAdding(true); }}>＋ 小任务</button>}</div>
    {activeSteps.length > 0 && <ul>{activeSteps.map((step, index) => <li key={step.id}>
      {editing?.id === step.id && !readOnly ? <form className="reviewPoolStepForm reviewPoolStepEditForm" aria-label={`修改小任务：${step.title}`} onKeyDown={submitFormOnEnter} onSubmit={(event) => {
        event.preventDefault();
        try { onChange(editReviewPoolStep(steps, step.id, editing.title)); setEditing(null); setFocusStep(step.id); setError(""); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "暂时无法修改小任务"); }
      }}><input autoFocus aria-label="修改小任务内容" required maxLength={500} value={editing.title} onChange={(event) => { setEditing({ ...editing, title: event.target.value }); setError(""); }} /><button type="submit" className="textButton">保存</button><button type="button" className="textButton" onClick={() => { setEditing(null); setFocusStep(step.id); setError(""); }}>取消</button></form> : <>
      <ReviewPoolStepCheck label={label} step={step} readOnly={readOnly} onToggle={() => onChange(toggleReviewPoolStep(steps, step.id))} /><span className={`reviewPoolStepTitle${step.done ? " reviewPoolStepDone" : ""}`}>{step.title}</span>
      {today !== undefined && (step.selectedDate === today || !step.done) && <button type="button" className="textButton reviewPoolStepChoose" disabled={readOnly}
        aria-label={`${step.selectedDate === today ? "取消今天的小任务" : "今天做小任务"}：${label} ${step.title}`}
        onClick={() => onChange(steps.map((current) => current.id === step.id ? { ...current, selectedDate: step.selectedDate === today ? undefined : today } : current))}>{step.selectedDate === today ? "取消今天" : "今天做"}</button>}
      {!readOnly && <PoolActions label={`管理小任务：${step.title}`} triggerRef={focusStep === step.id ? editRef : undefined}>
        <button type="button" onClick={() => { setAdding(false); setEditing({ id: step.id, title: step.title }); setError(""); }}>修改</button>
        <PoolOrderControls label={step.title} index={index} total={activeSteps.length} onMove={(direction) => onChange(movePoolEntry(steps, step.id, direction))} />
        <button type="button" onClick={() => onChange(setPoolEntryArchived(steps, step.id, true))}>归档小任务</button>
      </PoolActions>}
      </>}
    </li>)}</ul>}
    {archivedSteps.length > 0 && <details className="reviewPoolArchive"><summary>已归档小任务（{archivedSteps.length}）</summary>
      <ul>{archivedSteps.map((step) => <li key={step.id}><span className="reviewPoolStepTitle">{step.done ? "✓ " : ""}{step.title}</span>{!readOnly && <button type="button" className="textButton" onClick={() => onChange(setPoolEntryArchived(steps, step.id, false))}>恢复</button>}</li>)}</ul>
    </details>}
    {adding && !readOnly && <form className="reviewPoolStepForm" onKeyDown={submitFormOnEnter} onSubmit={(event) => {
      event.preventDefault();
      try { const step = createReviewPoolStep(steps, draft, crypto.randomUUID()); onChange([...steps, step]); setDraft(""); setError(""); }
      catch (cause) { setError(cause instanceof Error ? cause.message : "暂时无法添加小任务"); }
    }}><input autoFocus aria-label="小任务内容" required maxLength={500} value={draft} onChange={(event) => { setDraft(event.target.value); setError(""); }} /><button type="submit" className="textButton">添加</button><button type="button" className="textButton" onClick={() => { setAdding(false); setDraft(""); setError(""); }}>收起</button></form>}
    {error && <p className="reviewPoolStepError" role="alert">{error}</p>}
  </section>;
}

export function PoolOrderControls({ label, index, total, onMove }: { label: string; index: number; total: number; onMove: (direction: -1 | 1) => void }) {
  if (total < 2) return null;
  return <>
    {index > 0 && <button type="button" aria-label={`上移：${label}`} onClick={() => onMove(-1)}>上移</button>}
    {index < total - 1 && <button type="button" aria-label={`下移：${label}`} onClick={() => onMove(1)}>下移</button>}
  </>;
}

export type GroupActions = {
  onPlanStages: (target: PoolTarget, ids: string[], include: boolean) => void;
  onDeleteStages: (target: PoolTarget, ids: string[], group?: GroupRemoval) => void;
  groups?: PoolGroup[];
  onGroups: (target: PoolTarget, groups: PoolGroup[]) => void;
  onAssign: (id: string, groupId?: string) => void;
};

export function GroupSelect({ groups, value, onChange }: { groups: PoolGroup[]; value?: string; onChange: (id?: string) => void }) {
  if (!groups.length) return null;
  return <label className="poolGroupSelect">所属大阶段
    <select value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)}>
      <option value="">未分组</option>
      {groups.map((group) => <option key={group.id} value={group.id}>{group.title}</option>)}
    </select>
  </label>;
}

export function PoolTodayButton({ stages, target, today, label, group, onPlanStages }: {
  stages: PoolStage[]; target: PoolTarget; today: string; label: string; group?: boolean;
  onPlanStages: GroupActions["onPlanStages"];
}) {
  const status = stages.map((stage) => stageTodayStatus(stage, today));
  const include = status.some((item) => item.canPlan);
  const hasToday = status.some((item) => item.hasToday);
  if (!include && !hasToday) return null;
  const whole = group || status.some((item) => item.hasSteps);
  const action = target.kind === "exam" ? "复习" : "学";
  const scope = group ? "整个大阶段" : whole ? "整个阶段" : "";
  const text = include ? hasToday ? "补齐今天" : whole ? "今天全学" : target.kind === "exam" ? "今天做" : "今天学" : "取消今天";
  const description = include ? `今天${action}${scope}` : `取消今天${scope || (target.kind === "exam" ? "复习" : "学习")}`;
  return <button type="button" className={`textButton poolPlanButton${include ? "" : " reviewPoolSelected"}`}
    aria-label={`${description}：${label}`} title={include && whole ? "将未完成的小任务和没有小任务的阶段加入今天" : description}
    onClick={() => onPlanStages(target, stages.map((stage) => stage.id), include)}>{text}</button>;
}

export function PoolSections<T extends PoolStage & { poolGroupId?: string }>({ label, scopeName, stepCount, onDeleteStages, onPlanStages, today, groups, target, items, allItems, readOnly, onGroups, onAssign, onAdd, completed, render }: {
  allItems: T[];
  today?: string; onPlanStages: GroupActions["onPlanStages"];
  scopeName: string; stepCount: (item: T) => number; onDeleteStages: GroupActions["onDeleteStages"];
  label: (item: T) => string; groups: PoolGroup[]; target: PoolTarget; items: T[]; readOnly: boolean; onGroups: GroupActions["onGroups"];
  onAssign: GroupActions["onAssign"]; onAdd: (groupId?: string) => void; completed: (item: T) => boolean;
  render: (items: T[], selectGroup: (item: T) => ReactNode) => ReactNode;
}) {
  const [editing, setEditing] = useState<{ id?: string; title: string } | null>(null);
  const [error, setError] = useState("");
  const [closed, setClosed] = useState(new Set<string>());
  const [deleting, setDeleting] = useState<"batch" | PoolGroup | null>(null);
  const deletingGroup = deleting && deleting !== "batch" ? groups.find((entry) => entry.id === deleting.id) : undefined;
  const ungrouped = items.filter((item) => !item.poolGroupId);
  const selectGroup = (item: T) => <GroupSelect groups={groups} value={item.poolGroupId} onChange={(id) => {
    if (items.some((entry) => entry.id !== item.id && entry.poolGroupId === id && reviewChapterKey(label(entry)) === reviewChapterKey(label(item)))) {
      window.alert("目标分组中已有同名阶段，请先改名。");
      return;
    }
    setClosed((prev) => { const next = new Set(prev); if (id) next.delete(id); return next; });
    onAssign(item.id, id);
  }} />;
  const editor = editing && !readOnly && <form className="poolGroupEditor" onSubmit={(event) => {
    event.preventDefault();
    const title = editing.title.trim();
    if (!title) return setError("请填写大阶段名称");
    if (groups.some((group) => group.id !== editing.id && reviewChapterKey(group.title) === reviewChapterKey(title))) return setError("已有同名大阶段");
    if (editing.id) onGroups(target, groups.map((group) => group.id === editing.id ? { ...group, title } : group));
    else {
      const id = crypto.randomUUID();
      onGroups(target, [...groups, target.kind === "learning" ? { id, title, course: target.course } : { id, title, eventId: target.eventId }]);
    }
    setEditing(null);
  }}>
    <input autoFocus aria-label="大阶段名称" placeholder="大阶段名称" maxLength={500} required value={editing.title} onChange={(event) => { setEditing({ ...editing, title: event.target.value }); setError(""); }} />
    <button className="textButton" type="submit">保存</button>
    <button className="textButton" type="button" onClick={() => setEditing(null)}>取消</button>
    {error && <span role="alert">{error}</span>}
  </form>;
  return <>
    {!readOnly && <div className="poolGroupTools">
      {items.length > 0 && <button type="button" className="textButton poolStageDeleteButton" aria-haspopup="dialog" onClick={(event) => {
        // WebKit doesn't focus a clicked button before the nested dialog opens.
        event.currentTarget.focus({ preventScroll: true });
        setDeleting("batch");
      }}>批量删除阶段</button>}
      <button type="button" className="textButton" disabled={groups.length >= 500} onClick={() => { setEditing({ title: "" }); setError(""); }}>＋ 大阶段</button>
      <button type="button" className="textButton" onClick={() => onAdd()}>＋ 阶段</button>
    </div>}
    {!readOnly && (deletingGroup || (deleting === "batch" && items.length > 0)) && <PoolStageDeletion
      target={target} scopeName={scopeName} groups={groups} deletingGroup={deletingGroup}
      stages={(deletingGroup ? allItems.filter((item) => item.poolGroupId === deletingGroup.id) : items)
        .map((item) => ({ id: item.id, title: label(item), poolGroupId: item.poolGroupId, steps: stepCount(item), hidden: !!deletingGroup && !items.includes(item) }))}
      ungroupedNames={deletingGroup ? allItems.filter((item) => !item.poolGroupId).map(label) : []}
      onDelete={onDeleteStages} onClose={() => setDeleting(null)} />}
    {!editing?.id && editor}
    {groups.map((group, index) => {
      const children = items.filter((item) => item.poolGroupId === group.id);
      const open = !closed.has(group.id);
      const finished = children.filter(completed).length;
      const complete = children.length > 0 && finished === children.length;
      return <section key={group.id} className="poolGroup" aria-label={group.title}>
        <div className="poolGroupHead">
          <button type="button" className="poolGroupToggle" aria-expanded={open} onClick={() => {
            const next = new Set(closed);
            if (open) next.add(group.id); else next.delete(group.id);
            setClosed(next);
          }}>
            <span className={open ? "reviewPoolDisclosure reviewPoolDisclosureOpen" : "reviewPoolDisclosure"} aria-hidden="true">›</span>
            <strong>{group.title}</strong>
            <span aria-live="polite" aria-atomic="true" className={complete ? "poolGroupComplete" : undefined}>
              {complete && <span role="img" aria-label="大阶段已完成">✓</span>}{finished}/{children.length} 阶段
            </span>
          </button>
          {!readOnly && today && <PoolTodayButton group target={target} today={today} label={group.title} stages={children} onPlanStages={onPlanStages} />}
          {!readOnly && <PoolActions label={"管理大阶段：" + group.title}>
            <button type="button" onClick={() => { setClosed((prev) => { const next = new Set(prev); next.delete(group.id); return next; }); onAdd(group.id); }}>添加阶段</button>
            <button type="button" onClick={() => { setEditing(group); setError(""); }}>重命名</button>
            <PoolOrderControls label={group.title} index={index} total={groups.length} onMove={(direction) => onGroups(target, movePoolEntry(groups, group.id, direction))} />
            <button type="button" className="poolActionDanger" aria-haspopup="dialog" onClick={() => setDeleting(group)}>删除大阶段</button>
          </PoolActions>}
        </div>
        {editing?.id === group.id && editor}
        {open && <div className="poolGroupBody">{children.length ? render(children, selectGroup) : <span className="reviewPoolStepSummary">暂无阶段</span>}</div>}
      </section>;
    })}
    {ungrouped.length > 0 && <>{groups.length > 0 && <div className="poolUngrouped">未分组</div>}{render(ungrouped, selectGroup)}</>}
  </>;
}

function ReviewPoolItemEditor({ item, items, courseNames, onSave, onCancel }: {
  item: ReviewPoolItem; items: ReviewPoolItem[]; courseNames: string[];
  onSave: (names: Pick<ReviewPoolItem, "course" | "chapter">) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState({ course: item.course, chapter: item.chapter });
  const [error, setError] = useState("");
  return <form className="reviewPoolAddForm reviewPoolEditForm" aria-label="修改学习阶段" onKeyDown={submitFormOnEnter} onSubmit={(event) => {
    event.preventDefault();
    try { const edited = editReviewPoolItem(items, item.id, draft); onSave({ course: edited.course, chapter: edited.chapter }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "暂时无法修改学习阶段"); }
  }}>
    <div className="reviewPoolCourseField"><span>课程</span><ReviewPoolPicker options={courseNames} value={draft.course} label="修改复习课程" placeholder="选择或输入课程" listLabel="可选课程" expandLabel="展开全部课程" onChange={(course) => { setDraft({ ...draft, course }); setError(""); }} /></div>
    <label><span>学习阶段</span><input aria-label="修改学习阶段" required maxLength={500} value={draft.chapter} onChange={(event) => { setDraft({ ...draft, chapter: event.target.value }); setError(""); }} /></label>
    {error && <p role="alert">{error}</p>}
    <div className="reviewPoolAddActions"><button type="button" className="textButton" onClick={onCancel}>取消</button><button type="submit" className="primaryButton">保存</button></div>
  </form>;
}

function ReviewPoolStepSummary({ item, today }: { item: ReviewPoolItem; today: string }) {
  const { total, completed } = reviewPoolStepTodayCounts(item, today);
  if (!total) return null;
  const text = completed === total ? `今日完成 ${completed} 项` : completed ? `今日完成 ${completed}/${total} 项` : `今日小任务 ${total} 项`;
  return <span className="reviewPoolStepSummary">{text}</span>;
}

function ReviewPoolRow({ item, today, readOnly, onPlanStages, onChange, onDelete, ordering, onEdit, editForm, expanded, onToggle, initialFocusRef, renderSources }: {
  item: ReviewPoolItem;
  today: string;
  readOnly: boolean;
  onChange: ReviewPoolChange;
  onPlanStages: GroupActions["onPlanStages"];
  onDelete: () => void;
  ordering?: ReactNode;
  onEdit: () => void;
  editForm?: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  initialFocusRef?: RefObject<HTMLButtonElement | null>;
  renderSources?: (item: ReviewPoolItem) => ReactNode;
}) {
  const detailId = useId();
  const activeSteps = item.steps?.filter((step) => !step.archived) ?? [];
  return <li className={`reviewPoolItem${item.done ? " reviewPoolDone" : ""}`}>
    <div className="reviewPoolRow">
      <ReviewPoolCheck item={item} readOnly={readOnly} onChange={onChange} />
      <button type="button" className="reviewPoolChapter" aria-expanded={expanded} aria-controls={expanded ? detailId : undefined}
        aria-label={`${item.course} ${item.chapter}，${expanded ? "收起" : "展开"}详情`} ref={initialFocusRef} onClick={onToggle}>
        <span>{item.chapter}</span>
        <PoolStepProgress steps={activeSteps} />
        <span className={`reviewPoolDisclosure${expanded ? " reviewPoolDisclosureOpen" : ""}`} aria-hidden="true">›</span>
      </button>
      {!readOnly && <PoolTodayButton target={{ kind: "learning", course: item.course }} stages={[item]} today={today}
        label={`${item.course} ${item.chapter}`} onPlanStages={onPlanStages} />}
      {!readOnly && <PoolActions label={`管理学习阶段：${item.chapter}`}>
        <button type="button" onClick={onEdit}>修改阶段</button>{ordering}
        <button type="button" className="poolActionDanger" onClick={onDelete}>删除阶段</button>
      </PoolActions>}
    </div>
    {expanded && <div className="reviewPoolDetails" id={detailId}>
      {editForm}
      <ReviewPoolSteps label={`${item.course} ${item.chapter}`} steps={item.steps} today={today} readOnly={readOnly} onChange={(steps) => onChange(item.id, { steps })} />
      <PoolNote label={`${item.course} ${item.chapter} 备注`} note={item.note} readOnly={readOnly} onChange={(note) => onChange(item.id, { note })} />
      {item.sources.length > 0 && renderSources && <div className="reviewPoolSources"><h4>原有记录</h4>{renderSources(item)}</div>}
    </div>}
  </li>;
}

export function CourseReviewPoolDialog({ items, groups = [], onGroups, onAssign, onDeleteStages, onPlanStages, today, readOnly, onChange, onCreate, onDelete, onMove, courseNames, isCourseVisible, onClose, renderSources, initialItemId, importer }: ReviewPoolProps & GroupActions & {
  onCreate: (item: ReviewPoolItem) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  courseNames: string[];
  isCourseVisible: (course: string) => boolean;
  onClose: () => void;
  renderSources?: (item: ReviewPoolItem) => ReactNode;
  initialItemId?: string;
  importer?: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const initialFocusRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const createButton = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [focusItemId, setFocusItemId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ course: "", chapter: "", note: "", poolGroupId: undefined as string | undefined });
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(() => new Set(initialItemId ? [initialItemId] : []));
  const courses = groupReviewPoolItems(items.filter((item) => isCourseVisible(item.course)), groups.filter((group) => "course" in group && isCourseVisible(group.course)));
  const addForm = useRef<HTMLFormElement>(null);
  const [addingGroup, setAddingGroup] = useState(false);
  const courseOptions = [...new Set([...courseNames, ...courses.map((entry) => entry.course)])];

  useEffect(() => {
    if (!focusItemId) return;
    const stage = initialFocusRef.current;
    const course = stage?.closest<HTMLDetailsElement>(".reviewPoolCourse");
    if (course) course.open = true;
    stage?.focus();
    setFocusItemId(null);
  }, [focusItemId]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    initialFocusRef.current?.focus();
    initialFocusRef.current?.scrollIntoView({ block: "center" });
    return () => {
      dialog?.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  return <dialog className="reviewPoolDialog" ref={dialogRef} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="reviewPoolHead"><h2 id={titleId}>知识学习池</h2><div className="reviewPoolHeadActions">
      {!readOnly && importer && <button type="button" className="softButton reviewPoolAddButton" aria-expanded={importOpen} onClick={() => { setAdding(false); setEditingId(null); setImportOpen(!importOpen); }}>批量导入</button>}
      {!readOnly && <button type="button" ref={createButton} className="softButton reviewPoolAddButton" aria-expanded={adding} onClick={() => { setImportOpen(false); setEditingId(null); setAdding(!adding); setAddingGroup(false); setDraft((current) => current.poolGroupId && !groups.some((group) => group.id === current.poolGroupId) ? { ...current, poolGroupId: undefined } : current); setError(""); }}>＋ 新增</button>}
      <button type="button" className="reviewPoolClose" aria-label="关闭知识学习池" onClick={onClose}>×</button></div>
    </header>
    <div className="reviewPoolContents">
      {!readOnly && importOpen && importer}
      {adding && !readOnly && <form ref={addForm} className="reviewPoolAddForm" onKeyDown={submitFormOnEnter} onSubmit={(event) => {
        event.preventDefault();
        try {
          if (!isCourseVisible(draft.course)) throw new Error("该课程已结课");
          if (addingGroup) {
            const course = draft.course.trim();
            const title = draft.chapter.trim();
            if (!course || !title) throw new Error("请填写课程和大阶段名称");
            const target = { kind: "learning" as const, course };
            const parents = groupsForTarget(groups, target);
            if (parents.some((entry) => reviewChapterKey(entry.title) === reviewChapterKey(title))) throw new Error("已有同名大阶段");
            const id = crypto.randomUUID();
            onGroups(target, [...parents, { id, course, title }]);
            setDraft({ course, chapter: "", note: "", poolGroupId: id });
            setAddingGroup(false); setAdding(false); setError("");
            return;
          }
          if (draft.poolGroupId && !groupsForTarget(groups, { kind: "learning", course: draft.course }).some((group) => group.id === draft.poolGroupId)) throw new Error("原大阶段已移除，请重新选择。");
          const item = addReviewPoolStage(items, draft, crypto.randomUUID());
          onCreate(item);
          setDraft({ course: item.course, chapter: "", note: "", poolGroupId: item.poolGroupId });
          setFocusItemId(item.id);
          setAdding(false);
          setError("");
        } catch (cause) { setError(cause instanceof Error ? cause.message : "暂时无法添加"); }
      }}>
        <div className="reviewPoolCourseField"><span>课程</span><ReviewPoolPicker options={courseOptions} value={draft.course} label="复习课程" placeholder="选择或输入课程" listLabel="可选课程" expandLabel="展开全部课程" onChange={(course) => { setDraft({ ...draft, course, poolGroupId: undefined }); setError(""); }} /></div>
        <label>类型<select value={addingGroup ? "group" : "stage"} onChange={(event) => { setAddingGroup(event.target.value === "group"); setError(""); }}><option value="stage">阶段</option><option value="group">大阶段</option></select></label>
        {!addingGroup && <GroupSelect groups={groupsForTarget(groups, { kind: "learning", course: draft.course })} value={draft.poolGroupId} onChange={(poolGroupId) => setDraft({ ...draft, poolGroupId })} />}
        <label><span>{addingGroup ? "大阶段名称" : "学习阶段"}</span><input aria-label={addingGroup ? "大阶段名称" : "学习阶段"} required maxLength={500} placeholder={addingGroup ? "例如：基础复习" : "章节或学习内容"} value={draft.chapter} onChange={(event) => { setDraft({ ...draft, chapter: event.target.value }); setError(""); }} /></label>
        {!addingGroup && <label className="reviewPoolAddNote"><span>备注（可选）</span><textarea aria-label="新学习阶段备注" rows={2} maxLength={4000} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} /></label>}
        {error && <p role="alert">{error}</p>}
        <div className="reviewPoolAddActions"><button type="button" className="textButton" onClick={() => { setAdding(false); createButton.current?.focus(); }}>取消</button><button type="submit" className="primaryButton">添加</button></div>
      </form>}
      {courses.map(({ key, course, items: courseItems }) => <details open={courseItems.some((item) => item.id === initialItemId)} className="reviewPoolCourse" key={key} aria-label={course}>
        <summary className="poolCourseHeader"><strong>{course}</strong><span>{courseItems.filter((item) => item.done).length}/{courseItems.length} 阶段完成</span></summary>
        <PoolSections label={(item) => item.chapter} onAssign={onAssign} groups={groupsForTarget(groups, { kind: "learning", course })} target={{ kind: "learning", course }} items={courseItems} completed={(item) => item.done} readOnly={readOnly} onGroups={onGroups}
          scopeName={course} today={today} onPlanStages={onPlanStages} stepCount={(item) => item.steps?.length ?? 0} onDeleteStages={onDeleteStages}
          allItems={items.filter((item) => sameReviewCourse(item.course, course))}
          onAdd={(poolGroupId) => {
            setImportOpen(false); setAdding(true); setAddingGroup(false); setError(""); setEditingId(null);
            setDraft({ course, chapter: "", note: "", poolGroupId });
            requestAnimationFrame(() => { addForm.current?.scrollIntoView({ block: "center" }); addForm.current?.querySelector<HTMLInputElement>('[aria-label="学习阶段"]')?.focus(); });
          }}
          render={(siblings, selectGroup) => <ul className="reviewPoolList">{siblings.map((item, index) => <ReviewPoolRow key={item.id} onPlanStages={onPlanStages} item={item} today={today} readOnly={readOnly} onChange={onChange}
          onEdit={() => { setAdding(false); setExpanded((current) => new Set([...current, item.id])); setEditingId(item.id); }}
          editForm={editingId === item.id && !readOnly ? <ReviewPoolItemEditor item={item} items={items} courseNames={courseNames} onCancel={() => { setEditingId(null); setFocusItemId(item.id); }} onSave={(names) => {
            if (!isCourseVisible(names.course)) throw new Error("该课程已结课");
            onChange(item.id, names); setEditingId(null); setFocusItemId(item.id);
          }} /> : undefined}
          ordering={<>{selectGroup(item)}<PoolOrderControls label={item.chapter} index={index} total={siblings.length} onMove={(direction) => onMove(item.id, direction)} /></>}
          onDelete={() => onDelete(item.id)}
          expanded={expanded.has(item.id)} initialFocusRef={(focusItemId ?? initialItemId) === item.id ? initialFocusRef : undefined} renderSources={renderSources}
          onToggle={() => setExpanded((current) => { const next = new Set(current); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next; })} />)}</ul>} />
      </details>)}
      {courses.length === 0 && !adding && <p className="reviewPoolStepSummary">暂无学习阶段</p>}
    </div>
  </dialog>;
}

export function ReviewPoolToday({ items, groups = [], today, readOnly, onChange, onOpenItem }: ReviewPoolProps & { onOpenItem: (id: string) => void }) {
  const path = (item: ReviewPoolItem) => [item.course, groups.find((group) => group.id === item.poolGroupId)?.title, item.chapter].filter(Boolean).join(" · ");
  const selected = items.filter((item) => !item.archived && (reviewPoolItemVisibleOnDate(item, today) || item.steps?.some((step) => reviewPoolStepVisibleOnDate(step, today))));
  if (!selected.length) return null;
  return <section className="reviewPoolToday" aria-label="今日学习">
    <h2>今日学习</h2>
    <ul className="reviewPoolList">{selected.map((item) => <li className="reviewPoolTodayGroup" key={item.id}>
      {reviewPoolItemVisibleOnDate(item, today) ? <div className={`reviewPoolTodayRow${item.done ? " reviewPoolDone" : ""}`}>
        <ReviewPoolCheck item={item} readOnly={readOnly} onChange={onChange} />
        <button type="button" className="reviewPoolTodayTitle" aria-haspopup="dialog" onClick={() => onOpenItem(item.id)}>
          <span>{path(item)}</span><ReviewPoolStepSummary item={item} today={today} />
        </button>
        <button type="button" className="reviewPoolTodayCancel" disabled={readOnly} aria-label={`取消今天学习：${item.course} ${item.chapter}`}
          onClick={() => onChange(item.id, { selectedDate: undefined })}>取消今天</button>
      </div> : <button type="button" className="reviewPoolTodayCourse" aria-haspopup="dialog" onClick={() => onOpenItem(item.id)}>{path(item)}<ReviewPoolStepSummary item={item} today={today} /></button>}
      <ul className="reviewPoolTodaySteps">{item.steps?.filter((step) => reviewPoolStepVisibleOnDate(step, today)).map((step) => <li className="reviewPoolTodayRow" key={step.id}>
        <ReviewPoolStepCheck label={`${item.course} ${item.chapter}`} step={step} readOnly={readOnly} onToggle={() => onChange(item.id, { steps: toggleReviewPoolStep(item.steps ?? [], step.id) })} />
        <button type="button" className={`reviewPoolTodayTitle reviewPoolTodayStepTitle${step.done ? " reviewPoolStepDone" : ""}`} aria-haspopup="dialog" aria-label={`${path(item)} · ${step.title}`} onClick={() => onOpenItem(item.id)}>{step.title}</button>
        <button type="button" className="reviewPoolTodayCancel" disabled={readOnly} aria-label={`取消今天的小任务：${item.course} ${item.chapter} ${step.title}`}
          onClick={() => onChange(item.id, { steps: item.steps?.map((current) => current.id === step.id ? { ...current, selectedDate: undefined } : current) })}>取消今天</button>
      </li>)}</ul>
    </li>)}</ul>
  </section>;
}
