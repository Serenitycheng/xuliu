import { sameReviewCourse, type ReviewPoolItem } from "./course-review-pool.ts";
import type { CourseEventFields } from "./course-events.ts";

type Work = { title: string; courseId?: string; done: boolean };
type CourseData = {
  tasks: (Work & { due?: string; dueTime?: string; examArchived?: boolean })[];
  milestones: (Work & CourseEventFields & { date: string; time: string; automationKey?: string })[];
  reviewPool?: { items: Pick<ReviewPoolItem, "course" | "done" | "archived">[] };
};

// Course colours are decorative, shared by the timetable and the course index.
const pigments = ["#649dba", "#80ac95", "#ba9076", "#948bc1", "#b98195", "#b59e60"];

export function coursePigment(id: string) {
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return pigments[hash % pigments.length];
}

export function courseOverview(course: { id: string; title: string }, data: CourseData) {
  const stages = data.reviewPool?.items.filter(item => !item.archived && sameReviewCourse(item.course, course.title)) ?? [];
  // Only deadlines and dated course work belong here. A planned study date
  // isn't a deadline, and the daily automatic plan already appears on Today.
  const tasks = data.tasks.filter(item => item.courseId === course.id && !item.done && !item.examArchived);
  const nodes = data.milestones.filter(item => !item.done && !item.automationKey && (
    item.courseId === course.id || (item.linkedCourseId === course.id && item.alsoTask)
  ));
  const next = [
    ...tasks.map(task => ({ title: task.title, date: task.due, time: task.dueTime, deadline: true })),
    ...nodes.map(node => ({ title: node.title, date: node.date, time: node.time, deadline: node.eventDateKind === "deadline" })),
  ].sort((a, b) => (a.date || "z").localeCompare(b.date || "z") || (a.time || "24:00").localeCompare(b.time || "24:00"))[0];
  return { next, stages: stages.length, completed: stages.filter(item => item.done).length };
}
