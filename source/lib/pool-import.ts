import { createReviewPoolItem, createReviewPoolStep, editReviewPoolItem, reviewPoolCourseVisibility, sameReviewCourse, type CourseReviewPool, type ReviewPoolStep } from "./course-review-pool.ts";
import { isExamReviewEvent, type ExamReviewEvent, type ExamReviewTask } from "./exam-review-pool.ts";
import type { PoolImportPlan, PoolImportStep } from "./pool-import-script.ts";
import { reviewChapterKey } from "./review-chapter.ts";

type TrainingTask = ExamReviewTask & { requirements?: string };
export type PoolImportWorkspace = {
  reviewPool?: CourseReviewPool;
  tasks: TrainingTask[];
  milestones: ExamReviewEvent[];
  courses: { id: string; title: string; ended?: boolean }[];
};
export type PoolImportTarget = { kind: "learning"; course: string } | { kind: "exam"; eventId: string };
export type PoolImportMode = "add" | "update";

type ImportStage = PoolImportPlan["stages"][number];
type ImportRow = { title: string; status: string; created: boolean; added: string[]; changes?: string[] };

function addSteps(existing: ReviewPoolStep[], titles: string[], uid: () => string) {
  const steps = [...existing];
  const added: string[] = [];
  for (const title of titles) {
    if (steps.some((step) => reviewChapterKey(step.title) === reviewChapterKey(title))) continue;
    steps.push(createReviewPoolStep(steps, title, uid()));
    added.push(title);
  }
  return { steps, added };
}

function matchesLegacyStage(current: string, stage: PoolImportPlan["stages"][number]) {
  const key = reviewChapterKey(current);
  if (stage.legacyTitle !== undefined && key === reviewChapterKey(stage.legacyTitle)) return true;
  if (stage.legacyCode !== undefined && /^\d+(?:\.\d+)+/.exec(key)?.[0] === stage.legacyCode) return true;
  if (stage.legacyNumber === undefined) return false;
  const number = /^(?:第(\d+)[章讲节]|(?:lecture|lec|l)0?(\d+)(?![\da-z]))/.exec(key);
  return Number(number?.[1] ?? number?.[2]) === stage.legacyNumber;
}

function findByTitle<T>(items: T[], label: (item: T) => string, { title, previousTitle }: { title: string; previousTitle?: string }) {
  const key = reviewChapterKey(title);
  const previousKey = previousTitle && reviewChapterKey(previousTitle);
  const matches = items.filter((item) => {
    const current = reviewChapterKey(label(item));
    return current === key || current === previousKey;
  });
  if (matches.length > 1) throw new Error(`「${title}」匹配到多条记录，请核对标题后再导入。`);
  if (!matches.length && previousTitle) throw new Error(`没有找到要改名的「${previousTitle}」。`);
  return matches[0];
}

function findStage<T>(items: T[], label: (item: T) => string, stage: ImportStage) {
  const exact = findByTitle(items, label, stage);
  if (exact) return exact;
  const matches = items.filter((item) => matchesLegacyStage(label(item), stage));
  if (matches.length > 1) throw new Error(`「${stage.title}」匹配到多个阶段，请核对后再导入。`);
  return matches[0];
}

function updateSteps(existing: ReviewPoolStep[], drafts: PoolImportStep[], uid: () => string) {
  const active: ReviewPoolStep[] = [];
  const created: ReviewPoolStep[] = [];
  const changes: string[] = [];
  const used = new Set<string>();
  const titles = new Set<string>();
  for (const draft of drafts) {
    const entry = typeof draft === "string" ? { title: draft } : draft;
    const key = reviewChapterKey(entry.title);
    const old = findByTitle(existing, (step) => step.title, entry);
    if (titles.has(key) || old && used.has(old.id)) throw new Error(`小任务「${entry.title}」在导入列表中重复。`);
    titles.add(key);
    if (!old) {
      const step = createReviewPoolStep([...existing, ...created], entry.title, uid());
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
  const archived = existing.filter((step) => !used.has(step.id)).map((step) => {
    if (step.archived) return step;
    changes.push(`归档「${step.title}」`);
    return { ...step, archived: true as const };
  });
  return { steps: [...active, ...archived], added: created.map((step) => step.title), changes };
}

function stageImport(stage: ImportStage, existing: { title: string; note?: string; steps?: ReviewPoolStep[] } | undefined, mode: PoolImportMode, uid: () => string) {
  const shouldUpdate = mode === "update" && existing !== undefined;
  const current = existing?.steps ?? [];
  const drafts = stage.steps ?? [];
  const { steps, added, changes = [] } = mode === "update" && stage.steps !== undefined
    ? updateSteps(current, drafts, uid)
    : addSteps(current, drafts.map((step) => typeof step === "string" ? step : step.title), uid);
  const title = shouldUpdate && stage.previousTitle ? stage.title : existing?.title ?? stage.title;
  const note = shouldUpdate && stage.note !== undefined ? stage.note : existing ? existing.note : stage.note ?? "";
  if (existing && title !== existing.title) changes.unshift(`阶段改名「${existing.title}」→「${title}」`);
  if (existing && (note ?? "") !== (existing.note ?? "")) changes.push(note ? "更新阶段备注" : "清空阶段备注");
  return { title, note, steps, added, changes };
}

export function preparePoolImport(workspace: PoolImportWorkspace, plan: PoolImportPlan, target: PoolImportTarget, uid: () => string, mode: PoolImportMode = "add") {
  if (mode === "add" && plan.stages.some((stage) => stage.previousTitle || stage.steps?.some((step) => typeof step !== "string"))) {
    throw new Error("脚本包含改名，请选择「更新已有阶段」。");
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
      const existing = findStage(items.filter((item) => sameReviewCourse(item.course, course)), (item) => item.chapter, stage);
      if (mode === "update" && existing && importedIds.has(existing.id)) throw new Error(`同一阶段「${existing.chapter}」在导入列表中重复。`);
      if (existing?.archived || existing?.done) {
        rows.push({ title: existing.chapter, status: existing.archived ? "已归档，保留" : "已完成，保留", created: false, added: [] });
        continue;
      }
      const { title, note, steps, added, changes } = stageImport(stage, existing && { title: existing.chapter, note: existing.note, steps: existing.steps }, mode, uid);
      if (!existing) {
        const item = createReviewPoolItem(items, { course, chapter: title, note: note ?? "" }, uid());
        items.push({ ...item, ...(steps.length ? { steps } : {}) });
        importedIds.add(item.id);
      } else {
        importedIds.add(existing.id);
        if (added.length || changes.length) {
          const item = title === existing.chapter ? existing : editReviewPoolItem(items, existing.id, { course: existing.course, chapter: title });
          items[items.indexOf(existing)] = { ...item, note: note ?? "", ...(steps.length && { steps }) };
        }
      }
      rows.push({ title, status: existing ? changes.length ? "更新阶段" : "已有阶段" : "新建阶段", created: !existing, added, changes });
    }
  } else {
    const exam = workspace.milestones.find((event) => event.id === target.eventId);
    if (!exam || exam.done || !isExamReviewEvent(exam)) throw new Error("请选择一个未结束的考试。");
    for (const stage of plan.stages) {
      const existing = findStage(tasks.filter((task) => task.examEventId === exam.id), (task) => task.title, stage);
      if (mode === "update" && existing && importedIds.has(existing.id)) throw new Error(`同一阶段「${existing.title}」在导入列表中重复。`);
      if (existing?.examArchived || existing?.done) {
        rows.push({ title: existing.title, status: existing.examArchived ? "已归档，保留" : "已完成，保留", created: false, added: [] });
        continue;
      }
      const { title, note, steps, added, changes } = stageImport(stage, existing && { title: existing.title, note: existing.requirements, steps: existing.examSteps }, mode, uid);
      if (!existing) {
        if (tasks.length >= 10_000) throw new Error("任务已达到保存上限。");
        const id = uid();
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
      rows.push({ title, status: existing ? changes.length ? "更新阶段" : "已有阶段" : "新建阶段", created: !existing, added, changes });
    }
  }
  const stages = rows.filter((row) => row.created).length;
  const steps = rows.reduce((count, row) => count + row.added.length, 0);
  const updated = rows.filter((row) => row.changes?.length).length;
  return { rows, stages, steps, updated, patch: target.kind === "learning" ? { reviewPool: { ...pool, items } } : { tasks } };
}
