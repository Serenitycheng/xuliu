"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { PoolGroup, PoolTarget } from "../lib/course-review-pool";
import type { GroupRemoval } from "../lib/pool-deletion";
import { reviewChapterKey } from "../lib/review-chapter";

type Stage = { id: string; title: string; poolGroupId?: string; steps: number; hidden: boolean };
type Props = {
  scopeName: string;
  target: PoolTarget;
  groups: PoolGroup[];
  stages: Stage[];
  deletingGroup?: PoolGroup;
  ungroupedNames: string[];
  onDelete: (target: PoolTarget, ids: string[], group?: GroupRemoval) => void;
  onClose: () => void;
};

export default function PoolStageDeletion({ scopeName, target, groups, stages, deletingGroup, ungroupedNames, onDelete, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const [selected, setSelected] = useState(new Set<string>());
  const [confirming, setConfirming] = useState(!!deletingGroup);
  const [deleteContents, setDeleteContents] = useState(true);
  const selection = deletingGroup ? stages : stages.filter((stage) => selected.has(stage.id));
  const count = selection.length;
  const steps = selection.reduce((sum, stage) => sum + stage.steps, 0);
  const ungrouped = new Set(ungroupedNames.map(reviewChapterKey));
  const conflict = !deleteContents && selection.find((stage) => ungrouped.has(reviewChapterKey(stage.title)));
  const sections = deletingGroup ? [deletingGroup] : [...groups, { id: undefined, title: "未分组" }];
  const visible = confirming ? selection : stages;

  useEffect(() => {
    const node = dialog.current!;
    const previous = document.activeElement;
    node.showModal();
    return () => {
      node.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [confirming]);

  function toggle(entries: Stage[], checked: boolean) {
    const next = new Set(selected);
    for (const entry of entries) {
      if (checked) next.add(entry.id);
      else next.delete(entry.id);
    }
    setSelected(next);
  }

  function checkbox(entries: Stage[]) {
    const checked = entries.filter((entry) => selected.has(entry.id)).length;
    return <input type="checkbox" checked={checked === entries.length}
      ref={(node) => { if (node) node.indeterminate = checked > 0 && checked < entries.length; }}
      onChange={(event) => toggle(entries, event.target.checked)} />;
  }

  return <dialog ref={dialog} className="reviewPoolDialog poolStageDeletion" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
    <header className="reviewPoolHead">
      <div>
        <h2 id={titleId} ref={heading} tabIndex={-1}>{deletingGroup ? "删除大阶段？" : confirming ? `确认删除 ${count} 个阶段？` : "批量删除阶段"}</h2>
        <p>{scopeName}{deletingGroup && <strong> · {deletingGroup.title}</strong>}</p>
      </div>
      <button type="button" className="reviewPoolClose" aria-label={deletingGroup ? "取消删除大阶段" : "取消批量删除"} onClick={onClose}>×</button>
    </header>
    <div className="stageDeleteList" key={confirming ? "review" : "choose"}>
      {deletingGroup ? <>
        {count > 0 && <label><input type="checkbox" checked={deleteContents} onChange={(event) => setDeleteContents(event.target.checked)} />同时删除全部内容</label>}
        {count === 0 ? <p className="stageDeleteInfo">这个大阶段是空的，删除后无法恢复。</p>
          : deleteContents ? <p className="stageDeleteWarning">{target.kind === "exam"
            ? "下属阶段、小任务和阶段计时记录将永久删除。考试保留，关联的普通任务将变为独立任务。"
            : "下属阶段、小任务和阶段备注将永久删除，保留来源任务。"}</p>
          : conflict ? <p className="stageDeleteWarning" role="alert">未分组已有「{conflict.title}」，请先改名或移动后再解散。</p>
          : <p className="stageDeleteInfo">只解散大阶段。下属阶段移至未分组，保留小任务和记录。</p>}
      </> : confirming
        ? <p className="stageDeleteWarning">{target.kind === "exam"
          ? "所选阶段、小任务和阶段计时记录将永久删除。考试和大阶段保留，关联的普通任务将变为独立任务。"
          : "所选阶段、小任务和阶段备注将永久删除。大阶段和来源任务保留。"}</p>
        : <label className="stageDeleteAll">{checkbox(stages)}全选<span>共 {stages.length} 个阶段</span></label>}
      {sections.map((group) => {
        const rows = visible.filter((stage) => stage.poolGroupId === group.id);
        if (!rows.length) return null;
        return <section key={group.id ?? ""}>
          {!deletingGroup && groups.length > 0 && (confirming ? <h3>{group.title}</h3> :
            <label className="stageDeleteGroup">{checkbox(rows)}<strong>{group.title}</strong><span>{rows.filter((stage) => selected.has(stage.id)).length} / {rows.length}</span></label>)}
          {rows.map((stage) => {
            const details = <><strong>{stage.title}{stage.hidden && "（已归档）"}</strong><span>{stage.steps} 个小任务</span></>;
            return confirming ? <div key={stage.id}>{details}</div> :
              <label key={stage.id}>{checkbox([stage])}{details}</label>;
          })}
        </section>;
      })}
    </div>
    <footer>
      <span role="status">{count} 个阶段 · {steps} 个小任务</span>
      {confirming ? <>
        <button type="button" className="stageDeleteConfirm" disabled={!!conflict || (!deletingGroup && !count)} onClick={() => {
          onDelete(target, selection.map((stage) => stage.id), deletingGroup && { id: deletingGroup.id, deleteContents });
          onClose();
        }}>{deleteContents ? "确认删除" : "仅解散"}</button>
        <button type="button" className="softButton" onClick={deletingGroup ? onClose : () => setConfirming(false)}>{deletingGroup ? "取消" : "返回修改"}</button>
      </> : <>
        <button type="button" className="textButton" onClick={onClose}>取消</button>
        <button type="button" className="primaryButton" disabled={!count} onClick={() => setConfirming(true)}>核对所选</button>
      </>}
    </footer>
  </dialog>;
}
