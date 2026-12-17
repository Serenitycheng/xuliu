import { createReviewPoolItem, createReviewPoolStep, editReviewPoolItem, reviewPoolCourseVisibility, sameReviewCourse, type CourseReviewPool, type ReviewPoolItem, type ReviewPoolStep } from "./course-review-pool.ts";
import { isExamReviewEvent, type ExamReviewEvent, type ExamReviewTask } from "./exam-review-pool.ts";
import type { PoolImportPlan, PoolImportStep } from "./pool-import-script.ts";
import { reviewChapterKey } from "./review-chapter.ts";

type TrainingTask = ExamReviewTask & { requirements?: string; parentId?: string; parentMilestoneId?: string };
export type PoolImportWorkspace = {
  reviewPool?: CourseReviewPool;
  tasks: TrainingTask[];
  milestones: ExamReviewEvent[];
  courses: { id: string; title: string; ended?: boolean }[];
  timeEntries?: { taskId: string; targetKind?: "task" | "milestone" }[];
};
export type PoolImportTarget = { kind: "learning"; course: string } | { kind: "exam"; eventId: string };
export type PoolImportMode = "add" | "update" | "sync";

type ImportStage = PoolImportPlan["stages"][number];
type ImportRow = { title: string; status: string; created: boolean; added: string[]; changes?: string[]; archivedSteps?: number; deletedSteps?: number };

function addSteps(existing: ReviewPoolStep[], titles: string[], uid: () => string) {
  const steps = [...existing];
  const added: string[] = [];
  for (const title of titles) {
    if (steps.some((step) => reviewChapterKey(step.title) === reviewChapterKey(title))) continue;
    steps.push(createReviewPoolStep(steps, title, uid()));
    added.push(title);
  }
  return { steps, added, changes: [] as string[], archivedSteps: 0, deletedSteps: 0 };
}

function matchesLegacyStage(current: string, stage: PoolImportPlan["stages"][number]) {
  const key = reviewChapterKey(current);
  if (stage.legacyTitle !== undefined && key === reviewChapterKey(stage.legacyTitle)) return true;
  if (stage.legacyCode !== undefined && /^\d+(?:\.\d+)+/.exec(key)?.[0] === stage.legacyCode) return true;
  if (stage.legacyNumber === undefined) return false;
  const number = /^(?:第(\d+)[章讲节]|(?:lecture|lec|l)0?(\d+)(?![\da-z]))/.exec(key);
  return Number(number?.[1] ?? number?.[2]) === stage.legacyNumber;
}

function findByTitle<T extends { id: string }>(items: T[], label: (item: T) => string, { id, title, previousTitle }: { id?: string; title: string; previousTitle?: string }) {
  const key = reviewChapterKey(title);
  const previousKey = previousTitle && reviewChapterKey(previousTitle);
  const matches = items.filter((item) => {
    const current = reviewChapterKey(label(item));
    return current === key || current === previousKey;
  });
  if (id) {
    const byId = items.find((item) => item.id === id);
    if (matches.some((item) => item.id !== id)) throw new Error(`「${title}」的编号与已有标题冲突，请使用导出的编号或省略 id。`);
    if (byId) return byId;
    if (previousTitle) throw new Error(`没有找到编号为「${id}」的原记录。`);
    return undefined;
  }
  if (matches.length > 1) throw new Error(`「${title}」匹配到多条记录，请核对标题后再导入。`);
  if (!matches.length && previousTitle) throw new Error(`没有找到要改名的「${previousTitle}」。`);
  return matches[0];
}

function findStage<T extends { id: string }>(items: T[], label: (item: T) => string, stage: ImportStage, isHidden: (item: T) => boolean) {
  const visibleTitles = new Set(items.filter((item) => !isHidden(item)).map((item) => reviewChapterKey(label(item))));
  const candidates = items.filter((item) => !isHidden(item) || item.id === stage.id || !visibleTitles.has(reviewChapterKey(label(item))));
  const exact = findByTitle(candidates, label, stage);
  if (exact || stage.id) return exact;
  const legacy = candidates.filter((item) => matchesLegacyStage(label(item), stage));
  const visible = legacy.filter((item) => !isHidden(item));
  const matches = visible.length ? visible : legacy;
  if (matches.length > 1) throw new Error(`「${stage.title}」匹配到多个阶段，请核对后再导入。`);
  return matches[0];
}

function stepHasHistory(step: ReviewPoolStep) {
  return Boolean(step.archived || step.done || step.selectedDate || step.completedDate);
}

function updateSteps(existing: ReviewPoolStep[], drafts: PoolImportStep[], uid: () => string, prune = false) {
  const active: ReviewPoolStep[] = [];
  const created: ReviewPoolStep[] = [];
  const changes: string[] = [];
  const used = new Set<string>();
  const titles = new Set<string>();
  let archivedSteps = 0;
  let deletedSteps = 0;
  for (const draft of drafts) {
    const entry = typeof draft === "string" ? { title: draft } : draft;
    const key = reviewChapterKey(entry.title);
    const old = findByTitle(existing, (step) => step.title, entry);
    if (titles.has(key) || old && used.has(old.id)) throw new Error(`小任务「${entry.title}」在导入列表中重复。`);
    titles.add(key);
    if (!old) {
      const step = createReviewPoolStep(prune ? active : [...existing, ...created], entry.title, entry.id ?? uid());
      if (existing.some((item) => item.id === step.id) || active.some((item) => item.id === step.id)) throw new Error("小任务编号冲突。");
      created.push(step);
      active.push(step);
      continue;
    }
    used.add(old.id);
    const { archived, ...step } = old;
    if (archived) changes.push(`恢复「${entry.title}」`);
    if (step.title !== entry.title) changes.push(`改名「${step.title}」→「${entry.title}」`);
    active.push({ ...step, title: entry.title });
  }
  const originalOrder = existing.filter((step) => used.has(step.id) && !step.archived).map((step) => step.id);
  const originalIds = new Set(originalOrder);
  const nextOrder = active.filter((step) => originalIds.has(step.id)).map((step) => step.id);
  if (nextOrder.some((id, index) => id !== originalOrder[index])) changes.push("调整小任务顺序");
  const archived = existing.filter((step) => !used.has(step.id)).flatMap((step) => {
    if (step.archived) return [step];
    if (prune && !stepHasHistory(step)) {
      changes.push(`删除未完成小任务「${step.title}」`);
      deletedSteps++;
      return [];
    }
    changes.push(`归档「${step.title}」`);
    archivedSteps++;
    return [{ ...step, archived: true as const }];
  });
  const steps = [...active, ...archived];
  if (steps.length > 50) throw new Error("每个阶段最多保存 50 个小任务（含归档记录）。");
  return { steps, added: created.map((step) => step.title), changes, archivedSteps, deletedSteps };
}

function stageImport(stage: ImportStage, existing: { title: string; note?: string; steps?: ReviewPoolStep[] } | undefined, mode: PoolImportMode, uid: () => string) {
  const shouldUpdate = mode !== "add" && existing !== undefined;
  const current = existing?.steps ?? [];
  const drafts = stage.steps ?? [];
  const { steps, added, changes = [], archivedSteps = 0, deletedSteps = 0 } = mode !== "add" && stage.steps !== undefined
    ? updateSteps(current, drafts, uid, mode === "sync")
    : addSteps(current, drafts.map((step) => typeof step === "string" ? step : step.title), uid);
  const title = shouldUpdate && (stage.previousTitle || stage.id || mode === "sync") ? stage.title : existing?.title ?? stage.title;
  const note = shouldUpdate && stage.note !== undefined ? stage.note : existing ? existing.note : stage.note ?? "";
  if (existing && title !== existing.title) changes.unshift(`阶段改名「${existing.title}」→「${title}」`);
  if (existing && (note ?? "") !== (existing.note ?? "")) changes.push(note ? "更新阶段备注" : "清空阶段备注");
  return { title, note, steps, added, changes, archivedSteps, deletedSteps };
}

function learningStageHasHistory(item: ReviewPoolItem) {
  return Boolean(item.done || item.progress || item.previousProgress !== undefined || item.note.trim()
    || item.selectedDate || item.completedDate || item.sources.length || item.steps?.some(stepHasHistory));
}

function examStageHasHistory(task: TrainingTask, workspace: PoolImportWorkspace) {
  // Only discard a stage that contains the default training fields and no personal records.
  const defaults: Record<string, unknown> = {
    id: task.id, title: task.title, area: task.area, source: task.source, examEventId: task.examEventId,
    courseId: task.courseId, mode: "single", done: false, today: false, elapsed: 0,
    showOnCalendar: false, requirements: "", parentCandidate: false, progress: 0, status: "未开始",
  };
  const hasDetails = Object.entries(task).some(([key, value]) => {
    if (key === "examSteps") return task.examSteps?.some(stepHasHistory);
    if (value === undefined || (Array.isArray(value) && value.length === 0)) return false;
    return !Object.hasOwn(defaults, key) || value !== defaults[key];
  });
  return hasDetails || workspace.tasks.some((other) => other.parentId === task.id)
    || Boolean(workspace.timeEntries?.some((entry) => entry.taskId === task.id && (entry.targetKind ?? "task") === "task"))
    || Boolean(workspace.reviewPool?.items.some((item) => item.sources.some((source) => source.kind === "task" && source.id === task.id)))
    || Boolean(workspace.reviewPool?.removedSources?.some((source) => source.kind === "task" && source.id === task.id));
}

function replaceScope<T>(all: T[], inScope: (item: T) => boolean, replacement: T[]) {
  // Keep unrelated records in their original relative order.
  const first = all.findIndex(inScope);
  if (first < 0) return [...all, ...replacement];
  return [...all.slice(0, first), ...replacement, ...all.slice(first).filter((item) => !inScope(item))];
}

type StageFields = ReturnType<typeof stageImport>;
type SyncAdapter<T extends { id: string; done: boolean }> = {
  label: (item: T) => string;
  archived: (item: T) => boolean;
  describe: (item: T) => { title: string; note?: string; steps?: ReviewPoolStep[] };
  hasHistory: (item: T) => boolean;
  archive: (item: T) => T;
  update: (item: T, fields: StageFields) => T;
  create: (id: string, fields: StageFields) => T;
};

function syncStages<T extends { id: string; done: boolean }>(existing: T[], plan: PoolImportPlan, uid: () => string, ids: Set<string>, adapter: SyncAdapter<T>) {
  const active: T[] = [];
  const history: T[] = [];
  const used = new Set<string>();
  const titles = new Set<string>();
  const rows: ImportRow[] = [];
  for (const stage of plan.stages) {
    const old = findStage(existing, adapter.label, stage, adapter.archived);
    const key = reviewChapterKey(stage.title);
    if (titles.has(key) || old && used.has(old.id)) throw new Error(`阶段「${stage.title}」在导入列表中重复。`);
    titles.add(key);
    const fields = stageImport(stage, old && adapter.describe(old), "sync", uid);
    if (old) {
      used.add(old.id);
      if (adapter.archived(old)) fields.changes.unshift("重新加入计划，保留原记录");
      if (old.done && (fields.added.length || fields.changes.length)) fields.changes.push("保留阶段原完成记录");
      active.push(adapter.update(old, fields));
    } else {
      const id = stage.id ?? uid();
      if (ids.has(id)) throw new Error(`阶段「${stage.title}」编号已被其他记录使用。`);
      ids.add(id);
      active.push(adapter.create(id, fields));
    }
    rows.push({
      title: fields.title, status: old ? fields.changes.length || fields.added.length ? "更新阶段" : "已有阶段" : "新建阶段",
      created: !old, added: fields.added, changes: fields.changes,
      archivedSteps: fields.archivedSteps, deletedSteps: fields.deletedSteps,
    });
  }
  for (const item of existing) {
    if (used.has(item.id)) continue;
    if (adapter.archived(item)) { history.push(item); continue; }
    const retained = adapter.hasHistory(item);
    const subtaskCount = adapter.describe(item).steps?.length ?? 0;
    if (retained) history.push(adapter.archive(item));
    rows.push({
      title: adapter.label(item), status: retained ? "移出计划" : "删除阶段", created: false, added: [],
      changes: [retained ? "保留完成记录、进度或个人资料" : "未完成且没有个人记录",
        ...(subtaskCount ? [retained ? `随阶段保留 ${subtaskCount} 个小任务` : `随阶段删除 ${subtaskCount} 个小任务`] : [])],
      deletedSteps: retained ? 0 : subtaskCount,
    });
  }
  const originalOrder = existing.filter((item) => used.has(item.id) && !adapter.archived(item)).map((item) => item.id);
  const originalIds = new Set(originalOrder);
  const nextOrder = active.filter((item) => originalIds.has(item.id)).map((item) => item.id);
  return { items: [...active, ...history], rows, reordered: nextOrder.some((id, index) => id !== originalOrder[index]) };
}

function summarizeImport(rows: ImportRow[], reordered = false) {
  const stages = rows.filter((row) => row.created).length;
  const steps = rows.reduce((count, row) => count + row.added.length, 0);
  const archivedStages = rows.filter((row) => row.status === "移出计划").length;
  const deletedStages = rows.filter((row) => row.status === "删除阶段").length;
  const updated = rows.filter((row) => !row.created && row.status !== "移出计划" && row.status !== "删除阶段" && row.changes?.length).length;
  const archivedSteps = rows.reduce((count, row) => count + (row.archivedSteps ?? 0), 0);
  const deletedSteps = rows.reduce((count, row) => count + (row.deletedSteps ?? 0), 0);
  return { rows, stages, steps, updated, archivedStages, deletedStages, archivedSteps, deletedSteps, reordered,
    hasChanges: Boolean(stages || steps || updated || archivedStages || deletedStages || reordered) };
}

function preparePoolSync(workspace: PoolImportWorkspace, plan: PoolImportPlan, target: PoolImportTarget, uid: () => string) {
  const pool = workspace.reviewPool ?? { version: 1 as const, items: [] };
  const ids = new Set([...pool.items, ...workspace.tasks, ...workspace.milestones].map((item) => item.id));
  if (target.kind === "learning") {
    const course = target.course.trim();
    if (!course || !reviewPoolCourseVisibility(workspace.courses)(course)) throw new Error("请选择未结课的课程。");
    if (plan.course && !sameReviewCourse(plan.course, course)) throw new Error("完整计划的课程与所选课程不一致。");
    const inScope = (item: ReviewPoolItem) => sameReviewCourse(item.course, course);
    const existing = pool.items.filter(inScope);
    const courseName = existing[0]?.course ?? course;
    const result = syncStages<ReviewPoolItem>(existing, plan, uid, ids, {
      label: (item) => item.chapter, archived: (item) => Boolean(item.archived),
      describe: (item) => ({ title: item.chapter, note: item.note, steps: item.steps }),
      hasHistory: learningStageHasHistory,
      archive: (item) => ({ ...item, archived: true }),
      update: (item, fields) => {
        const { archived: _archived, steps: _steps, ...rest } = item;
        return { ...rest, chapter: fields.title, note: fields.note ?? "", ...(fields.steps.length ? { steps: fields.steps } : {}) };
      },
      create: (id, fields) => ({ ...createReviewPoolItem([], { course: courseName, chapter: fields.title, note: fields.note ?? "" }, id),
        ...(fields.steps.length ? { steps: fields.steps } : {}) }),
    });
    const items = replaceScope(pool.items, inScope, result.items);
    if (items.length > 500) throw new Error("复习池最多保存 500 个阶段（含归档记录）。");
    return { ...summarizeImport(result.rows, result.reordered), patch: { reviewPool: { ...pool, items } } };
  }
  const exam = workspace.milestones.find((event) => event.id === target.eventId);
  if (!exam || exam.done || !isExamReviewEvent(exam)) throw new Error("请选择一个未结束的考试。");
  if (plan.exam && reviewChapterKey(plan.exam) !== reviewChapterKey(exam.title)) throw new Error("完整计划的考试与所选考试不一致。");
  const linkedCourse = workspace.courses.find((course) => course.id === exam.linkedCourseId);
  if (plan.course && linkedCourse && !sameReviewCourse(plan.course, linkedCourse.title)) throw new Error("完整计划的课程与所选考试不一致。");
  const inScope = (task: TrainingTask) => task.examEventId === exam.id;
  const result = syncStages<TrainingTask>(workspace.tasks.filter(inScope), plan, uid, ids, {
    label: (task) => task.title, archived: (task) => Boolean(task.examArchived),
    describe: (task) => ({ title: task.title, note: task.requirements, steps: task.examSteps }),
    hasHistory: (task) => examStageHasHistory(task, workspace),
    archive: (task) => ({ ...task, examArchived: true }),
    update: (task, fields) => {
      const { examArchived: _archived, examSteps: _steps, ...rest } = task;
      return { ...rest, title: fields.title, requirements: fields.note, ...(fields.steps.length ? { examSteps: fields.steps } : {}) };
    },
    create: (id, fields) => ({
      id, title: fields.title, requirements: fields.note, source: exam.title, area: exam.area, mode: "single",
      done: false, today: false, elapsed: 0, examEventId: exam.id, showOnCalendar: false,
      ...(exam.linkedCourseId ? { courseId: exam.linkedCourseId } : {}),
      ...(fields.steps.length ? { examSteps: fields.steps } : {}),
    }),
  });
  const tasks = replaceScope(workspace.tasks, inScope, result.items);
  if (tasks.length > 10_000) throw new Error("任务已达到保存上限。");
  return { ...summarizeImport(result.rows, result.reordered), patch: { tasks } };
}

/** Export stable record identifiers so subsequent AI-generated plans can rename in place. */
export function exportPoolImportPlan(workspace: PoolImportWorkspace, target: PoolImportTarget): PoolImportPlan {
  const steps = (items: ReviewPoolStep[] = []) => items.filter((item) => !item.archived).map(({ id, title }) => ({ id, title }));
  if (target.kind === "learning") return {
    course: target.course,
    stages: (workspace.reviewPool?.items ?? []).filter((item) => !item.archived && sameReviewCourse(item.course, target.course))
      .map((item) => ({ id: item.id, title: item.chapter, note: item.note, steps: steps(item.steps) })),
  };
  return {
    exam: workspace.milestones.find((event) => event.id === target.eventId)?.title,
    stages: workspace.tasks.filter((task) => task.examEventId === target.eventId && !task.examArchived)
      .map((task) => ({ id: task.id, title: task.title, note: task.requirements ?? "", steps: steps(task.examSteps) })),
  };
}

export function preparePoolImport(workspace: PoolImportWorkspace, plan: PoolImportPlan, target: PoolImportTarget, uid: () => string, mode: PoolImportMode = "add") {
  if (mode === "sync") return preparePoolSync(workspace, plan, target, uid);
  if (mode === "add" && plan.stages.some((stage) => stage.id || stage.previousTitle || stage.steps?.some((step) => typeof step !== "string"))) {
    throw new Error("脚本包含编号或改名，请选择「更新已有阶段」或「同步完整计划」。");
  }
  const pool = workspace.reviewPool ?? { version: 1 as const, items: [] };
  const items = [...pool.items];
  const tasks = [...workspace.tasks];
  const rows: ImportRow[] = [];
  const importedIds = new Set<string>();
  if (target.kind === "learning") {
    const course = target.course.trim();
    if (!course) throw new Error("请选择或填写课程。");
    if (!reviewPoolCourseVisibility(workspace.courses)(course)) throw new Error("该课程已结课。");
    for (const stage of plan.stages) {
      const existing = findStage(items.filter((item) => sameReviewCourse(item.course, course)), (item) => item.chapter, stage, (item) => Boolean(item.archived));
      if (mode === "update" && existing && importedIds.has(existing.id)) throw new Error(`同一阶段「${existing.chapter}」在导入列表中重复。`);
      if (existing?.archived || existing?.done) {
        rows.push({ title: existing.chapter, status: existing.archived ? "历史记录（完整同步可重新加入）" : "已完成，保留", created: false, added: [] });
        continue;
      }
      const { title, note, steps, added, changes, archivedSteps } = stageImport(stage, existing && { title: existing.chapter, note: existing.note, steps: existing.steps }, mode, uid);
      if (!existing) {
        const item = createReviewPoolItem(items, { course, chapter: title, note: note ?? "" }, stage.id ?? uid());
        items.push({ ...item, ...(steps.length ? { steps } : {}) });
        importedIds.add(item.id);
      } else {
        importedIds.add(existing.id);
        if (added.length || changes.length) {
          const item = title === existing.chapter ? existing : editReviewPoolItem(items, existing.id, { course: existing.course, chapter: title });
          items[items.indexOf(existing)] = { ...item, note: note ?? "", ...(steps.length && { steps }) };
        }
      }
      rows.push({ title, status: existing ? changes.length ? "更新阶段" : "已有阶段" : "新建阶段", created: !existing, added, changes, archivedSteps });
    }
  } else {
    const exam = workspace.milestones.find((event) => event.id === target.eventId);
    if (!exam || exam.done || !isExamReviewEvent(exam)) throw new Error("请选择一个未结束的考试。");
    for (const stage of plan.stages) {
      const existing = findStage(tasks.filter((task) => task.examEventId === exam.id), (task) => task.title, stage, (task) => Boolean(task.examArchived));
      if (mode === "update" && existing && importedIds.has(existing.id)) throw new Error(`同一阶段「${existing.title}」在导入列表中重复。`);
      if (existing?.examArchived || existing?.done) {
        rows.push({ title: existing.title, status: existing.examArchived ? "历史记录（完整同步可重新加入）" : "已完成，保留", created: false, added: [] });
        continue;
      }
      const { title, note, steps, added, changes, archivedSteps } = stageImport(stage, existing && { title: existing.title, note: existing.requirements, steps: existing.examSteps }, mode, uid);
      if (!existing) {
        if (tasks.length >= 10_000) throw new Error("任务已达到保存上限。");
        const id = stage.id ?? uid();
        if (tasks.some((task) => task.id === id) || workspace.milestones.some((item) => item.id === id)) throw new Error("阶段编号冲突，请重试。");
        tasks.push({
          id, title, requirements: note, source: exam.title, area: exam.area, mode: "single",
          done: false, today: false, elapsed: 0, examEventId: exam.id, showOnCalendar: false,
          ...(exam.linkedCourseId ? { courseId: exam.linkedCourseId } : {}),
          ...(steps.length ? { examSteps: steps } : {}),
        });
        importedIds.add(id);
      } else {
        importedIds.add(existing.id);
        if (added.length || changes.length) tasks[tasks.indexOf(existing)] = { ...existing, title, requirements: note, ...(steps.length && { examSteps: steps }) };
      }
      rows.push({ title, status: existing ? changes.length ? "更新阶段" : "已有阶段" : "新建阶段", created: !existing, added, changes, archivedSteps });
    }
  }
  return { ...summarizeImport(rows), patch: target.kind === "learning" ? { reviewPool: { ...pool, items } } : { tasks } };
}
