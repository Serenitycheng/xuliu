import type { PoolImportPlan, PoolImportStage } from "./pool-import-script.ts";
import { reviewChapterKey } from "./review-chapter.ts";

export type PoolMatchChoices = Record<string, string>;
type Candidate = { id: string; title: string; groupId?: string; path: string };
export type PoolMatch = {
  key: string; label: string; group: boolean; options: Candidate[]; selected?: string; ambiguous: boolean;
};
type Draft = { stage: PoolImportStage; groupId?: string | null; path: string; key: string };

// Work on a copy. The import editor can change the destination or undo a
// match, and a preview must never write generated IDs back into the source.
export function matchPoolImport(current: PoolImportPlan, plan: PoolImportPlan, choices: PoolMatchChoices = {}) {
  const groups = (current.groups ?? []).map(({ id, title }) => ({ id: id!, title, path: title }));
  const existing = (current.groups ?? []).flatMap((group) => group.stages.map(({ id, title }): Candidate =>
    ({ id: id!, title, groupId: group.id, path: group.title + " › " + title })));
  existing.push(...current.stages.map(({ id, title }) => ({ id: id!, title, path: current.groups ? "未分组 › " + title : title })));
  const matches: PoolMatch[] = [];
  const drafts: Draft[] = [];
  const resolved: PoolImportPlan = {
    ...plan,
    stages: plan.stages.map((stage) => ({ ...stage })),
    ...(plan.groups && { groups: plan.groups.map((group) => ({ ...group, stages: group.stages.map((stage) => ({ ...stage })) })) }),
  };
  // Imported plans can contain up to 500 stages. Normalize each name once.
  const names = new Map<string, string>();
  function normalized(value: string) {
    const found = names.get(value);
    if (found !== undefined) return found;
    const name = reviewChapterKey(value);
    names.set(value, name);
    return name;
  }
  const sameName = (item: Candidate, draft: PoolImportStage) => {
    const name = normalized(item.title);
    return name === normalized(draft.title) || !!draft.previousTitle && name === normalized(draft.previousTitle);
  };
  const reservedGroups = new Set<string>();
  for (const group of resolved.groups ?? []) {
    // Keep explicit IDs and previousTitle intact for the strict conflict checks.
    const old = groups.find((item) => group.id ? item.id === group.id : sameName(item, group));
    if (old) reservedGroups.add(old.id);
  }
  const freeGroups = groups.filter((item) => !reservedGroups.has(item.id));
  resolved.groups?.forEach((group, i) => {
    const key = "group-" + i;
    const old = groups.find((item) => group.id ? item.id === group.id : sameName(item, group));
    if (!old && !group.id && !group.previousTitle && freeGroups.length) {
      if (choices[key]) {
        if (!freeGroups.some((item) => item.id === choices[key])) throw new Error("大阶段已变化，请重新预览。");
        group.id = choices[key];
      }
      matches.push({ key, group: true, label: "大阶段 · " + group.title, options: freeGroups, selected: choices[key], ambiguous: false });
    }
    // null denotes a new parent, undefined denotes an ungrouped stage.
    const groupId = group.id ?? old?.id ?? null;
    group.stages.forEach((stage, j) => drafts.push({ stage, groupId, path: group.title + " › " + stage.title, key: key + "-" + j }));
  });
  resolved.stages.forEach((stage, i) => drafts.push({ stage, key: "stage-" + i, path: resolved.groups ? "未分组 › " + stage.title : stage.title }));

  // Claim IDs and sibling titles first, before looking for moves. A flat
  // legacy list leaves its original parent intact, including after a rename.
  const reserved = new Set(drafts.flatMap(({ stage }) => stage.id ? [stage.id] : []));
  const unmatched = drafts.filter(({ stage, groupId }) => {
    if (stage.id) return false;
    const siblings = existing.filter((item) => (!plan.groups || item.groupId === groupId) && sameName(item, stage));
    if (siblings.length !== 1) return true;
    reserved.add(siblings[0].id);
    return false;
  });
  const free = existing.filter((item) => !reserved.has(item.id));
  const manualIds = new Set(unmatched.map(({ key }) => choices[key]).filter(Boolean));
  const possible = unmatched.map(({ stage, key }) => {
    if (Object.hasOwn(choices, key)) return [];
    return free.filter((item) => !manualIds.has(item.id) && sameName(item, stage));
  });
  const claims = new Map<string, number>();
  for (const items of possible) for (const { id } of items) claims.set(id, (claims.get(id) ?? 0) + 1);
  unmatched.forEach(({ stage, path, key }, i) => {
    const candidates = possible[i];
    const automatic = candidates.length === 1 && claims.get(candidates[0].id) === 1 ? candidates[0] : undefined;
    const selected = choices[key] || automatic?.id;
    if (selected) {
      if (!free.some((item) => item.id === selected)) throw new Error("阶段已变化，请重新预览。");
      stage.id = selected;
    }
    if (!free.length || (stage.legacyCode || stage.legacyNumber || stage.legacyTitle) && !candidates.length) return;
    const ambiguous = candidates.length > 0 && !automatic;
    matches.push({ key, group: false, label: path, options: free, selected, ambiguous });
  });
  return { plan: resolved, matches, unresolved: matches.some((match) => match.ambiguous) };
}
