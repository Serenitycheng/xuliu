import { deleteReviewPoolItems, groupsForTarget, reviewPoolCourseVisibility, sameReviewCourse, withPoolGroup, type PoolTarget } from "./course-review-pool.ts";
import { isExamReviewEvent } from "./exam-review-pool.ts";
import type { PoolImportWorkspace } from "./pool-import.ts";
import { reviewChapterKey } from "./review-chapter.ts";
import { deleteWorkTargets, type TimeEntry } from "./task-time.ts";

type PoolWorkspace = PoolImportWorkspace & { timeEntries: TimeEntry[] };
export type GroupRemoval = { id: string; deleteContents: boolean };

// A group confirmation covers all members, even old hidden ones. A partial or
// stale selection must never silently delete something the user didn't review.
export function deletePoolStages<S extends PoolWorkspace>(state: S, target: PoolTarget, selected: readonly string[], group?: GroupRemoval): S {
  const ids = new Set(selected);
  const pool = state.reviewPool;
  const groups = pool?.groups ?? [];
  if (group && !groupsForTarget(groups, target).some((entry) => entry.id === group.id)) return state;
  if (!group && !ids.size) return state;

  const stages = target.kind === "learning"
    ? pool?.items.filter((item) => sameReviewCourse(item.course, target.course)) ?? []
    : state.tasks.filter((task) => task.examEventId === target.eventId);
  if (target.kind === "learning") {
    if (!pool || !reviewPoolCourseVisibility(state.courses)(target.course)) return state;
  } else if (!state.milestones.some((event) => event.id === target.eventId && isExamReviewEvent(event))) return state;
  const members = stages.filter((stage) => ids.has(stage.id));
  if (members.length !== ids.size) return state;
  if (group) {
    if (stages.some((stage) => (stage.poolGroupId === group.id) !== ids.has(stage.id))) return state;
  } else if (members.some((stage) => "chapter" in stage ? stage.archived : stage.examArchived)) return state;

  const next = group && pool
    ? { ...state, reviewPool: { ...pool, groups: groups.filter((entry) => entry.id !== group.id) } }
    : state;
  if (!group || group.deleteContents) {
    return target.kind === "learning" ? deleteReviewPoolItems(next, ids) : deleteWorkTargets(next, "task", ids);
  }

  const title = (stage: typeof stages[number]) => reviewChapterKey("chapter" in stage ? stage.chapter : stage.title);
  const ungrouped = new Set(stages.filter((stage) => !stage.poolGroupId).map(title));
  if (members.some((stage) => ungrouped.has(title(stage)))) return state;
  const detach = <T extends { id: string; poolGroupId?: string }>(stage: T) => ids.has(stage.id) ? withPoolGroup(stage) : stage;
  return target.kind === "learning" && next.reviewPool
    ? { ...next, reviewPool: { ...next.reviewPool, items: next.reviewPool.items.map(detach) } }
    : { ...next, tasks: next.tasks.map(detach) };
}
