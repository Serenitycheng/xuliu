import { reviewPoolCourseVisibility, sameReviewCourse, type PoolTarget, type ReviewPoolItem, type ReviewPoolStep } from "./course-review-pool.ts";
import { isExamReviewEvent, type ExamReviewTask } from "./exam-review-pool.ts";
import { isValidLocalDate } from "./finance.ts";
import type { PoolImportWorkspace } from "./pool-import.ts";
import { taskStatusOf } from "./task-progress.ts";

export type PoolStage = ReviewPoolItem | Pick<ExamReviewTask, "id" | "done" | "examSelectedDate" | "examSteps">;
type Entry = { done: boolean; selectedDate?: string };

// Use exactly one level of the hierarchy for today's workload.
export function stageTodayStatus(stage: PoolStage, date: string) {
  const learning = "chapter" in stage;
  const steps = (learning ? stage.steps : stage.examSteps)?.filter((step) => !step.archived) ?? [];
  const selected = (learning ? stage.selectedDate : stage.examSelectedDate) === date;
  const done = learning ? stage.done : taskStatusOf(stage) === "已完成";
  return {
    hasSteps: steps.length > 0,
    canPlan: !done && (steps.length ? steps.some((step) => !step.done && step.selectedDate !== date) : !selected),
    hasToday: selected || steps.some((step) => step.selectedDate === date && (!step.done || step.completedDate === date)),
  };
}

function planEntry<T extends Entry>(entry: T, date: string, include: boolean): T {
  if (include) return entry.done || entry.selectedDate === date ? entry : { ...entry, selectedDate: date };
  if (entry.selectedDate !== date) return entry;
  const { selectedDate: _date, ...rest } = entry;
  return rest as T;
}

function planSteps(steps: ReviewPoolStep[], date: string, include: boolean) {
  return steps.map((step) => step.archived ? step : planEntry(step, date, include));
}

export function planPoolStages<S extends PoolImportWorkspace>(
  state: S, target: PoolTarget, stageIds: string[], date: string, include: boolean,
): S {
  if (!stageIds.length || !isValidLocalDate(date)) return state;
  const ids = new Set(stageIds);
  if (target.kind === "learning") {
    const pool = state.reviewPool;
    if (!pool || !reviewPoolCourseVisibility(state.courses)(target.course)) return state;
    const items = pool.items.map((item) => {
      if (!ids.has(item.id) || item.archived || !sameReviewCourse(item.course, target.course) || (include && item.done)) return item;
      if (!item.steps?.some((step) => !step.archived)) return planEntry(item, date, include);
      return { ...planEntry(item, date, false), steps: planSteps(item.steps, date, include) };
    });
    return { ...state, reviewPool: { ...pool, items } };
  }
  if (!state.milestones.some((event) => event.id === target.eventId && !event.done && isExamReviewEvent(event))) return state;
  const tasks = state.tasks.map((task) => {
    if (!ids.has(task.id) || task.examArchived || task.examEventId !== target.eventId || (include && taskStatusOf(task) === "已完成")) return task;
    const withSteps = task.examSteps?.some((step) => !step.archived);
    if (!withSteps && include) return { ...task, examSelectedDate: date };
    const next = { ...task };
    if (task.examSelectedDate === date) delete next.examSelectedDate;
    if (withSteps && task.examSteps) next.examSteps = planSteps(task.examSteps, date, include);
    return next;
  });
  return { ...state, tasks };
}
