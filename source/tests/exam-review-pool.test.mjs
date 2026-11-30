import test from 'node:test';
import assert from 'node:assert/strict';
import { examReviewSummary, examReviewTodayCounts, examReviewTodaySteps, examReviewTaskSelectedOnDate, isExamReviewCandidate, isExamReviewEvent, isLinkedExamReviewTask, migrateExamReviewTasks, setExamReviewExcluded, setExamReviewTaskSelected, updateExamReview, withoutUnselectedExamReviewTasks } from '../lib/exam-review-pool.ts';
import { createReviewPoolStep, editReviewPoolStep, reviewPoolReadProjection, setPoolEntryArchived, updateReviewPoolSteps, withoutReviewPoolSources } from '../lib/course-review-pool.ts';
import { aiCourseContextFromWorkspace } from '../lib/ai-course-context.ts';
import { createEmptyWorkspaceState, workspaceStateSchema } from '../lib/workspace-state-schema.ts';
import { manualCalendarItems } from '../lib/calendar-items.ts';
import { upcomingDeadlines } from '../lib/upcoming-deadlines.ts';
import { taskVisibleToday } from '../lib/task-progress.ts';

const today = '2026-11-03';
const tomorrow = '2026-11-04';
const event = (patch = {}) => ({ id: 'exam-1', title: '税务考试', date: '2026-11-17', time: '10:10', area: '课内', done: false, assessmentType: 'exam', location: '教室', requirements: '保留考试说明', ...patch });
const stateWith = (node) => ({ ...createEmptyWorkspaceState(), milestones: [node] });

test('today includes selected exam subtasks in place of the stage and retains same-day completion', () => {
  const node = event();
  const step = { id: 'chapter', title: '第一章', done: false, selectedDate: today };
  const phase = { id: 'drill', title: '题库训练', area: '课内', source: '考试', done: false, today: false, elapsed: 0, examEventId: node.id, examSelectedDate: today,
    examSteps: [step, { ...step, id: 'unplanned', selectedDate: undefined }, { ...step, id: 'archived', archived: true }] };
  const state = workspaceStateSchema.parse(JSON.parse(JSON.stringify({ ...stateWith(node), tasks: [phase] })));
  const saved = state.tasks[0];
  assert.equal(saved.examSelectedDate, today);
  assert.equal(examReviewTaskSelectedOnDate(saved, today), false);
  assert.equal(setExamReviewTaskSelected(saved, tomorrow), saved);
  assert.deepEqual(withoutUnselectedExamReviewTasks(state, today).tasks, []);
  assert.deepEqual(examReviewTodaySteps([saved], [node], today).map((entry) => entry.step), [step]);
  const completed = { ...saved, examSteps: updateReviewPoolSteps(saved.examSteps, saved.examSteps.map((item) => item.id === step.id ? { ...item, done: true } : item), today) };
  assert.equal(examReviewTodaySteps([completed], [node], today)[0].step.completedDate, today);
  assert.equal(completed.done, false);
  const cancelled = { ...completed, examSteps: completed.examSteps.map((item) => ({ ...item, selectedDate: undefined })) };
  assert.deepEqual(examReviewTodaySteps([cancelled], [node], today), []);
  assert.deepEqual(examReviewTodaySteps([completed], [node], tomorrow), []);
  assert.deepEqual(examReviewTodaySteps([{ ...saved, examArchived: true }], [node], today), []);
  assert.deepEqual(examReviewTodaySteps([saved], [{ ...node, done: true }], today), []);
  assert.deepEqual(examReviewTodaySteps([saved], [setExamReviewExcluded(node, true)], today), []);
  assert.equal(examReviewTaskSelectedOnDate({ ...saved, examSteps: [] }, today), true);
});

test('exam stages retain nested steps through workspace saves without changing independent completion or today selection', () => {
  const phase = { id: 'drill', title: '题库训练', area: '课内', source: '考试', done: false, today: false, elapsed: 0, examEventId: 'exam-1', examSelectedDate: today, due: tomorrow };
  const pending = createReviewPoolStep([], '第1章', 'step');
  const completed = updateReviewPoolSteps([pending], [{ ...pending, done: true }], today);
  const archived = setPoolEntryArchived(completed, pending.id, true);
  const state = { ...stateWith(event()), tasks: [{ ...phase, examSteps: archived }] };
  const saved = workspaceStateSchema.parse(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(saved, state);
  assert.deepEqual(saved.tasks[0].examSteps, [{ ...pending, done: true, completedDate: today, archived: true }]);
  assert.equal(saved.tasks[0].done, false);
  assert.equal(examReviewTaskSelectedOnDate(saved.tasks[0], today), true);
  assert.equal(saved.milestones[0].done, false);
  const restored = setPoolEntryArchived(saved.tasks[0].examSteps, pending.id, false);
  assert.deepEqual(updateReviewPoolSteps(restored, [{ ...restored[0], done: false, completedDate: undefined }], tomorrow), [pending]);
  assert.deepEqual(workspaceStateSchema.parse({ ...state, tasks: [phase] }).tasks, [phase]);
  for (const examSteps of [[pending, pending], [{ ...pending, completedDate: today }]]) {
    assert.equal(workspaceStateSchema.safeParse({ ...state, tasks: [{ ...phase, examSteps }] }).success, false);
  }
});

test('archived exam practice retains its history and leaves today, deadlines and the calendar', () => {
  const state = { ...stateWith(event()), tasks: [{
    id: 'archived-drill', title: '模拟训练', source: '考试', area: '课内', mode: 'single', done: false, today: true, elapsed: 45,
    examEventId: 'exam-1', examSelectedDate: today, examArchived: true, due: tomorrow,
    progressLogs: [{ id: 'log', date: today, status: '进行中', progress: 40, note: '做了半套' }],
  }] };
  const saved = workspaceStateSchema.parse(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(saved.tasks, state.tasks);
  assert.equal(setExamReviewTaskSelected(saved.tasks[0], tomorrow), saved.tasks[0]);
  const visible = withoutUnselectedExamReviewTasks(saved, today);
  assert.equal(visible.tasks.length, 0);
  assert.ok(upcomingDeadlines(visible.tasks, visible.milestones, today).every((item) => item.id !== 'archived-drill'));
  assert.ok(manualCalendarItems(saved).every((item) => item.item.id !== 'archived-drill'));
  const { examArchived: _archived, ...restored } = saved.tasks[0];
  assert.equal(examReviewTaskSelectedOnDate(restored, today), true);
  assert.equal(restored.elapsed, 45);
  assert.equal(restored.progressLogs[0].progress, 40);
});

test('考试与测验自动成为考试项目，报告提交和标题相似的普通事项不归入', () => {
  const exams = [event(), event({ id: 'quiz', assessmentType: 'quiz', area: '课外' }), event({ id: 'unknown-date', date: '', time: '' })];
  const other = ['presentation', 'submission', undefined].map((assessmentType) => event({ assessmentType }));
  other.push(event({ courseId: 'course-task' }));
  assert.deepEqual([...exams, ...other].filter(isExamReviewEvent), exams);
  assert.equal(exams[0].examReview, undefined);
});

test('新增复习任务只更新原考试的复习信息，不修改考试日期、完成状态或附件', () => {
  const original = event({ attachments: [{ id: 'attachment', fileName: '范围.pdf' }], blocks: [{ id: 'note', type: 'text', text: '原笔记' }] });
  const before = JSON.stringify(original);
  const step = createReviewPoolStep([], ' 复习第一章 ', 'step-1');
  const updated = updateExamReview(original, { note: '重点是税率', steps: [step] }, today);
  assert.deepEqual(updated, { ...original, examReview: { note: '重点是税率', steps: [{ id: 'step-1', title: '复习第一章', done: false }] } });
  assert.equal(updated.attachments, original.attachments);
  assert.equal(updated.blocks, original.blocks);
  assert.equal(JSON.stringify(original), before);
});

test('考试名称日期调整及考核类型改变保留同一个项目的复习历史', () => {
  const original = updateExamReview(event(), { note: '已有准备', steps: [{ id: 'one', title: '复习', done: true, completedDate: today }] }, today);
  const edited = { ...original, title: '税务期中测验', date: '2026-11-20', assessmentType: 'quiz' };
  assert.equal(edited.id, original.id);
  assert.equal(edited.examReview, original.examReview);
  assert.equal(isExamReviewEvent(edited), true);
  const converted = { ...edited, assessmentType: 'submission' };
  const saved = workspaceStateSchema.parse(JSON.parse(JSON.stringify(stateWith(converted))));
  assert.equal(isExamReviewEvent(saved.milestones[0]), false);
  assert.deepEqual(saved.milestones[0].examReview, original.examReview);
});

test('选择今天、取消、完成与重开各自保留必要历史，复习全完成不完成考试', () => {
  let current = updateExamReview(event(), { steps: [{ id: 'one', title: '练习', done: false, selectedDate: today }] }, today);
  assert.deepEqual(examReviewTodayCounts([current], today), { total: 1, completed: 0 });
  assert.deepEqual(examReviewTodayCounts([current], tomorrow), { total: 0, completed: 0 });
  current = updateExamReview(current, { steps: current.examReview.steps.map((step) => ({ ...step, done: true })) }, today);
  assert.equal(current.examReview.steps[0].completedDate, today);
  assert.equal(current.done, false);
  assert.deepEqual(examReviewTodayCounts([current], today), { total: 1, completed: 1 });
  const unchanged = updateExamReview(current, { steps: editReviewPoolStep(current.examReview.steps, 'one', '练习及订正') }, tomorrow);
  assert.equal(unchanged.examReview.steps[0].completedDate, today);
  const cancelled = updateExamReview(current, { steps: current.examReview.steps.map((step) => ({ ...step, selectedDate: undefined })) }, today);
  assert.deepEqual(examReviewTodayCounts([cancelled], today), { total: 0, completed: 0 });
  assert.deepEqual(examReviewSummary(cancelled, today), { total: 1, completed: 1, todayTotal: 1, todayCompleted: 1 });
  const reopened = updateExamReview(current, { steps: current.examReview.steps.map((step) => ({ ...step, done: false })) }, tomorrow);
  assert.equal(reopened.examReview.steps[0].completedDate, undefined);
  assert.equal(reopened.examReview.steps[0].selectedDate, today);
  assert.deepEqual(examReviewTodayCounts([reopened], tomorrow), { total: 0, completed: 0 });
});

test('今日任务统计仅取今天明确选择，摘要额外包含直接今天完成并排除历史完成', () => {
  const item = event({ examReview: { note: '', steps: [
    { id: 'planned', title: '今天做', done: false, selectedDate: today },
    { id: 'completed', title: '今天完成', done: true, selectedDate: today, completedDate: today },
    { id: 'direct', title: '直接完成', done: true, completedDate: today },
    { id: 'old', title: '昨日完成', done: true, selectedDate: today, completedDate: '2026-11-02' },
    { id: 'unknown', title: '旧完成日期未知', done: true, selectedDate: today },
    { id: 'future', title: '明天', done: false, selectedDate: tomorrow },
  ] } });
  assert.deepEqual(examReviewSummary(item, today), { total: 6, completed: 4, todayTotal: 3, todayCompleted: 2 });
  assert.deepEqual(examReviewTodayCounts([item], today), { total: 2, completed: 1 });
  assert.deepEqual(examReviewTodayCounts([item], tomorrow), { total: 1, completed: 0 });
  assert.deepEqual(examReviewTodayCounts([{ ...item, done: true }, { ...item, assessmentType: 'presentation' }], today), { total: 0, completed: 0 });
});

test('旧事项无须迁移，旧复习完成日期未知时不补造今天', () => {
  const old = event();
  assert.deepEqual(examReviewSummary(old, today), { total: 0, completed: 0, todayTotal: 0, todayCompleted: 0 });
  assert.deepEqual(workspaceStateSchema.parse(stateWith(old)).milestones[0], old);
  const legacy = event({ examReview: { note: '', steps: [{ id: 'old', title: '已复习', done: true }] } });
  const changed = updateExamReview(legacy, { steps: editReviewPoolStep(legacy.examReview.steps, 'old', '已复习并订正') }, today);
  assert.equal(changed.examReview.steps[0].completedDate, undefined);
  assert.deepEqual(examReviewSummary(changed, today), { total: 1, completed: 1, todayTotal: 0, todayCompleted: 0 });
});

test('删除后撤销保留旧已完成任务的未知日期，新插入已完成任务也不补造完成历史', () => {
  const oldStep = { id: 'old', title: '已复习', done: true, selectedDate: today };
  const original = event({ examReview: { note: '保留历史', steps: [oldStep] } });
  const removed = updateExamReview(original, { steps: [] }, today);
  const restored = updateExamReview(removed, { steps: [oldStep] }, today);
  assert.deepEqual(restored, original);
  assert.deepEqual(examReviewTodayCounts([restored], today), { total: 0, completed: 0 });
  assert.deepEqual(examReviewSummary(restored, today), { total: 1, completed: 1, todayTotal: 0, todayCompleted: 0 });
  const inserted = updateExamReview(event(), { steps: [oldStep] }, today);
  assert.equal(inserted.examReview.steps[0].completedDate, undefined);
  const reopened = updateExamReview(inserted, { steps: [{ ...oldStep, done: false }] }, today);
  const completed = updateExamReview(reopened, { steps: [{ ...oldStep, done: true }] }, tomorrow);
  assert.equal(completed.examReview.steps[0].completedDate, tomorrow);
});

test('严格保存合同拒绝重复任务ID、错误日期、完成矛盾、未知字段与超额内容', () => {
  const step = { id: 'one', title: '练习', done: false };
  const invalid = [
    { note: '', steps: [step, step] },
    { note: '', steps: [{ ...step, selectedDate: '2026-02-30' }] },
    { note: '', steps: [{ ...step, completedDate: today }] },
    { note: '', steps: [{ ...step, done: true, completedDate: 'bad' }] },
    { note: '', steps: [{ ...step, extra: 'unknown' }] },
    { note: '', steps: [{ ...step, title: '   ' }] },
    { note: '字'.repeat(4001), steps: [] },
    { note: '', steps: Array.from({ length: 51 }, (_, index) => ({ ...step, id: String(index) })) },
  ];
  for (const examReview of invalid) assert.equal(workspaceStateSchema.safeParse(stateWith(event({ examReview }))).success, false);
  for (const patch of [{ steps: [step, step] }, { note: '字'.repeat(4001) }, { steps: [{ ...step, selectedDate: 'bad' }] }]) assert.throws(() => updateExamReview(event(), patch, today));
  assert.throws(() => updateExamReview(event({ assessmentType: 'presentation' }), { note: '' }, today));
  assert.throws(() => updateExamReview(event(), { note: '' }, 'bad'));
});

test('保存导出往返和AI读取投影保留考试及复习数据，不转入课程池或隐藏事项', () => {
  const original = updateExamReview(event({ linkedCourseId: 'course' }), { note: '考试复习范围', steps: [{ id: 'one', title: '做题', done: false, selectedDate: today }] }, today);
  const state = { ...stateWith(original), reviewPool: { version: 1, items: [] }, courses: [{ id: 'course', title: '税收理论与实务', term: '2026秋', teacher: '', location: '', progress: 0, requirements: '', schedule: [], blocks: [] }] };
  const decoded = workspaceStateSchema.parse(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(decoded, state);
  assert.deepEqual(reviewPoolReadProjection(decoded).milestones, [original]);
  assert.deepEqual(withoutReviewPoolSources(decoded).milestones, [original]);
  const context = aiCourseContextFromWorkspace(decoded, 'course');
  assert.equal(context.upcomingMilestones.length, 1);
  assert.equal(context.upcomingMilestones[0].kind, 'event');
  assert.equal(context.upcomingMilestones[0].title, original.title);
  assert.equal(decoded.tasks.length, 0);
  assert.equal(decoded.reviewPool.items.length, 0);
});

test('移出考试复习池仅改变入池标记，今日计数排除而原事项和日期完整保留', () => {
  const original = event({ title: '体测 1800 米', date: '2026-11-10', examReview: { note: '保留复习笔记', steps: [
    { id: 'selected', title: '已选今天', done: false, selectedDate: today },
    { id: 'completed', title: '已完成', done: true, selectedDate: today, completedDate: today },
  ] }, blocks: [{ id: 'note', type: 'text', text: '原说明' }], attachments: [] });
  const before = JSON.stringify(original);
  assert.deepEqual(examReviewTodayCounts([original], today), { total: 2, completed: 1 });
  const excluded = setExamReviewExcluded(original, true);
  assert.equal(isExamReviewCandidate(excluded), true);
  assert.equal(isExamReviewEvent(excluded), false);
  assert.deepEqual(excluded, { ...original, examReview: { ...original.examReview, excluded: true } });
  assert.equal(excluded.examReview.steps, original.examReview.steps);
  assert.equal(excluded.blocks, original.blocks);
  assert.equal(excluded.attachments, original.attachments);
  assert.deepEqual(examReviewTodayCounts([excluded], today), { total: 0, completed: 0 });
  assert.equal(manualCalendarItems({ tasks: [], milestones: [excluded] })[0].item, excluded);
  assert.deepEqual(upcomingDeadlines([], [excluded], today), upcomingDeadlines([], [original], today));
  assert.equal(upcomingDeadlines([], [excluded], today).length, 1);
  assert.equal(JSON.stringify(original), before);
});

test('恢复考试保留选中日、旧完成日期与笔记，移出后修改原事项也不回滚', () => {
  const original = event({ examReview: { note: '原备注', steps: [
    { id: 'one', title: '旧复习', done: true, selectedDate: '2026-11-01', completedDate: '2026-11-01' },
    { id: 'two', title: '今日复习', done: false, selectedDate: today },
    { id: 'unknown', title: '未知完成日期', done: true },
  ] } });
  const excluded = setExamReviewExcluded(original, true);
  assert.equal(setExamReviewExcluded(excluded, true), excluded);
  const restored = setExamReviewExcluded(excluded, false);
  assert.deepEqual(restored, original);
  assert.equal(Object.hasOwn(restored.examReview, 'excluded'), false);
  assert.deepEqual(examReviewTodayCounts([restored], today), { total: 1, completed: 0 });
  const changed = { ...excluded, title: '改名后的测验', date: '2026-11-20', assessmentType: 'quiz', done: true };
  assert.deepEqual(setExamReviewExcluded(changed, false), { ...original, title: changed.title, date: changed.date, assessmentType: 'quiz', done: true });
  assert.equal(setExamReviewExcluded(restored, false), restored);
});

test('旧考试默认入池，未有复习数据也可移出恢复，非考试不可设置入池标记', () => {
  const old = event();
  assert.equal(isExamReviewCandidate(old), true);
  assert.equal(isExamReviewEvent(old), true);
  assert.equal(setExamReviewExcluded(old, false), old);
  const excluded = setExamReviewExcluded(old, true);
  assert.deepEqual(excluded.examReview, { note: '', steps: [], excluded: true });
  const restored = setExamReviewExcluded(excluded, false);
  assert.equal(isExamReviewEvent(restored), true);
  assert.deepEqual(restored.examReview, { note: '', steps: [] });
  assert.equal(old.examReview, undefined);
  for (const item of [event({ assessmentType: 'paper' }), event({ assessmentType: 'submission' }), event({ courseId: 'course-task' })]) {
    assert.equal(isExamReviewCandidate(item), false);
    assert.throws(() => setExamReviewExcluded(item, true));
  }
});

test('普通复习编辑保留已有状态且不能修改入池标记，移出后须先恢复再编辑', () => {
  const included = event({ examReview: { note: '原备注', steps: [], excluded: false } });
  const updated = updateExamReview(included, { note: '新备注', excluded: true }, today);
  assert.equal(updated.examReview.excluded, false);
  assert.equal(updated.examReview.note, '新备注');
  const excluded = setExamReviewExcluded(updated, true);
  assert.throws(() => updateExamReview(excluded, { note: '不能更新', excluded: false }, today));
  assert.equal(excluded.examReview.note, '新备注');
});

test('排除状态通过严格保存导出合同并保留AI原事项读取，非法标记被拒绝', () => {
  const node = setExamReviewExcluded(event({ examReview: { note: '完整保留', steps: [{ id: 'old', title: '原任务', done: true }] } }), true);
  const state = { ...stateWith(node), reviewPool: { version: 1, items: [] } };
  const saved = workspaceStateSchema.parse(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(saved, state);
  assert.deepEqual(reviewPoolReadProjection(saved).milestones, [node]);
  assert.deepEqual(withoutReviewPoolSources(saved).milestones, [node]);
  assert.equal(isExamReviewEvent(saved.milestones[0]), false);
  assert.equal(isExamReviewEvent(setExamReviewExcluded(saved.milestones[0], false)), true);
  for (const excluded of ['true', 1, null]) assert.equal(workspaceStateSchema.safeParse(stateWith(event({ examReview: { note: '', steps: [], excluded } }))).success, false);
  assert.equal(workspaceStateSchema.safeParse(stateWith(event({ examReview: { note: '', steps: [], excluded: false } }))).success, true);
});

const ordinaryTask = (id, patch = {}) => ({ id, title: '原普通任务', area: '生活', source: '手动', done: false, today: false, elapsed: 0, ...patch });

test('旧复习任务无损转为普通任务，保留考试与课程关联且不修改原事项资料', () => {
  const originalTask = ordinaryTask('original', { requirements: '原任务内容', parentMilestoneId: 'exam-1' });
  const node = event({ linkedCourseId: 'course-1', attachments: [], blocks: [{ id: 'note', type: 'text', text: '原笔记' }], examReview: { note: '总复习备注', excluded: false, steps: [
    { id: 'step-1', title: '第一章复习', done: false, selectedDate: today },
    { id: 'step-2', title: '第二章已完成', done: true, selectedDate: '2026-10-30', completedDate: '2026-10-31' },
  ] } });
  const state = { ...stateWith(node), tasks: [originalTask] };
  const before = JSON.stringify(state);
  const migrated = migrateExamReviewTasks(state);
  assert.deepEqual(migrated.tasks.slice(1), [
    { id: 'step-1', title: '第一章复习', done: false, area: '课内', source: node.title, examEventId: node.id, courseId: 'course-1', mode: 'single', today: false, elapsed: 0, showOnCalendar: false, plannedDate: today, examSelectedDate: today },
    { id: 'step-2', title: '第二章已完成', done: true, area: '课内', source: node.title, examEventId: node.id, courseId: 'course-1', mode: 'single', today: false, elapsed: 0, showOnCalendar: false, plannedDate: '2026-10-30', examSelectedDate: '2026-10-30', completedDate: '2026-10-31' },
  ]);
  assert.equal(migrated.tasks[0], originalTask);
  assert.deepEqual(migrated.milestones[0], { ...node, examReview: { ...node.examReview, steps: [] } });
  assert.equal(migrated.milestones[0].blocks, node.blocks);
  assert.equal(migrated.milestones[0].attachments, node.attachments);
  assert.equal(migrated.finance, state.finance);
  assert.equal(migrated.tasks[1].parentMilestoneId, undefined);
  assert.equal(migrated.tasks[1].due, undefined);
  assert.equal(JSON.stringify(state), before);
  assert.equal(migrateExamReviewTasks(migrated), migrated);
});

test('已移出、已结束和改过类型的考试复习历史均可迁移，完成任务不完成考试', () => {
  const nodes = [
    event({ id: 'excluded', examReview: { note: '移出保留', excluded: true, steps: [{ id: 'one', title: '复习一', done: false }] } }),
    event({ id: 'ended', done: true, examReview: { note: '结束保留', steps: [{ id: 'two', title: '复习二', done: false }] } }),
    event({ id: 'changed', assessmentType: 'submission', area: '课外', examReview: { note: '改类型保留', steps: [{ id: 'three', title: '复习三', done: true }] } }),
    event({ id: 'unrelated' }),
  ];
  const state = { ...createEmptyWorkspaceState(), milestones: nodes };
  const migrated = migrateExamReviewTasks(state);
  assert.deepEqual(migrated.tasks.map(({ examEventId, done, area }) => ({ examEventId, done, area })), [
    { examEventId: 'excluded', done: false, area: '课内' },
    { examEventId: 'ended', done: false, area: '课内' },
    { examEventId: 'changed', done: true, area: '课外' },
  ]);
  assert.equal(migrated.milestones[0].examReview.excluded, true);
  assert.deepEqual(migrated.milestones.map((item) => item.done), nodes.map((item) => item.done));
  assert.equal(migrated.milestones[2].assessmentType, 'submission');
  assert.equal(migrated.milestones[3], nodes[3]);
});

test('迁移编号冲突时稳定改名，不抢占后续原编号或覆盖已有任务，长度不超过120', () => {
  const longId = 'x'.repeat(120);
  const state = { ...createEmptyWorkspaceState(), tasks: [ordinaryTask('same'), ordinaryTask(longId)], milestones: [
    event({ id: 'one', examReview: { note: '', steps: [{ id: 'same', title: '第一项', done: false }, { id: longId, title: '长编号', done: false }] } }),
    event({ id: 'two', examReview: { note: '', steps: [{ id: 'same-exam-review-1', title: '保留原编号', done: false }, { id: 'same', title: '跨考试同编号', done: false }] } }),
  ] };
  const migrated = migrateExamReviewTasks(state);
  const ids = migrated.tasks.map((task) => task.id);
  assert.equal(ids[2], 'same-exam-review-2');
  assert.equal(ids[4], 'same-exam-review-1');
  assert.equal(ids[5], 'same-exam-review-3');
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => id.length <= 120));
  assert.deepEqual(migrateExamReviewTasks(state), migrated);
  assert.equal(migrated.tasks[0], state.tasks[0]);
  assert.equal(migrated.tasks[1], state.tasks[1]);
});

test('迁移保留旧计划及完成日期，不推算截止、补造完成日或自动安排今天', () => {
  const state = stateWith(event({ examReview: { note: '', steps: [
    { id: 'none', title: '未安排', done: false },
    { id: 'future', title: '未来安排', done: false, selectedDate: tomorrow },
    { id: 'past', title: '历史安排', done: false, selectedDate: '2026-10-30' },
    { id: 'unknown', title: '旧已完成', done: true },
    { id: 'completed', title: '当天已完成', done: true, completedDate: today },
  ] } }));
  const migrated = migrateExamReviewTasks(state);
  assert.deepEqual(migrated.tasks.map((task) => task.plannedDate), [undefined, tomorrow, '2026-10-30', undefined, undefined]);
  assert.deepEqual(migrated.tasks.map((task) => task.examSelectedDate), [undefined, tomorrow, '2026-10-30', undefined, undefined]);
  assert.deepEqual(migrated.tasks.map((task) => task.completedDate), [undefined, undefined, undefined, undefined, today]);
  assert.deepEqual(migrated.tasks.map((task) => taskVisibleToday(task, today)), [false, false, false, false, true]);
  assert.ok(migrated.tasks.every((task) => task.due === undefined && task.today === false && task.showOnCalendar === false));
  assert.equal(migrated.milestones[0].done, false);
});

test('任务满额时保留未迁移条目，释放容量后仅迁移剩余内容', () => {
  const steps = [{ id: 'first', title: '第一项', done: false }, { id: 'second', title: '第二项', done: true, completedDate: today }];
  const state = { ...stateWith(event({ examReview: { note: '保留', excluded: true, steps } })), tasks: Array.from({ length: 9_999 }, (_, index) => ordinaryTask(`original-${index}`)) };
  const migrated = migrateExamReviewTasks(state);
  assert.equal(migrated.tasks.length, 10_000);
  assert.equal(migrated.tasks.at(-1).id, 'first');
  assert.deepEqual(migrated.milestones[0].examReview, { note: '保留', excluded: true, steps: [steps[1]] });
  assert.equal(migrateExamReviewTasks(migrated), migrated);
  const released = { ...migrated, tasks: migrated.tasks.filter((task) => task.id !== 'first') };
  const completed = migrateExamReviewTasks(released);
  assert.equal(completed.tasks.length, 10_000);
  assert.equal(completed.tasks.at(-1).id, 'second');
  assert.equal(completed.tasks.some((task) => task.id === 'first'), false);
  assert.deepEqual(completed.milestones[0].examReview, { note: '保留', excluded: true, steps: [] });
  assert.deepEqual(state.milestones[0].examReview.steps, steps);
});

test('已迁任务编辑和删除后不会被旧清单重建，无旧步骤的状态保持原引用', () => {
  const old = stateWith(event());
  assert.equal(migrateExamReviewTasks(old), old);
  const migrated = migrateExamReviewTasks(stateWith(event({ examReview: { note: '', steps: [{ id: 'one', title: '原名称', done: false }] } })));
  const edited = { ...migrated, tasks: migrated.tasks.map((task) => ({ ...task, title: '已编辑', plannedDate: tomorrow, done: true, completedDate: today })) };
  assert.equal(migrateExamReviewTasks(edited), edited);
  const removed = { ...edited, tasks: [] };
  assert.equal(migrateExamReviewTasks(removed), removed);
});

test('普通考试复习任务通过保存导出及AI投影，孤立考试引用保留，非法关联被拒绝', () => {
  const original = stateWith(event({ linkedCourseId: 'course', examReview: { note: '保留备注', steps: [{ id: 'one', title: '做题', done: true }] } }));
  const migrated = migrateExamReviewTasks(original);
  const saved = workspaceStateSchema.parse(JSON.parse(JSON.stringify(migrated)));
  assert.deepEqual(saved, migrated);
  assert.deepEqual(reviewPoolReadProjection(saved).tasks, migrated.tasks);
  assert.deepEqual(reviewPoolReadProjection(saved).milestones, migrated.milestones);
  assert.deepEqual(manualCalendarItems(saved).map((entry) => entry.item.id), manualCalendarItems(original).map((entry) => entry.item.id));
  assert.deepEqual(upcomingDeadlines(saved.tasks, saved.milestones, today), upcomingDeadlines(original.tasks, original.milestones, today));
  const orphaned = { ...saved, milestones: [] };
  assert.equal(workspaceStateSchema.parse(orphaned).tasks[0].examEventId, 'exam-1');
  assert.equal(workspaceStateSchema.parse(orphaned).tasks[0].completedDate, undefined);
  for (const examEventId of ['', 'x'.repeat(121), 123, null]) {
    assert.equal(workspaceStateSchema.safeParse({ ...saved, tasks: [{ ...saved.tasks[0], examEventId }] }).success, false);
  }
});

test('考试复习仅由当天显式选择决定，计划、截止、今日标记和完成均不代替选择', () => {
  const task = ordinaryTask('review', { examEventId: 'exam-1', plannedDate: today, due: today, today: true, done: true, completedDate: today });
  assert.equal(examReviewTaskSelectedOnDate(task, today), false);
  assert.equal(examReviewTaskSelectedOnDate({ ...task, examSelectedDate: today }, today), true);
  assert.equal(examReviewTaskSelectedOnDate({ ...task, examSelectedDate: today }, tomorrow), false);
  assert.equal(examReviewTaskSelectedOnDate({ ...task, examSelectedDate: tomorrow }, today), false);
  assert.equal(examReviewTaskSelectedOnDate({ ...task, plannedDate: tomorrow, examSelectedDate: today }, today), true);
  assert.equal(examReviewTaskSelectedOnDate({ ...task, examSelectedDate: '2026-02-30' }, '2026-02-30'), false);
  assert.equal(examReviewTaskSelectedOnDate(ordinaryTask('ordinary'), today), true);
});

test('选择和取消考试复习只增删选择日期，保留计划、完成、进度及附件且重复操作幂等', () => {
  const original = ordinaryTask('review', { examEventId: 'exam-1', mode: 'multi', plannedDate: tomorrow, due: '2026-11-17', done: true, completedDate: today, progressedDates: [today], dismissedTodayDate: today, requirements: '原要求', attachments: [], blocks: [] });
  const before = JSON.stringify(original);
  const selected = setExamReviewTaskSelected(original, today);
  assert.deepEqual(selected, { ...original, examSelectedDate: today });
  assert.equal(selected.attachments, original.attachments);
  assert.equal(selected.blocks, original.blocks);
  assert.equal(setExamReviewTaskSelected(selected, today), selected);
  const cancelled = setExamReviewTaskSelected(selected, undefined);
  assert.deepEqual(cancelled, original);
  assert.equal(Object.hasOwn(cancelled, 'examSelectedDate'), false);
  assert.equal(setExamReviewTaskSelected(cancelled, undefined), cancelled);
  const ordinary = ordinaryTask('ordinary');
  assert.equal(setExamReviewTaskSelected(ordinary, today), ordinary);
  assert.equal(JSON.stringify(original), before);
  for (const invalid of ['', '2026-02-30', '2026-11-03T00:00:00Z', null, 1]) assert.throws(() => setExamReviewTaskSelected(original, invalid));
});

test('考试任务列表按显式选择过滤，保留普通任务及无法再从考试池找回的任务', () => {
  const milestones = [event(), event({ id: 'ended', done: true }), event({ id: 'excluded', examReview: { note: '', steps: [], excluded: true } }), event({ id: 'changed', assessmentType: 'paper' })];
  const tasks = [
    ordinaryTask('ordinary'),
    ordinaryTask('not-selected', { examEventId: 'exam-1', plannedDate: today }),
    ordinaryTask('selected', { examEventId: 'exam-1', examSelectedDate: today, plannedDate: tomorrow }),
    ordinaryTask('selected-completed', { examEventId: 'exam-1', examSelectedDate: today, done: true, completedDate: today }),
    ordinaryTask('completed-only', { examEventId: 'exam-1', done: true, completedDate: today }),
    ordinaryTask('ended-task', { examEventId: 'ended', plannedDate: today }),
    ordinaryTask('excluded-task', { examEventId: 'excluded', plannedDate: today }),
    ordinaryTask('orphan', { examEventId: 'deleted-exam', plannedDate: today }),
    ordinaryTask('type-changed', { examEventId: 'changed', plannedDate: today }),
  ];
  const state = { ...createEmptyWorkspaceState(), milestones, tasks };
  const before = JSON.stringify(state);
  const projected = withoutUnselectedExamReviewTasks(state, today);
  assert.deepEqual(projected.tasks.map((task) => task.id), ['ordinary', 'selected', 'selected-completed', 'orphan', 'type-changed']);
  assert.deepEqual(withoutUnselectedExamReviewTasks(state, tomorrow).tasks.map((task) => task.id), ['ordinary', 'orphan', 'type-changed']);
  assert.equal(projected.milestones, milestones);
  assert.equal(projected.finance, state.finance);
  assert.equal(projected.tasks[1], tasks[2]);
  assert.equal(isLinkedExamReviewTask(tasks[5], milestones), true);
  assert.equal(isLinkedExamReviewTask(tasks[6], milestones), true);
  assert.equal(isLinkedExamReviewTask(tasks[7], milestones), false);
  assert.equal(isLinkedExamReviewTask(tasks[8], milestones), false);
  assert.equal(isLinkedExamReviewTask(tasks[0], milestones), false);
  assert.equal(JSON.stringify(state), before);
  assert.equal(withoutUnselectedExamReviewTasks(projected, today), projected);
});

test('考试复习的旧生成阶段只从列表隐藏，手动子任务及原始历史保持不变', () => {
  const tasks = [
    ordinaryTask('review', { examEventId: 'exam-1', examSelectedDate: today }),
    ordinaryTask('stage:nested', { parentId: 'stage:legacy' }),
    ordinaryTask('stage:legacy', { parentId: 'review', done: true, completedDate: today, requirements: '旧阶段内容', attachments: [] }),
    ordinaryTask('manual-child', { parentId: 'review' }),
    ordinaryTask('stage:ordinary', { parentId: 'ordinary-parent' }),
    ordinaryTask('ordinary-parent'),
  ];
  const state = { ...stateWith(event()), tasks };
  const before = JSON.stringify(state);
  const projected = withoutUnselectedExamReviewTasks(state, today);
  assert.deepEqual(projected.tasks.map((task) => task.id), ['review', 'manual-child', 'stage:ordinary', 'ordinary-parent']);
  assert.equal(JSON.stringify(state), before);
  assert.equal(state.tasks[2].requirements, '旧阶段内容');
});

test('已升级任务不从推进日推断选择，未升级步骤则保留原选择日期并通过严格保存合同', () => {
  const upgraded = ordinaryTask('upgraded', { examEventId: 'exam-1', plannedDate: today });
  const state = { ...stateWith(event({ examReview: { note: '原备注', steps: [{ id: 'legacy', title: '原显式选择', done: false, selectedDate: today }] } })), tasks: [upgraded] };
  const migrated = migrateExamReviewTasks(state);
  assert.equal(migrated.tasks[0], upgraded);
  assert.equal(migrated.tasks[0].examSelectedDate, undefined);
  assert.equal(migrated.tasks[1].examSelectedDate, today);
  assert.equal(migrated.tasks[1].plannedDate, today);
  assert.deepEqual(withoutUnselectedExamReviewTasks(migrated, today).tasks.map((task) => task.id), ['legacy']);
  assert.deepEqual(workspaceStateSchema.parse(JSON.parse(JSON.stringify(migrated))), migrated);
  for (const examSelectedDate of ['', '2026-02-30', '2026-11-03T00:00:00Z', 123, null]) {
    assert.equal(workspaceStateSchema.safeParse({ ...migrated, tasks: [{ ...upgraded, examSelectedDate }] }).success, false);
  }
  const leapDay = { ...migrated, tasks: [{ ...upgraded, examSelectedDate: '2028-02-29' }] };
  assert.deepEqual(workspaceStateSchema.parse(leapDay), leapDay);
});
