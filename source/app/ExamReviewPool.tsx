"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { groupsForTarget, reviewPoolStepTodayCounts, type ReviewPoolStep } from "@/lib/course-review-pool";
import { examReviewSummary, examReviewTaskSelectedOnDate, hasExamReviewSteps, isExamReviewCandidate, isExamReviewEvent, type examReviewTodaySteps, type ExamReviewData, type ExamReviewEvent } from "@/lib/exam-review-pool";
import { defaultTaskPlannedDate, taskCompletionDate, taskDeadlineLabel, taskModeOf, taskProgressOf, taskStatusOf, type TaskScheduleLike } from "@/lib/task-progress";
import { type GroupActions, PoolSections, PoolOrderControls, PoolActions, PoolNote, ReviewPoolStepCheck, ReviewPoolSteps, toggleReviewPoolStep } from "./CourseReviewPool";
import "./course-review-pool.css";
import "./exam-review-pool.css";

export type ExamReviewTask = TaskScheduleLike & { id: string; title: string; done: boolean; poolGroupId?: string; examEventId?: string; examSelectedDate?: string; examArchived?: true; examSteps?: ReviewPoolStep[] };

type ExamReviewTaskActions = GroupActions & {
  onMove: (id: string, direction: -1 | 1) => void;
  onCreateTask: (eventId: string, groupId?: string) => void;
  onEditTask: (taskId: string) => void;
  onToggleTask: (taskId: string) => void;
  onPlanToday: (taskId: string) => void;
  onCancelToday: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  onChangeSteps: (taskId: string, steps: ReviewPoolStep[]) => void;
};

type ExamReviewProps = ExamReviewTaskActions & {
  events: ExamReviewEvent[];
  tasks: ExamReviewTask[];
  courses: { id: string; title: string }[];
  today: string;
  readOnly: boolean;
  onChange: (eventId: string, review: { note: string }) => void;
};

const reviewOf = (event: ExamReviewEvent): ExamReviewData => event.examReview ?? { note: "", steps: [] };
const courseOf = (event: ExamReviewEvent, courses: ExamReviewProps["courses"]) => event.linkedCourseId ? courses.find((course) => course.id === event.linkedCourseId)?.title ?? "课程已移除" : "";
const dateOf = (event: ExamReviewEvent) => event.date ? `${event.date}${event.time ? ` ${event.time}` : ""}` : "日期待定";

function poolSummary(event: ExamReviewEvent, tasks: ExamReviewTask[], today: string) {
  tasks = tasks.filter((task) => !task.examArchived);
  const legacy = examReviewSummary(event, today);
  const completedToday = (task: ExamReviewTask) => taskStatusOf(task) === "已完成" && taskCompletionDate(task) === today;
  const todayTasks = tasks.filter((task) => !hasExamReviewSteps(task) && (completedToday(task) || examReviewTaskSelectedOnDate(task, today) && taskStatusOf(task) !== "已完成"));
  const todaySteps = tasks.map((task) => reviewPoolStepTodayCounts({ steps: task.examSteps }, today));
  return {
    total: tasks.length + legacy.total,
    completed: tasks.filter((task) => taskStatusOf(task) === "已完成").length + legacy.completed,
    todayTotal: todayTasks.length + legacy.todayTotal + todaySteps.reduce((count, steps) => count + steps.total, 0),
    todayCompleted: todayTasks.filter(completedToday).length + legacy.todayCompleted + todaySteps.reduce((count, steps) => count + steps.completed, 0),
  };
}

function ExamTodaySummary({ summary: { todayTotal, todayCompleted } }: { summary: ReturnType<typeof poolSummary> }) {
  if (!todayTotal) return null;
  return <span className="reviewPoolStepSummary">{todayCompleted ? todayCompleted === todayTotal ? `今日完成 ${todayCompleted} 项` : `今日完成 ${todayCompleted}/${todayTotal} 项` : `今日复习 ${todayTotal} 项`}</span>;
}

function ExamReviewTasks({ event, tasks, today, readOnly, initialStageId, groups, onGroups, onAssign, onMove, onCreateTask, onEditTask, onToggleTask, onPlanToday, onCancelToday, onDeleteTask, onChangeSteps }: Pick<ExamReviewProps, "tasks" | "today" | "readOnly"> & ExamReviewTaskActions & { event: ExamReviewEvent; initialStageId?: string }) {
  const [expandedStages, setExpandedStages] = useState(() => new Set(initialStageId ? [initialStageId] : []));
  const sectionId = useId();
  const legacySteps = event.examReview?.steps ?? [];
  const activeTasks = tasks.filter((task) => !task.examArchived);
  return <section className="reviewPoolSteps examReviewSteps" aria-label={`${event.title} 训练阶段`}>
    <PoolSections label={(task) => task.title} onAssign={onAssign} groups={groupsForTarget(groups, { kind: "exam", eventId: event.id })} target={{ kind: "exam", eventId: event.id }}
      items={activeTasks} readOnly={readOnly} onGroups={onGroups} onAdd={(id) => onCreateTask(event.id, id)}
      completed={(task) => taskStatusOf(task) === "已完成"} render={(siblings, selectGroup) => <ul>{siblings.map((task, index) => {
      const done = taskStatusOf(task) === "已完成";
      const expanded = expandedStages.has(task.id);
      const detailId = `${sectionId}-stage-${task.id}`;
      const activeSteps = task.examSteps?.filter((step) => !step.archived) ?? [];
      const selectedToday = examReviewTaskSelectedOnDate(task, today);
      const plannedDate = defaultTaskPlannedDate(task);
      const multi = taskModeOf(task) === "multi";
      const schedule = [multi && !done ? `${taskProgressOf(task)}%` : "", plannedDate ? `${plannedDate} 推进` : "", task.due ? `截止 ${taskDeadlineLabel(task)}` : ""].filter(Boolean).join(" · ");
      return <li key={task.id} className="examReviewStage">
        <div className="examReviewStageRow">
          <button type="button" role="checkbox" className="checkButton reviewPoolCheck" aria-checked={done}
            aria-label={`${done ? "重新打开训练阶段" : "完成训练阶段"}：${event.title} · ${task.title}`} disabled={readOnly}
            onClick={() => onToggleTask(task.id)}>{done ? "✓" : ""}</button>
          <div className="reviewPoolStepTitle examReviewTaskText">
            <button type="button" className="taskTitleButton examReviewStageToggle" aria-expanded={expanded} aria-controls={expanded ? detailId : undefined} onClick={() => setExpandedStages((current) => {
              const next = new Set(current);
              if (next.has(task.id)) next.delete(task.id);
              else next.add(task.id);
              return next;
            })}>
              <span className={done ? "reviewPoolStepDone" : undefined}>{task.title}</span>
              {activeSteps.length > 0 && <span className="poolStepProgress" aria-label={`已完成 ${activeSteps.filter((step) => step.done).length}/${activeSteps.length} 项小任务`}>{activeSteps.filter((step) => step.done).length}/{activeSteps.length}</span>}
              <span className={`reviewPoolDisclosure${expanded ? " reviewPoolDisclosureOpen" : ""}`} aria-hidden="true">›</span>
            </button>
            {schedule && <span className="examReviewTaskMeta">{schedule}</span>}
          </div>
          {activeSteps.length === 0 && (selectedToday || !done) && <button type="button" className="textButton reviewPoolStepChoose" disabled={readOnly}
            aria-label={`${selectedToday ? "取消今天复习" : "今天复习"}：${event.title} · ${task.title}`}
            onClick={() => selectedToday ? onCancelToday(task.id) : onPlanToday(task.id)}>{selectedToday ? "取消今天" : "今天做"}</button>}
          {!readOnly && <PoolActions label={`管理训练阶段：${task.title}`}>
            <button type="button" onClick={() => onEditTask(task.id)}>修改阶段</button>
            {selectGroup(task)}
            <PoolOrderControls label={task.title} index={index} total={siblings.length} onMove={(direction) => onMove(task.id, direction)} />
            <button type="button" className="poolActionDanger" onClick={() => onDeleteTask(task.id)}>删除阶段</button>
          </PoolActions>}
        </div>
        {expanded && <div id={detailId} className="examReviewStageSteps">
          <ReviewPoolSteps label={task.title} steps={task.examSteps} today={event.done ? undefined : today} readOnly={readOnly} onChange={(steps) => onChangeSteps(task.id, steps)} />
          {readOnly && !task.examSteps?.length && <p className="examReviewTaskMeta">暂无小任务</p>}
        </div>}
      </li>;
    })}</ul>} />
    {legacySteps.length > 0 && <div className="examReviewLegacyTasks"><p>待转换的旧任务（整理任务空间后可转换）</p><ul>{legacySteps.map((step) => <li key={step.id}><span aria-label={step.done ? "已完成" : "未完成"}>{step.done ? "✓" : "○"}</span><span className={`reviewPoolStepTitle${step.done ? " reviewPoolStepDone" : ""}`}>{step.title}</span></li>)}</ul></div>}
  </section>;
}

export function ExamReviewPoolEntry({ onOpen }: { onOpen: () => void }) {
  return <button type="button" className="panel reviewPoolEntry examReviewPoolEntry" aria-haspopup="dialog" onClick={onOpen}>
    <svg width="25" height="25" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 4H5v17h14V4h-3M8 3h8v4H8V3Zm0 9h8m-8 4h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
    <span>考试池</span><span className="reviewPoolEntryArrow" aria-hidden="true">↗</span>
  </button>;
}

export function ExamReviewPoolDialog({ events, tasks, courses, today, readOnly, initialEventId, initialStageId, onClose, onChange, onCreateExam, onEditExam, onToggleExam, onExcludeExam, groups, onGroups, onAssign, onMove, onCreateTask, onEditTask, onToggleTask, onPlanToday, onCancelToday, onDeleteTask, onChangeSteps, importer }: ExamReviewProps & {
  initialEventId?: string;
  initialStageId?: string;
  importer?: ReactNode;
  onClose: () => void;
  onCreateExam: () => void;
  onEditExam: (eventId: string) => void;
  onToggleExam: (eventId: string) => void;
  onExcludeExam: (eventId: string, excluded: boolean) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const initialRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [scope, setScope] = useState<"active" | "finished" | "excluded">(() => {
    const initial = events.find((event) => event.id === initialEventId);
    return initial?.examReview?.excluded ? "excluded" : initial?.done ? "finished" : "active";
  });
  const [expanded, setExpanded] = useState(() => new Set(initialEventId ? [initialEventId] : []));
  const [removed, setRemoved] = useState<{ id: string; title: string } | null>(null);
  const [focusEvent, setFocusEvent] = useState<string | null>(null);
  const exams = events.filter(isExamReviewEvent);
  const excluded = events.filter((event) => isExamReviewCandidate(event) && event.examReview?.excluded);
  const tasksByExam = new Map<string, ExamReviewTask[]>();
  for (const task of tasks) {
    if (!task.examEventId) continue;
    const related = tasksByExam.get(task.examEventId);
    if (related) related.push(task);
    else tasksByExam.set(task.examEventId, [task]);
  }
  const search = query.trim().normalize("NFKC").toLocaleLowerCase();
  const visible = (scope === "excluded" ? excluded : exams.filter((event) => event.done === (scope === "finished")))
    .filter((event) => !search || `${event.title} ${courseOf(event, courses)}`.normalize("NFKC").toLocaleLowerCase().includes(search))
    .sort((left, right) => (left.date || "9999").localeCompare(right.date || "9999") || left.time.localeCompare(right.time));
  const courseGroups = new Map<string | undefined, ExamReviewEvent[]>();
  for (const event of visible) {
    const group = courseGroups.get(event.linkedCourseId) ?? [];
    group.push(event);
    courseGroups.set(event.linkedCourseId, group);
  }
  const restoreExam = (event: ExamReviewEvent) => {
    if (readOnly) return;
    onExcludeExam(event.id, false);
    setRemoved(null);
    setQuery("");
    setScope(event.done ? "finished" : "active");
    setExpanded((current) => new Set([...current, event.id]));
    setFocusEvent(event.id);
  };
  useEffect(() => { if (removed) undoRef.current?.focus(); }, [removed]);
  useEffect(() => { if (focusEvent) { initialRef.current?.focus(); setFocusEvent(null); } }, [focusEvent]);
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    (initialRef.current ?? closeRef.current)?.focus();
    initialRef.current?.scrollIntoView({ block: "center" });
    return () => { dialog?.close(); if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);
  return <dialog ref={dialogRef} className="reviewPoolDialog examReviewPoolDialog" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="reviewPoolHead"><h2 id={titleId}>考试池</h2><div className="reviewPoolHeadActions">
      {!readOnly && importer && <button type="button" className="softButton reviewPoolAddButton" aria-expanded={importOpen} onClick={() => setImportOpen(!importOpen)}>批量导入</button>}
      <button type="button" className="softButton reviewPoolAddButton" disabled={readOnly} onClick={onCreateExam}>＋ 新增考试</button>
      <button type="button" ref={closeRef} className="reviewPoolClose" aria-label="关闭考试池" onClick={onClose}>×</button>
    </div></header>
    <div className="reviewPoolContents">
      {!readOnly && importOpen && importer}
      <div className="examReviewFilters"><div className="examReviewScope" aria-label="考试状态"><button type="button" aria-pressed={scope === "active"} onClick={() => setScope("active")}>未结束 <span>{exams.filter((event) => !event.done).length}</span></button><button type="button" aria-pressed={scope === "finished"} onClick={() => setScope("finished")}>已结束 <span>{exams.filter((event) => event.done).length}</span></button>{(excluded.length > 0 || scope === "excluded") && <button type="button" aria-pressed={scope === "excluded"} onClick={() => setScope("excluded")}>已移出 <span>{excluded.length}</span></button>}</div>
        <input type="search" aria-label="搜索考试" placeholder="搜索考试或课程" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      {removed && !readOnly && <div className="reviewPoolStepUndo"><span role="status">已移出 {removed.title}，原事项保留</span><button type="button" ref={undoRef} className="textButton" onClick={() => { const event = events.find((item) => item.id === removed.id); if (event && isExamReviewCandidate(event)) restoreExam(event); else setRemoved(null); }}>撤销</button></div>}
      {scope === "excluded" && <p className="examReviewExcludedHint">原事项和复习内容均保留，可随时恢复。</p>}
      {!visible.length && <p className="examReviewEmpty">{search ? "没有匹配的考试" : scope === "excluded" ? "暂无移出的考试" : scope === "finished" ? "暂无已结束考试" : "暂无考试"}</p>}
      {[...courseGroups].map(([courseId, events]) => {
        const summaries = events.map((event) => poolSummary(event, tasksByExam.get(event.id) ?? [], today));
        const complete = summaries.reduce((sum, item) => sum + item.completed, 0);
        const total = summaries.reduce((sum, item) => sum + item.total, 0);
        return <details open key={courseId ?? "unlinked"} className="reviewPoolCourse">
          <summary className="poolCourseHeader"><strong>{courseOf(events[0], courses) || "未关联课程"}</strong><span>{complete}/{total} 阶段完成</span></summary>
          <ul className="reviewPoolList examReviewExamList">{events.map((event) => {
        const open = expanded.has(event.id);
        const review = reviewOf(event);
        const relatedTasks = tasksByExam.get(event.id) ?? [];
        const summary = poolSummary(event, relatedTasks, today);
        if (scope === "excluded") return <li key={event.id} className="examReviewExam examReviewExcludedRow">
          <div className="examReviewExamTitle"><strong>{event.title}</strong><span className="examReviewExamMeta">{dateOf(event)}</span></div>
          <button type="button" className="textButton" disabled={readOnly} aria-label={`恢复到考试池：${event.title}`} onClick={() => restoreExam(event)}>恢复到考试池</button>
        </li>;
        return <li key={event.id} className="examReviewExam">
          <div className="examReviewExamRow">
          <button type="button" ref={(focusEvent ?? initialEventId) === event.id ? initialRef : undefined} className="examReviewExamToggle" aria-expanded={open} aria-label={`${open ? "收起" : "展开"}考试复习：${event.title}`} onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(event.id)) next.delete(event.id); else next.add(event.id); return next; })}>
            <span className="examReviewExamTitle"><strong>{event.title}</strong><span className="examReviewExamMeta">{event.assessmentType === "quiz" ? "测验 · " : ""}{dateOf(event)}</span><ExamTodaySummary summary={summary} /></span>
            <span className="examReviewExamCount">{summary.completed}/{summary.total}</span><span className={`reviewPoolDisclosure${open ? " reviewPoolDisclosureOpen" : ""}`} aria-hidden="true">›</span>
          </button>
          {!readOnly && <PoolActions label={`管理考试：${event.title}`}>
            <button type="button" onClick={() => onEditExam(event.id)}>修改考试</button>
            <button type="button" onClick={() => onToggleExam(event.id)}>{event.done ? "重新打开考试" : "标记考试结束"}</button>
            <button type="button" className="poolActionDanger" title="保留原事项与复习记录" onClick={() => { onExcludeExam(event.id, true); setRemoved({ id: event.id, title: event.title }); }}>移出考试池</button>
          </PoolActions>}
          </div>
          {open && <div className="reviewPoolDetails examReviewExamDetails">
            <ExamReviewTasks groups={groups} onGroups={onGroups} onAssign={onAssign} onMove={onMove} event={event} tasks={relatedTasks} today={today} readOnly={readOnly} initialStageId={initialStageId} onCreateTask={onCreateTask} onEditTask={onEditTask} onToggleTask={onToggleTask} onPlanToday={onPlanToday} onCancelToday={onCancelToday} onDeleteTask={onDeleteTask} onChangeSteps={onChangeSteps} />
            <PoolNote label={`${event.title} 复习备注`} note={review.note} readOnly={readOnly} onChange={(note) => onChange(event.id, { note })} />
          </div>}
        </li>;
          })}</ul>
        </details>;
      })}
    </div>
  </dialog>;
}

export function ExamReviewToday({ rows, groups, readOnly, onOpenStage, onChangeSteps }: {
  groups?: GroupActions["groups"];
  rows: ReturnType<typeof examReviewTodaySteps>;
  readOnly: boolean;
  onOpenStage: (eventId: string, stageId: string) => void;
  onChangeSteps: (id: string, change: (steps: ReviewPoolStep[]) => ReviewPoolStep[]) => void;
}) {
  if (!rows.length) return null;
  return <section className="reviewPoolToday" aria-label="今日考试小任务">
    <h2>今日考试小任务</h2>
    {rows.map(({ event, task, step }) => <div className="reviewPoolTodayRow" key={JSON.stringify([task.id, step.id])}>
      <ReviewPoolStepCheck label={`${event.title} ${task.title}`} step={step} readOnly={readOnly} onToggle={() => onChangeSteps(task.id, (steps) => toggleReviewPoolStep(steps, step.id))} />
      <button type="button" className="reviewPoolTodayTitle" aria-haspopup="dialog" onClick={() => onOpenStage(event.id, task.id)}>
        <span className={step.done ? "reviewPoolStepDone" : undefined}>{step.title}</span>
        <span className="examReviewTaskMeta">{[event.title, groups?.find((group) => group.id === task.poolGroupId)?.title, task.title].filter(Boolean).join(" · ")}</span>
      </button>
      <button type="button" className="reviewPoolTodayCancel" disabled={readOnly} aria-label={`取消今天的小任务：${task.title} ${step.title}`} onClick={() => onChangeSteps(task.id, (steps) => steps.map((item) => item.id === step.id ? { ...item, selectedDate: undefined } : item))}>取消今天</button>
    </div>)}
  </section>;
}
