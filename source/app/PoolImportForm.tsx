"use client";

import { useId, useMemo, useRef, useState } from "react";
import { reviewPoolCourseVisibility, sameReviewCourse } from "@/lib/course-review-pool";
import { isExamReviewEvent } from "@/lib/exam-review-pool";
import { exportPoolImportPlan, preparePoolImport, type PoolImportMode, type PoolImportTarget, type PoolImportWorkspace } from "@/lib/pool-import";
import { matchPoolImport, type PoolMatch, type PoolMatchChoices } from "@/lib/pool-matching";
import { MAX_POOL_IMPORT_SIZE, parsePoolImport, POOL_IMPORT_EXAMPLE, POOL_IMPORT_UPDATE_EXAMPLE, POOL_IMPORT_SYNC_EXAMPLE, type PoolImportPlan } from "@/lib/pool-import-script";

type Props = {
  kind: PoolImportTarget["kind"];
  workspace: PoolImportWorkspace;
  initialEventId?: string;
  onApply: (plan: PoolImportPlan, target: PoolImportTarget, mode: PoolImportMode, choices: PoolMatchChoices) => void;
};

function MatchEditor({ matches, onSelect }: { matches: PoolMatch[]; onSelect: (key: string, id: string) => void }) {
  const [page, setPage] = useState(0);
  const last = Math.ceil(matches.length / 8) - 1;
  const ambiguousIndex = matches.findIndex((match) => match.ambiguous);
  const current = Math.min(page, last);
  return <details className="poolMatchEditor" open={matches.length <= 4 || ambiguousIndex >= 0}>
    <summary>核对新建和移动的阶段 · {matches.length}</summary>
    <span>如果只是改名，选中原记录即可沿用进度和安排。</span>
    {ambiguousIndex >= 0 && Math.floor(ambiguousIndex / 8) !== current &&
      <button type="button" className="textButton" onClick={() => setPage(Math.floor(ambiguousIndex / 8))}>定位待确认阶段</button>}
    {matches.slice(current * 8, current * 8 + 8).map(({ key, group, label, options, selected, ambiguous }) =>
      <label key={key}><span>{label}</span>
        <select aria-label={`对应原记录：${label}`} value={ambiguous ? "" : selected ? "id:" + selected : "new"}
          onChange={(event) => onSelect(key, event.target.value === "new" ? "" : event.target.value.slice(3))}>
          {ambiguous && <option value="" disabled>同名，请选择原阶段</option>}
          <option value="new">{group ? "新建大阶段" : key.startsWith("stage-") ? "在未分组中新建阶段" : "新建阶段"}</option>
          {options.map((item) => <option key={item.id} value={"id:" + item.id}>{item.path}</option>)}
        </select>
      </label>)}
    {last > 0 && <div className="reviewPoolAddActions">
      <button type="button" className="textButton" disabled={!current} onClick={() => setPage(current - 1)}>上一页</button>
      <span>{current + 1} / {last + 1}</span>
      <button type="button" className="textButton" disabled={current >= last} onClick={() => setPage(current + 1)}>下一页</button>
    </div>}
  </details>;
}

export function PoolImportForm({ kind, workspace, initialEventId, onApply }: Props) {
  const courseListId = useId();
  const sourceVersion = useRef(0);
  const [source, setSource] = useState("");
  const [plan, setPlan] = useState<PoolImportPlan | null>(null);
  const [mode, setMode] = useState<PoolImportMode>("merge");
  const [choices, setChoices] = useState<PoolMatchChoices>({});
  const [course, setCourse] = useState("");
  const [eventId, setEventId] = useState(initialEventId ?? "");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [reading, setReading] = useState(false);
  const courseVisible = reviewPoolCourseVisibility(workspace.courses);
  const courses = [...new Set([
    ...workspace.courses.map((item) => item.title),
    ...(workspace.reviewPool?.groups?.flatMap((group) => "course" in group ? [group.course] : []) ?? []),
    ...(workspace.reviewPool?.items.map((item) => item.course) ?? []),
  ])].filter(courseVisible);
  const exams = workspace.milestones.filter((event) => !event.done && isExamReviewEvent(event));
  const target: PoolImportTarget = kind === "learning" ? { kind, course } : { kind, eventId };
  const canExport = kind === "learning" ? Boolean(course.trim()) : exams.some((exam) => exam.id === eventId);
  const { preview, previewError, matches } = useMemo(() => {
    if (!plan || !(kind === "learning" ? course.trim() : eventId)) return {};
    const target: PoolImportTarget = kind === "learning" ? { kind, course } : { kind, eventId };
    try {
      const preview = preparePoolImport(workspace, plan, target, () => crypto.randomUUID(), mode, choices);
      return { preview, matches: preview.matches };
    } catch (cause) {
      let matches: PoolMatch[] = [];
      if (mode === "merge" || mode === "update") {
        try {
          matches = matchPoolImport(exportPoolImportPlan(workspace, target), plan, choices).matches;
        } catch {
          // A stale destination is cleared on the next preview.
        }
      }
      return { matches, previewError: cause instanceof Error ? cause.message : "无法预览导入。" };
    }
  }, [workspace, plan, kind, course, eventId, mode, choices]);

  function resetPreview() {
    setPlan(null);
    setChoices({});
    setError("");
    setResult("");
  }

  function loadPlan() {
    const current = exportPoolImportPlan(workspace, target);
    if (!current.stages.length && !current.groups?.length) {
      setError("当前还没有计划，可以直接粘贴新清单。");
      return;
    }
    const json = JSON.stringify(current, null, 2);
    if (json.length > MAX_POOL_IMPORT_SIZE) {
      setError("当前计划过长，请导出后分批更新。");
      return;
    }
    if (source.trim() && source !== json && !window.confirm("用当前计划替换输入框里的内容？")) return;
    resetPreview();
    setSource(json);
    setMode("merge");
  }

  function downloadPlan() {
    const current = exportPoolImportPlan(workspace, target);
    const url = URL.createObjectURL(new Blob([JSON.stringify(current, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "xuliu-pool-plan.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function summary(value: NonNullable<typeof preview>) {
    const parts = [`新增 ${value.stages} 个阶段、${value.steps} 个小任务`];
    if (value.groupChanges.length) parts.push(value.groupChanges.length + " 项大阶段变更");
    if (value.updated) parts.push(`更新 ${value.updated} 个阶段`);
    if (value.archivedStages) parts.push(`移出 ${value.archivedStages} 个阶段（保留记录）`);
    if (value.archivedSteps) parts.push(`归档 ${value.archivedSteps} 个小任务`);
    if (value.deletedStages || value.deletedSteps) parts.push(`删除 ${value.deletedStages} 个阶段、${value.deletedSteps} 个小任务`);
    if (value.reordered) parts.push("调整阶段顺序");
    return parts.join("；");
  }

  return <form className="reviewPoolAddForm poolImportForm" onSubmit={(event) => {
    event.preventDefault();
    resetPreview();
    try {
      const parsed = parsePoolImport(source);
      if (!course.trim() && parsed.course) setCourse(courses.find((title) => sameReviewCourse(title, parsed.course!)) ?? parsed.course);
      if (!exams.some((exam) => exam.id === eventId)) {
        const named = parsed.exam ?? parsed.course;
        const matching = named ? exams.filter((exam) => sameReviewCourse(exam.title, named)
          || workspace.courses.some((item) => item.id === exam.linkedCourseId && sameReviewCourse(item.title, named))) : [];
        if (matching.length === 1) setEventId(matching[0].id);
        else if (exams.length === 1) setEventId(exams[0].id);
      }
      setPlan(parsed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法读取导入数据。");
    }
  }}>
    <label>选择文件
      <input type="file" accept=".js,.json,.txt" onChange={async (event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (!file) return;
        const version = ++sourceVersion.current;
        resetPreview();
        setSource("");
        setReading(true);
        try {
          if (file.size > MAX_POOL_IMPORT_SIZE) throw new Error("文件不能超过 256 KB。");
          const script = await file.text();
          if (sourceVersion.current === version) setSource(script);
        } catch (cause) {
          if (sourceVersion.current === version) setError(cause instanceof Error ? cause.message : "无法读取文件。");
        } finally {
          if (sourceVersion.current === version) setReading(false);
        }
      }} />
    </label>
    {kind === "learning" ? <label>导入到课程
      <input list={courseListId} value={course} maxLength={500} placeholder="选择或输入课程" onChange={(event) => { setCourse(event.target.value); setChoices({}); setError(""); setResult(""); }} />
      <datalist id={courseListId}>{courses.map((title) => <option key={title} value={title} />)}</datalist>
    </label> : <label>导入到考试
      <select value={eventId} onChange={(event) => { setEventId(event.target.value); setChoices({}); setError(""); setResult(""); }}>
        <option value="">{exams.length ? "选择未结束的考试" : "暂无未结束的考试"}</option>
        {exams.map((exam) => <option key={exam.id} value={exam.id}>{exam.title}{exam.date ? ` · ${exam.date}` : ""}</option>)}
      </select>
    </label>}
    <label className="reviewPoolAddNote">任务脚本
      <textarea value={source} maxLength={MAX_POOL_IMPORT_SIZE} rows={5} placeholder="粘贴 AI 生成的任务脚本或 JSON" onChange={(event) => {
        sourceVersion.current++;
        setReading(false);
        setSource(event.target.value);
        resetPreview();
      }} />
    </label>
    <label className="reviewPoolAddNote">导入方式
      <select value={mode} onChange={(event) => { setMode(event.target.value as PoolImportMode); setChoices({}); setError(""); setResult(""); }}>
        <option value="merge">增量更新</option>
        <option value="add">只添加新任务</option>
        <option value="update">更新阶段并归档遗漏的小任务</option>
        <option value="sync">同步完整计划</option>
      </select>
      {mode === "merge" && <span>自动匹配同名阶段，按清单调整顺序。保留已有备注和未列出的内容。</span>}
      {mode === "update" && <span>按清单更新阶段和备注。写入 steps 时，未列出的小任务归档。</span>}
      {mode === "sync" && <span>同步所选{kind === "learning" ? "课程" : "考试"}的完整清单及顺序。移出旧阶段时保留历史记录，无记录的未完成项删除。省略 steps 则保留原小任务。</span>}
    </label>
    <details className="poolImportTemplate"><summary>导入模板</summary>
      <span>groups 是大阶段，每个大阶段包含 stages（阶段），每个阶段可含 steps（小任务）。顶层 stages 用于未分组阶段。旧版清单可省略 groups，保留原分组。</span>
      {mode === "sync" && <span>完整同步会移除清单外的大阶段。</span>}
      {mode === "merge" && <span>可先载入当前计划，保留 id 直接改名或调整归属。跨组同名时请在预览中核对。</span>}
      {mode !== "add" && <span>改名时保留原 id，或用 previousTitle 指定原名称。</span>}
      {kind === "exam" && <span>可用 exam 指定考试名称。</span>}
      <pre>{(mode === "sync" ? POOL_IMPORT_SYNC_EXAMPLE : mode === "update" ? POOL_IMPORT_UPDATE_EXAMPLE : POOL_IMPORT_EXAMPLE)
        .replace('"course": "课程名称"', kind === "exam" ? '"exam": "考试名称"' : '"course": "课程名称"')}</pre>
    </details>
    <div className="reviewPoolAddActions">
      {canExport && <>
        <button type="button" className="textButton" disabled={reading} onClick={loadPlan}>载入当前计划</button>
        <button type="button" className="textButton" onClick={downloadPlan}>导出当前计划</button>
      </>}
      <button type="submit" className="softButton" disabled={reading || !source.trim()}>预览导入</button>
    </div>
    {!!matches?.length && <MatchEditor matches={matches} onSelect={(key, id) => {
      setError("");
      setChoices((current) => ({ ...current, [key]: id }));
    }} />}
    {plan && !preview && !previewError && <span className="poolImportResult" role="status">已识别 {plan.groups?.length ?? 0} 个大阶段、{plan.stages.length + (plan.groups ?? []).reduce((n, group) => n + group.stages.length, 0)} 个阶段，请选择{kind === "learning" ? "课程" : "考试"}。</span>}
    {error || previewError ? <p role="alert">{error || previewError}</p> : null}
    {preview && plan && <section className="poolImportPreview" aria-label="导入预览">
      <strong>{preview.hasChanges ? summary(preview) : "没有可导入的改动，请核对各阶段状态"}</strong>
      {mode === "sync" && <p>同步目标：{kind === "learning" ? course : exams.find((exam) => exam.id === eventId)?.title}</p>}
      <ul>{preview.groupChanges.map((change, index) => <li key={"group-" + index}>{change}</li>)}{preview.rows.map((row, index) => <li key={index}>
        {row.group && <strong>{row.group} › </strong>}{row.title} <span>· {row.status}</span>
        {(row.added.length > 0 || !!row.changes?.length) && <ul>
          {row.added.map((title) => <li key={`added-${title}`}>新增「{title}」</li>)}
          {row.changes?.map((change, index) => <li key={`change-${index}`}>{change}</li>)}
        </ul>}
      </li>)}</ul>
      <div className="reviewPoolAddActions"><button type="button" className="primaryButton" disabled={!preview.hasChanges} onClick={() => {
        try {
          onApply(plan, target, mode, choices);
          resetPreview();
          setResult(`${summary(preview)}。已应用到当前工作区，请留意同步状态。`);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "无法导入任务。");
        }
      }}>{mode === "sync" ? "确认同步" : "确认导入"}</button></div>
    </section>}
    {result && <span className="poolImportResult" role="status">{result}</span>}
  </form>;
}
