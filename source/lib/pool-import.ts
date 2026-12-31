import { groupsForTarget, withPoolGroup, type PoolGroup, type PoolTarget, createReviewPoolItem, createReviewPoolStep, editReviewPoolItem, applyReviewPoolProgress, reviewPoolCourseVisibility, sameReviewCourse, type CourseReviewPool, type ReviewPoolItem, type ReviewPoolStep } from "./course-review-pool.ts";
import { localDateKey } from "./finance.ts";
import { isExamReviewEvent, updateExamStageSteps, type ExamReviewEvent, type ExamReviewTask } from "./exam-review-pool.ts";
import type { PoolImportPlan, PoolImportStep } from "./pool-import-script.ts";
import { matchPoolImport, type PoolMatchChoices } from "./pool-matching.ts";
import { reviewChapterKey } from "./review-chapter.ts";

type TrainingTask = ExamReviewTask & { requirements?: string; parentId?: string; parentMilestoneId?: string };
export type PoolImportWorkspace = {
  reviewPool?: CourseReviewPool;
  tasks: TrainingTask[];
  milestones: ExamReviewEvent[];
  courses: { id: string; title: string; ended?: boolean }[];
  timeEntries?: { taskId: string; targetKind?: "task" | "milestone" }[];
};
export type PoolImportTarget = PoolTarget;
export type PoolImportMode = "add" | "merge" | "update" | "sync";

type ImportStage = PoolImportPlan["stages"][number] & { groupId?: string | null; createUngrouped?: boolean };
type FlatPlan = Omit<PoolImportPlan, "stages"> & { stages: ImportStage[] };
type ImportRow = { groupId?: string; title: string; status: string; created: boolean; added: string[]; changes?: string[]; archivedSteps?: number; deletedSteps?: number };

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

function findStage<T extends { id: string; poolGroupId?: string }>(items: T[], label: (item: T) => string, stage: ImportStage, isHidden: (item: T) => boolean) {
  if (stage.id && stage.groupId === undefined) {
    const owner = items.find((item) => item.id === stage.id);
    if (owner) items = items.filter((item) => item.poolGroupId === owner.poolGroupId);
  }
  if (stage.groupId !== undefined) {
    // IDs can move across groups. Names only identify siblings.
    const byId = stage.id && items.find((item) => item.id === stage.id);
    items = items.filter((item) => item === byId || item.poolGroupId === (stage.groupId ?? undefined));
  }
  if (stage.createUngrouped) {
    const name = reviewChapterKey(stage.title);
    if (items.some((item) => reviewChapterKey(label(item)) === name)) {
      throw new Error(`未分组中已有「${stage.title}」，请选择原阶段或换一个名称。`);
    }
    return undefined;
  }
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

// Replace only the positions occupied by the imported siblings. Unmentioned
// entries, other courses and ordinary tasks stay in their existing slots.
function orderImported<T extends { id: string }>(items: T[], ordered: T[]) {
  const ids = new Set(ordered.map((item) => item.id));
  let i = 0;
  return items.map((item) => ids.has(item.id) ? ordered[i++] : item);
}

function orderImportedStages<T extends { id: string; poolGroupId?: string }>(items: T[], ids: Set<string>) {
  if (ids.size < 2) return { ordered: items, reordered: false };
  const records = new Map(items.map((item) => [item.id, item]));
  const siblings = new Map<string | undefined, T[]>();
  for (const id of ids) {
    const item = records.get(id)!;
    const entries = siblings.get(item.poolGroupId) ?? [];
    entries.push(item);
    siblings.set(item.poolGroupId, entries);
  }
  const positions = new Map<string | undefined, number>();
  let reordered = false;
  const ordered = items.map((item) => {
    if (!ids.has(item.id)) return item;
    const index = positions.get(item.poolGroupId) ?? 0;
    positions.set(item.poolGroupId, index + 1);
    const next = siblings.get(item.poolGroupId)![index];
    if (item.id !== next.id) reordered = true;
    return next;
  });
  return { ordered, reordered };
}

function updateSteps(existing: ReviewPoolStep[], drafts: PoolImportStep[], uid: () => string, mode: PoolImportMode) {
  const prune = mode === "sync";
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
  if (mode === "merge") {
    return { steps: orderImported([...existing, ...created], active), added: created.map((step) => step.title), changes, archivedSteps, deletedSteps };
  }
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
    ? updateSteps(current, drafts, uid, mode)
    : addSteps(current, drafts.map((step) => typeof step === "string" ? step : step.title), uid);
  const title = shouldUpdate && (stage.previousTitle || stage.id || mode === "sync") ? stage.title : existing?.title ?? stage.title;
  const preserveNote = mode === "merge" && existing?.note?.trim();
  const note = shouldUpdate && !preserveNote && stage.note !== undefined ? stage.note : existing ? existing.note : stage.note ?? "";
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
    id: task.id, poolGroupId: task.poolGroupId, title: task.title, area: task.area, source: task.source, examEventId: task.examEventId,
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

function syncStages<T extends { id: string; done: boolean; poolGroupId?: string }>(existing: T[], plan: FlatPlan, uid: () => string, ids: Set<string>, adapter: SyncAdapter<T>) {
  const active: T[] = [];
  const history: T[] = [];
  const used = new Set<string>();
  const titles = new Set<string>();
  const rows: ImportRow[] = [];
  for (const stage of plan.stages) {
    const old = findStage(existing, adapter.label, stage, adapter.archived);
    const key = JSON.stringify([stage.groupId === undefined ? old?.poolGroupId : stage.groupId, reviewChapterKey(stage.title)]);
    if (titles.has(key) || old && used.has(old.id)) throw new Error(`阶段「${stage.title}」在导入列表中重复。`);
    titles.add(key);
    const fields = stageImport(stage, old && adapter.describe(old), "sync", uid);
    if (old) {
      used.add(old.id);
      if (adapter.archived(old)) fields.changes.unshift("重新加入计划，保留原记录");
      if (old.done && (fields.added.length || fields.changes.length)) fields.changes.push("保留阶段原完成记录");
      const groupId = stage.groupId === undefined ? old.poolGroupId : stage.groupId ?? undefined;
      if (old.poolGroupId !== groupId) fields.changes.push("调整所属大阶段");
      active.push(withPoolGroup(adapter.update(old, fields), groupId));
    } else {
      const id = stage.id ?? uid();
      if (ids.has(id)) throw new Error(`阶段「${stage.title}」编号已被其他记录使用。`);
      ids.add(id);
      active.push(withPoolGroup(adapter.create(id, fields), stage.groupId ?? undefined));
    }
    rows.push({
      groupId: active.at(-1)?.poolGroupId, title: fields.title, status: old ? fields.changes.length || fields.added.length ? "更新阶段" : "已有阶段" : "新建阶段",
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
      groupId: item.poolGroupId, title: adapter.label(item), status: retained ? "移出计划" : "删除阶段", created: false, added: [],
      changes: [retained ? "保留完成记录、进度或个人资料" : "未完成且没有个人记录",
        ...(subtaskCount ? [retained ? `随阶段保留 ${subtaskCount} 个小任务` : `随阶段删除 ${subtaskCount} 个小任务`] : [])],
      deletedSteps: retained ? 0 : subtaskCount,
    });
  }
  // Only sibling order is visible. Exporting interleaved records groups them by parent.
  const positions = new Map(existing.map((item, index) => [item.id, { index, item }]));
  const last = new Map<string | undefined, number>();
  const reordered = active.some((item) => {
    const previous = positions.get(item.id);
    if (!previous || adapter.archived(previous.item) || previous.item.poolGroupId !== item.poolGroupId) return false;
    const prior = last.get(item.poolGroupId) ?? -1;
    last.set(item.poolGroupId, previous.index);
    return previous.index < prior;
  });
  return { items: [...active, ...history], rows, reordered };
}

function summarizeImport(rows: ImportRow[], reordered = false) {
  const stages = rows.filter((row) => row.created).length;
  const steps = rows.reduce((count, row) => count + row.added.length, 0);
  const archivedStages = rows.filter((row) => row.status === "移出计划").length;
  const deletedStages = rows.filter((row) => row.status === "删除阶段").length;
  const updated = rows.filter((row) => !row.created && row.status !== "移出计划" && row.status !== "删除阶段" && (row.changes?.length || row.added.length)).length;
  const archivedSteps = rows.reduce((count, row) => count + (row.archivedSteps ?? 0), 0);
  const deletedSteps = rows.reduce((count, row) => count + (row.deletedSteps ?? 0), 0);
  return { rows, stages, steps, updated, archivedStages, deletedStages, archivedSteps, deletedSteps, reordered,
    hasChanges: Boolean(stages || steps || updated || archivedStages || deletedStages || reordered) };
}

function preparePoolSync(workspace: PoolImportWorkspace, plan: FlatPlan, target: PoolImportTarget, uid: () => string) {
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
  const groups = groupsForTarget(workspace.reviewPool?.groups, target);
  function partition(rows: { groupId?: string; stage: ImportStage }[]) {
    const stages = rows.filter((row) => !row.groupId).map((row) => row.stage);
    if (!groups.length) return { stages };
    return { stages, groups: groups.map(({ id, title }) => ({
      id, title, stages: rows.filter((row) => row.groupId === id).map((row) => row.stage),
    })) };
  }
  if (target.kind === "learning") return {
    course: target.course,
    ...partition((workspace.reviewPool?.items ?? []).filter((item) => !item.archived && sameReviewCourse(item.course, target.course))
      .map((item) => ({ groupId: item.poolGroupId, stage: { id: item.id, title: item.chapter, note: item.note, steps: steps(item.steps) } }))),
  };
  return {
    exam: workspace.milestones.find((event) => event.id === target.eventId)?.title,
    ...partition(workspace.tasks.filter((task) => task.examEventId === target.eventId && !task.examArchived)
      .map((task) => ({ groupId: task.poolGroupId, stage: { id: task.id, title: task.title, note: task.requirements ?? "", steps: steps(task.examSteps) } }))),
  };
}

function prepareStages(workspace: PoolImportWorkspace, plan: FlatPlan, target: PoolImportTarget, uid: () => string, mode: PoolImportMode = "add") {
  if (mode === "sync") return preparePoolSync(workspace, plan, target, uid);
  if (mode === "add" && plan.stages.some((stage) => stage.id || stage.previousTitle || stage.steps?.some((step) => typeof step !== "string"))) {
    throw new Error("脚本包含编号或改名，请选择「增量更新」或「同步完整计划」。");
  }
  const pool = workspace.reviewPool ?? { version: 1 as const, items: [] };
  const items = [...pool.items];
  const tasks = [...workspace.tasks];
  const rows: ImportRow[] = [];
  const importedIds = new Set<string>();
  const today = localDateKey();
  if (target.kind === "learning") {
    const course = target.course.trim();
    if (!course) throw new Error("请选择或填写课程。");
    if (!reviewPoolCourseVisibility(workspace.courses)(course)) throw new Error("该课程已结课。");
    for (const stage of plan.stages) {
      const existing = findStage(items.filter((item) => sameReviewCourse(item.course, course)), (item) => item.chapter, stage, (item) => Boolean(item.archived));
      if (mode !== "add" && existing && importedIds.has(existing.id)) throw new Error(`同一阶段「${existing.chapter}」在导入列表中重复。`);
      if (existing?.archived || existing?.done && mode === "add") {
        rows.push({ groupId: existing.poolGroupId, title: existing.chapter, status: existing.archived ? "历史记录（完整同步可重新加入）" : "已完成，保留", created: false, added: [] });
        continue;
      }
      const { title, note, steps, added, changes, archivedSteps } = stageImport(stage, existing && { title: existing.chapter, note: existing.note, steps: existing.steps }, mode, uid);
      const groupId = stage.groupId === undefined ? existing?.poolGroupId : stage.groupId ?? undefined;
      if (existing && existing.poolGroupId !== groupId) changes.push("调整所属大阶段");
      if (!existing) {
        const item = createReviewPoolItem(items, { course, chapter: title, note: note ?? "", poolGroupId: groupId }, stage.id ?? uid());
        items.push({ ...item, ...(steps.length ? { steps } : {}) });
        importedIds.add(item.id);
      } else {
        importedIds.add(existing.id);
        if (added.length || changes.length) {
          const moved = withPoolGroup(existing, groupId);
          const item = title === existing.chapter ? moved : editReviewPoolItem(items.map((entry) => entry === existing ? moved : entry), existing.id, { course: existing.course, chapter: title });
          const next = { ...item, note: note ?? "" };
          if (steps.length && stage.steps !== undefined) {
            const updated = applyReviewPoolProgress(next, { steps }, today);
            if (updated.done !== item.done) changes.push(updated.done ? "阶段全部完成" : "新增未完成内容，重新打开阶段");
            if (item.selectedDate && !updated.selectedDate) changes.push("将阶段安排转入小任务");
            items[items.indexOf(existing)] = updated;
          } else items[items.indexOf(existing)] = next;
        }
      }
      rows.push({ groupId, title, status: existing ? changes.length || added.length ? "更新阶段" : "已有阶段" : "新建阶段", created: !existing, added, changes, archivedSteps });
    }
  } else {
    const exam = workspace.milestones.find((event) => event.id === target.eventId);
    if (!exam || exam.done || !isExamReviewEvent(exam)) throw new Error("请选择一个未结束的考试。");
    for (const stage of plan.stages) {
      const existing = findStage(tasks.filter((task) => task.examEventId === exam.id), (task) => task.title, stage, (task) => Boolean(task.examArchived));
      if (mode !== "add" && existing && importedIds.has(existing.id)) throw new Error(`同一阶段「${existing.title}」在导入列表中重复。`);
      if (existing?.examArchived || existing?.done && mode === "add") {
        rows.push({ groupId: existing.poolGroupId, title: existing.title, status: existing.examArchived ? "历史记录（完整同步可重新加入）" : "已完成，保留", created: false, added: [] });
        continue;
      }
      const { title, note, steps, added, changes, archivedSteps } = stageImport(stage, existing && { title: existing.title, note: existing.requirements, steps: existing.examSteps }, mode, uid);
      const groupId = stage.groupId === undefined ? existing?.poolGroupId : stage.groupId ?? undefined;
      if (existing && existing.poolGroupId !== groupId) changes.push("调整所属大阶段");
      if (!existing) {
        if (tasks.length >= 10_000) throw new Error("任务已达到保存上限。");
        const id = stage.id ?? uid();
        if (tasks.some((task) => task.id === id) || workspace.milestones.some((item) => item.id === id)) throw new Error("阶段编号冲突，请重试。");
        tasks.push({
          id, title, ...(groupId && { poolGroupId: groupId }), requirements: note, source: exam.title, area: exam.area, mode: "single",
          done: false, today: false, elapsed: 0, examEventId: exam.id, showOnCalendar: false,
          ...(exam.linkedCourseId ? { courseId: exam.linkedCourseId } : {}),
          ...(steps.length ? { examSteps: steps } : {}),
        });
        importedIds.add(id);
      } else {
        importedIds.add(existing.id);
        if (added.length || changes.length) {
          const next = { ...withPoolGroup(existing, groupId), title, requirements: note };
          if (steps.length && stage.steps !== undefined) {
            const updated = updateExamStageSteps(next, steps, today, uid);
            if (updated.done !== existing.done) changes.push(updated.done ? "阶段全部完成" : "新增未完成内容，重新打开阶段");
            if (existing.examSelectedDate && !updated.examSelectedDate) changes.push("将阶段安排转入小任务");
            tasks[tasks.indexOf(existing)] = updated;
          } else tasks[tasks.indexOf(existing)] = next;
        }
      }
      rows.push({ groupId, title, status: existing ? changes.length || added.length ? "更新阶段" : "已有阶段" : "新建阶段", created: !existing, added, changes, archivedSteps });
    }
  }
  if (target.kind === "learning") {
    const { ordered, reordered } = orderImportedStages(items, mode === "add" ? new Set() : importedIds);
    return { ...summarizeImport(rows, reordered), patch: { reviewPool: { ...pool, items: ordered } } };
  }
  const { ordered, reordered } = orderImportedStages(tasks, mode === "add" ? new Set() : importedIds);
  return { ...summarizeImport(rows, reordered), patch: { tasks: ordered } };
}

/** Resolve parents before touching stages. A legacy flat plan leaves membership intact. */
export function preparePoolImport(workspace: PoolImportWorkspace, input: PoolImportPlan, target: PoolImportTarget, uid: () => string,
  mode: PoolImportMode = "add", choices: PoolMatchChoices = {}) {
  const matching = mode === "merge" || mode === "update"
    ? matchPoolImport(exportPoolImportPlan(workspace, target), input, choices) : undefined;
  if (matching?.unresolved) throw new Error("同名阶段归属不明确，请指定原阶段或选择新建。");
  const plan = matching?.plan ?? input;
  const pool = workspace.reviewPool ?? { version: 1 as const, items: [] };
  const current = groupsForTarget(pool.groups, target);
  const next = mode === "sync" && plan.groups ? [] : [...current];
  const groupChanges: string[] = [];
  const stages: ImportStage[] = [];
  const scoped = mode !== "sync" ? [] : target.kind === "learning"
    ? pool.items.filter((item) => sameReviewCourse(item.course, target.course)).map((item) => ({ id: item.id, title: item.chapter, poolGroupId: item.poolGroupId, hidden: item.archived }))
    : workspace.tasks.filter((task) => task.examEventId === target.eventId).map((task) => ({ id: task.id, title: task.title, poolGroupId: task.poolGroupId, hidden: task.examArchived }));
  const used = new Set<string>();
  const names = new Set<string>();
  const allIds = new Set(pool.groups?.map((group) => group.id));
  for (const draft of plan.groups ?? []) {
    if (mode === "add" && (draft.id || draft.previousTitle)) throw new Error("大阶段包含编号或改名，请选择更新或完整同步。");
    const old = findByTitle(current, (group) => group.title, draft);
    const id = old?.id ?? draft.id ?? uid();
    const title = mode === "add" && old ? old.title : draft.title;
    const key = reviewChapterKey(title);
    if (used.has(id) || names.has(key)) throw new Error(`大阶段「${title}」重复。`);
    if (!old && allIds.has(id)) throw new Error("大阶段编号已被其他课程或考试使用。");
    used.add(id);
    names.add(key);
    const group: PoolGroup = old ? { ...old, title } : target.kind === "learning"
      ? { id, title, course: target.course.trim() } : { id, title, eventId: target.eventId };
    if (!old) groupChanges.push(`新增大阶段「${title}」`);
    else if (old.title !== title) groupChanges.push(`大阶段改名「${old.title}」→「${title}」`);
    if (old && mode !== "sync") next[next.indexOf(old)] = group;
    else next.push(group);
    stages.push(...draft.stages.map((stage) => ({ ...stage, groupId: id })));
  }
  if (plan.groups && matching) {
    const byId = new Map(next.map((group) => [group.id, group]));
    const ordered = orderImported(next, [...used].map((id) => byId.get(id)!));
    if (ordered.some((entry, i) => entry.id !== next[i].id)) {
      groupChanges.push("调整大阶段顺序");
      next.splice(0, next.length, ...ordered);
    }
  }
  if (plan.groups && mode === "sync") {
    for (const group of current) if (!used.has(group.id)) groupChanges.push(`移除大阶段「${group.title}」`);
    const before = current.filter((group) => used.has(group.id));
    if (next.filter((group) => allIds.has(group.id)).some((group, i) => before[i]?.id !== group.id)) groupChanges.push("调整大阶段顺序");
  }
  // A flat list normally searches every group and keeps the matched parent.
  // Explicit creation must bypass that search, even with several namesakes.
  plan.stages.forEach((stage, index) => {
    const createUngrouped = !!matching && !plan.groups && !stage.id && !stage.previousTitle && choices["stage-" + index] === "";
    stages.push(plan.groups || createUngrouped ? { ...stage, groupId: null, createUngrouped } : stage);
  });
  if (!stages.length && mode === "sync" && scoped.some((item) => !item.hidden)) throw new Error("完整同步至少需要一个阶段，避免清空已有计划。");
  if (plan.groups && mode === "sync") {
    // Reserve explicit IDs and same-parent matches first. Only an unambiguous
    // remaining title may move a record, never its position in the plan.
    const reserved = new Set(stages.map((stage) => stage.id).filter(Boolean));
    const byTitle = new Map<string, ImportStage[]>();
    for (const stage of stages) {
      if (stage.id) continue;
      const key = reviewChapterKey(stage.previousTitle ?? stage.title);
      const entries = byTitle.get(key) ?? [];
      entries.push(stage);
      byTitle.set(key, entries);
    }
    const candidates = new Map<string, typeof scoped>();
    for (const item of scoped) {
      if (item.hidden || reserved.has(item.id)) continue;
      const key = reviewChapterKey(item.title);
      if (!byTitle.has(key)) continue;
      const entries = candidates.get(key) ?? [];
      entries.push(item);
      candidates.set(key, entries);
    }
    for (const [key, matches] of candidates) {
      const drafts = byTitle.get(key)!;
      const remaining = matches.filter((item) => !drafts.some((stage) => (stage.groupId ?? undefined) === item.poolGroupId));
      const destinations = drafts.filter((stage) => !matches.some((item) => item.poolGroupId === (stage.groupId ?? undefined)));
      if (!remaining.length || !destinations.length) continue;
      if (remaining.length !== 1 || destinations.length !== 1) throw new Error("同名阶段归属不明确，请使用导出的阶段 id。");
      destinations[0].id = remaining[0].id;
    }
  }
  const result = prepareStages(workspace, { ...plan, stages }, target, uid, mode);
  const labels = new Map([...current, ...next].map((group) => [group.id, group.title]));
  const rows = result.rows.map((row) => {
    const groupId = row.groupId;
    return { ...row, group: groupId ? labels.get(groupId) : plan.groups ? "未分组" : undefined };
  });
  const summary = { ...result, rows, groupChanges, matches: matching?.matches ?? [], hasChanges: result.hasChanges || groupChanges.length > 0 };
  if (!groupChanges.length) return summary;
  const groups = replaceScope(pool.groups ?? [], (group) => current.includes(group), next);
  if (groups.length > 2000 || next.length > 500) throw new Error("大阶段数量超出上限。");
  const removed = new Set(current.filter((group) => !used.has(group.id) && mode === "sync").map((group) => group.id));
  function detach<T extends { poolGroupId?: string }>(item: T) {
    return item.poolGroupId && removed.has(item.poolGroupId) ? withPoolGroup(item) : item;
  }
  const reviewPool = result.patch.reviewPool ?? pool;
  return { ...summary, patch: {
    reviewPool: { ...reviewPool, groups, items: reviewPool.items.map(detach) },
    ...(result.patch.tasks && { tasks: result.patch.tasks.map(detach) }),
  } };
}
