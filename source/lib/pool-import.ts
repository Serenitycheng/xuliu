import { createReviewPoolItem, createReviewPoolStep, reviewPoolCourseVisibility, sameReviewCourse, type CourseReviewPool, type ReviewPoolStep } from "./course-review-pool.ts";
import { isExamReviewEvent, type ExamReviewEvent, type ExamReviewTask } from "./exam-review-pool.ts";
import type { PoolImportPlan } from "./pool-import-script.ts";
import { reviewChapterKey } from "./review-chapter.ts";

type TrainingTask = ExamReviewTask & { requirements?: string };
export type PoolImportWorkspace = {
  reviewPool?: CourseReviewPool;
  tasks: TrainingTask[];
  milestones: ExamReviewEvent[];
  courses: { id: string; title: string; ended?: boolean }[];
};
export type PoolImportTarget = { kind: "learning"; course: string } | { kind: "exam"; eventId: string };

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

function findStage<T>(items: T[], label: (item: T) => string, stage: PoolImportPlan["stages"][number]) {
  const key = reviewChapterKey(stage.title);
  const exact = items.filter((item) => reviewChapterKey(label(item)) === key);
  const matches = exact.length ? exact : items.filter((item) => matchesLegacyStage(label(item), stage));
  if (matches.length > 1) throw new Error(`「${stage.title}」匹配到多个阶段，请核对后再导入。`);
  return matches[0];
}

export function preparePoolImport(workspace: PoolImportWorkspace, plan: PoolImportPlan, target: PoolImportTarget, uid: () => string) {
  const pool = workspace.reviewPool ?? { version: 1 as const, items: [] };
  const items = [...pool.items];
  const tasks = [...workspace.tasks];
  const rows = [];
  if (target.kind === "learning") {
    const course = target.course.trim();
    if (!course) throw new Error("请选择或填写课程。");
    if (!reviewPoolCourseVisibility(workspace.courses)(course)) throw new Error("该课程已结课。");
    for (const stage of plan.stages) {
      const existing = findStage(items.filter((item) => sameReviewCourse(item.course, course)), (item) => item.chapter, stage);
      if (existing?.archived || existing?.done) {
        rows.push({ title: existing.chapter, status: existing.archived ? "已归档，保留" : "已完成，保留", created: false, added: [] });
        continue;
      }
      const { steps, added } = addSteps(existing?.steps ?? [], stage.steps, uid);
      if (!existing) {
        const item = createReviewPoolItem(items, { course, chapter: stage.title, note: stage.note }, uid());
        items.push({ ...item, ...(steps.length ? { steps } : {}) });
      } else if (added.length) items[items.indexOf(existing)] = { ...existing, steps };
      rows.push({ title: existing?.chapter ?? stage.title, status: existing ? "已有阶段" : "新建阶段", created: !existing, added });
    }
  } else {
    const exam = workspace.milestones.find((event) => event.id === target.eventId);
    if (!exam || exam.done || !isExamReviewEvent(exam)) throw new Error("请选择一个未结束的考试。");
    for (const stage of plan.stages) {
      const existing = findStage(tasks.filter((task) => task.examEventId === exam.id), (task) => task.title, stage);
      if (existing?.examArchived || existing?.done) {
        rows.push({ title: existing.title, status: existing.examArchived ? "已归档，保留" : "已完成，保留", created: false, added: [] });
        continue;
      }
      const { steps, added } = addSteps(existing?.examSteps ?? [], stage.steps, uid);
      if (!existing) {
        if (tasks.length >= 10_000) throw new Error("任务已达到保存上限。");
        const id = uid();
        if (tasks.some((task) => task.id === id) || workspace.milestones.some((item) => item.id === id)) throw new Error("阶段编号冲突，请重试。");
        tasks.push({
          id, title: stage.title, requirements: stage.note, source: exam.title, area: exam.area, mode: "single",
          done: false, today: false, elapsed: 0, examEventId: exam.id, showOnCalendar: false,
          ...(exam.linkedCourseId ? { courseId: exam.linkedCourseId } : {}),
          ...(steps.length ? { examSteps: steps } : {}),
        });
      } else if (added.length) tasks[tasks.indexOf(existing)] = { ...existing, examSteps: steps };
      rows.push({ title: existing?.title ?? stage.title, status: existing ? "已有阶段" : "新建阶段", created: !existing, added });
    }
  }
  const stages = rows.filter((row) => row.created).length;
  const steps = rows.reduce((count, row) => count + row.added.length, 0);
  return { rows, stages, steps, patch: target.kind === "learning" ? { reviewPool: { ...pool, items } } : { tasks } };
}
