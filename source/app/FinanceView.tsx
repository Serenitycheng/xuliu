"use client";

import { useAppearance } from "./BackgroundAppearance";
import { dialogTrigger, WorkspaceDialog } from "./WorkspaceDialog";
import { useId, useMemo, useRef, useState } from "react";
import {
  budgetInputToCents,
  centsToYuanInput,
  expenseByCategory,
  incomeByCategory,
  financeCsv,
  financeSummary,
  formatCny,
  formatSignedCny,
  isValidLocalDate,
  isValidLocalTime,
  localDateKey,
  localTimeKey,
  monthKey,
  parseStoredValueTopup,
  storedValuePaidCents,
  yuanToCents,
  defaultExpenseCategories,
  defaultIncomeCategories,
  type FinanceEntry,
  type FinanceEntryType,
  type FinanceState,
  type StoredValueAccount,
} from "@/lib/finance";
import { categoryGlyphs, merchantFromEntry, paymentAmountKey, transactionCategoryKey } from "@/lib/finance-categories";
import { mergeWeChatBillEntries, readWeChatBillFile, recategorizeWeChatMonth, type WeChatBillImport } from "@/lib/wechat-bill-import";
import { FinanceCategorySection, FinanceDistribution } from "./FinanceBreakdown";
import { StoredValueEditor, StoredValuePanel } from "./StoredValuePanel";
import "./finance-enhancements.css";

type FinanceViewProps = {
  finance: FinanceState;
  readOnly: boolean;
  projectOptions: string[];
  onChange: (updater: (current: FinanceState) => FinanceState) => void;
  getWorkspaceBytes: () => number;
};

type EditorState = {
  mode: "create" | "edit";
  entry: FinanceEntry;
};

const uid = () => typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2, 12);

function blankEntry(type: FinanceEntryType): FinanceEntry {
  const now = new Date().toISOString();
  return {
    id: uid(),
    type,
    amountCents: 0,
    category: type === "income" ? "其他收入" : type === "topup" ? "储值充值" : "餐饮",
    date: localDateKey(),
    time: localTimeKey(),
    note: "",
    relatedProject: "",
    createdAt: now,
    updatedAt: now,
    origin: "manual",
  };
}

function monthLabel(value: string) {
  const [year, month] = value.split("-");
  return `${year} 年 ${Number(month)} 月`;
}

function ExpenseProfile({ entries, days, categories }: {
  entries: FinanceEntry[];
  days: number;
  categories: ReturnType<typeof expenseByCategory>;
}) {
  const daily = Array<number>(days).fill(0);
  for (const entry of entries) {
    if (entry.type === "expense") daily[Number(entry.date.slice(-2)) - 1] += entry.amountCents;
  }
  const peak = Math.max(...daily);
  if (!peak) return null;
  // A single active day has no trend yet. Show the biggest category instead.
  if (daily.filter(value => value > 0).length === 1 && categories.length) {
    const { category, amountCents } = categories[0];
    const ratio = amountCents / peak;
    return <figure className="expenseProfile expenseShare">
      <div aria-hidden="true"><i style={{ width: `${ratio * 100}%` }} /></div>
      <figcaption>{category} · 占支出 {Math.round(ratio * 100)}%</figcaption>
    </figure>;
  }
  const day = daily.indexOf(peak) + 1;
  const label = `单日最高支出为 ${day} 日的 ${formatCny(peak)}`;
  return <figure className="expenseProfile">
    <div role="img" aria-label={`按日支出，${label}`}>{daily.map((value, index) =>
      <span key={index} title={`${index + 1} 日 · ${formatCny(value)}`}>
        <i data-peak={value === peak} style={{ height: `${value / peak * 100}%` }} />
      </span>
    )}</div>
    <figcaption>{day} 日最高 · {formatCny(peak)}</figcaption>
  </figure>;
}

function dayLabel(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" });
}

function calendarAmount(cents: number) {
  const yuan = Math.abs(cents) / 100;
  const amount = yuan >= 1000 ? `${Number((yuan / 1000).toFixed(1))}k` : String(Number(yuan.toFixed(2)));
  const sign = cents < 0 ? "−" : cents > 0 ? "+" : "";
  return `${sign}${amount}`;
}

function netAmountClass(cents: number) {
  return cents < 0 ? "expenseText" : cents > 0 ? "incomeText" : undefined;
}

export default function FinanceView({ finance, readOnly, projectOptions, onChange, getWorkspaceBytes }: FinanceViewProps) {
  const wechatFileInput = useRef<HTMLInputElement>(null);
  const storedValuePanel = useRef<HTMLDetailsElement>(null);
  const statisticsId = useId();
  const [statisticsOpen, setStatisticsOpen] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState(monthKey());
  const [selectedDay, setSelectedDay] = useState<string | null>(localDateKey());
  const [typeFilter, setTypeFilter] = useState<"all" | FinanceEntryType>("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [accountEditor, setAccountEditor] = useState<StoredValueAccount | null>(null);
  const [amountInput, setAmountInput] = useState("");
  const [bonusInput, setBonusInput] = useState("");
  const [pendingDelete, setPendingDelete] = useState<FinanceEntry | null>(null);
  const [pendingRecategorize, setPendingRecategorize] = useState<{ month: string; count: number } | null>(null);
  const [formError, setFormError] = useState("");
  const [budgetError, setBudgetError] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const [importNotice, setImportNotice] = useState("");
  const [pendingImport, setPendingImport] = useState<{ fileName: string; result: WeChatBillImport; added: number; duplicates: number; recategorized: number; projectedBytes: number; previewEntries: FinanceEntry[] } | null>(null);
  const [reclassifyDuplicates, setReclassifyDuplicates] = useState(false);

  const { finish } = useAppearance();
  const monthEntries = useMemo(
    () => finance.entries.filter((entry) => entry.date.startsWith(selectedMonth)),
    [finance.entries, selectedMonth],
  );
  const summary = useMemo(() => financeSummary(finance.entries, selectedMonth), [finance.entries, selectedMonth]);
  const categoryTotals = useMemo(() => expenseByCategory(finance.entries, selectedMonth), [finance.entries, selectedMonth]);
  const incomeTotals = useMemo(() => incomeByCategory(finance.entries, selectedMonth), [finance.entries, selectedMonth]);
  const accounts = finance.storedValueAccounts ?? [];
  const currentBudget = finance.budgets[selectedMonth] ?? { totalCents: 0, categoryCents: {} };
  const budgetRate = currentBudget.totalCents ? Math.round(summary.expenseCents / currentBudget.totalCents * 100) : 0;
  const allCategories = [...new Set([...finance.expenseCategories, ...finance.incomeCategories, ...monthEntries.map((entry) => entry.category)])];
  const categoryChoices = editor ? editor.entry.type === "income" ? [...new Set([...defaultIncomeCategories, ...finance.incomeCategories])] : [...new Set([...defaultExpenseCategories, ...finance.expenseCategories])] : [];
  const filteredEntries = monthEntries
    .filter((entry) => typeFilter === "all" || entry.type === typeFilter)
    .filter((entry) => categoryFilter === "all" || entry.category === categoryFilter)
    .filter((entry) => !query.trim() || [entry.note, entry.purpose, entry.category, entry.relatedProject, accounts.find((account) => account.id === entry.storedValueAccountId)?.name].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time) || b.updatedAt.localeCompare(a.updatedAt));
  const entriesByDay = filteredEntries.reduce<Record<string, FinanceEntry[]>>((groups, entry) => {
    (groups[entry.date] ??= []).push(entry);
    return groups;
  }, {});
  const [calendarYear, calendarMonth] = selectedMonth.split("-").map(Number);
  const calendarStart = (new Date(calendarYear, calendarMonth - 1, 1).getDay() + 6) % 7;
  const calendarDays = new Date(calendarYear, calendarMonth, 0).getDate();
  const activeDay = selectedDay?.startsWith(selectedMonth) ? selectedDay : selectedMonth === monthKey() ? localDateKey() : null;
  const activeDayEntries = activeDay ? entriesByDay[activeDay] || [] : [];
  const activeDaySummary = activeDay ? financeSummary(activeDayEntries, activeDay) : { expenseCents: 0, incomeCents: 0, netCents: 0 };
  const reclassifiableCount = useMemo(() => recategorizeWeChatMonth(finance, selectedMonth).changed, [finance, selectedMonth]);

  const openCreate = (type: FinanceEntryType, date = localDateKey(), storedValueAccountId?: string) => {
    const entry = { ...blankEntry(type), date, ...(storedValueAccountId ? { storedValueAccountId } : {}) };
    setEditor({ mode: "create", entry });
    setAmountInput("");
    setBonusInput("");
    setFormError("");
  };

  const openEdit = (entry: FinanceEntry) => {
    setEditor({ mode: "edit", entry: { ...entry } });
    setAmountInput(centsToYuanInput(entry.type === "topup" ? storedValuePaidCents(entry) : entry.amountCents));
    setBonusInput(centsToYuanInput(entry.bonusCents ?? 0));
    setFormError("");
  };

  const patchEditor = (patch: Partial<FinanceEntry>) => {
    setEditor((current) => current ? { ...current, entry: { ...current.entry, ...patch } } : current);
  };

  const changeEntryType = (type: FinanceEntryType) => {
    if (!editor || editor.entry.type === type) return;
    if (type !== "topup") setBonusInput("");
    patchEditor({ type, category: type === "topup" ? "储值充值" : type === "income" ? finance.incomeCategories[0] || "其他收入" : finance.expenseCategories[0] || "其他", storedValueAccountId: type === "income" ? undefined : editor.entry.storedValueAccountId || (type === "topup" ? accounts[0]?.id : undefined) });
  };

  const newAccount = () => {
    if (readOnly || accounts.length >= 100) return;
    setAccountEditor({ id: uid(), name: "", openingBalanceCents: 0 });
  };
  const saveAccount = (account: StoredValueAccount) => {
    if (readOnly) return;
    onChange((current) => {
      const previous = current.storedValueAccounts ?? [];
      return { ...current, storedValueAccounts: previous.some((item) => item.id === account.id) ? previous.map((item) => item.id === account.id ? account : item) : [...previous, account] };
    });
    if (editor?.entry.type !== "income") patchEditor({ storedValueAccountId: account.id });
    setAccountEditor(null);
  };

  const saveEntry = () => {
    if (!editor || readOnly) return;
    const topup = editor.entry.type === "topup" ? parseStoredValueTopup(amountInput, bonusInput) : null;
    const amountCents = editor.entry.type === "topup" ? topup?.amountCents : yuanToCents(amountInput);
    if (!amountCents) {
      setFormError(editor.entry.type === "topup" ? "实付和赠送应为有效金额，合计须大于 0" : "请输入大于 0 的金额");
      return;
    }
    const category = editor.entry.type === "topup" ? "储值充值" : editor.entry.category.trim();
    const purpose = editor.entry.purpose?.trim() || "";
    if (!category) {
      setFormError("请填写分类");
      return;
    }
    if (purpose.length > 80) {
      setFormError("识别用途不能超过 80 字");
      return;
    }
    if (!isValidLocalDate(editor.entry.date)) {
      setFormError("请选择有效日期");
      return;
    }
    if (!isValidLocalTime(editor.entry.time)) {
      setFormError("请选择有效时间");
      return;
    }
    if ((editor.entry.type === "topup" && !editor.entry.storedValueAccountId) || (editor.entry.storedValueAccountId && !accounts.some((account) => account.id === editor.entry.storedValueAccountId))) {
      setFormError("请选择储值项目，或先新建一个");
      return;
    }
    const original = finance.entries.find((entry) => entry.id === editor.entry.id);
    const merchant = editor.entry.origin === "wechat" ? merchantFromEntry(editor.entry.note, editor.entry.merchant).slice(0, 200) : "";
    const learnMerchant = Boolean(original && merchant && original.category !== category && merchant !== "微信支付");
    const learnPayment = Boolean(original && merchant && (original.category !== category || (original.purpose || "") !== purpose) && merchant !== "微信支付");
    const nextEntry: FinanceEntry = { ...editor.entry, amountCents, category, purpose: purpose || undefined, updatedAt: new Date().toISOString(), ...(merchant ? { merchant } : {}) };
    if (topup?.bonusCents) nextEntry.bonusCents = topup.bonusCents;
    else delete nextEntry.bonusCents;
    if (nextEntry.type === "income") delete nextEntry.storedValueAccountId;
    onChange((current) => {
      const exists = current.entries.some((entry) => entry.id === nextEntry.id);
      const categoryKey = nextEntry.type === "income" ? "incomeCategories" : "expenseCategories";
      return {
        ...current,
        entries: exists ? current.entries.map((entry) => entry.id === nextEntry.id ? nextEntry : entry) : [nextEntry, ...current.entries],
        ...(nextEntry.type === "topup" ? {} : { [categoryKey]: [...new Set([...current[categoryKey], category])] }),
        merchantCategories: learnMerchant && nextEntry.type !== "topup" ? { ...current.merchantCategories, [transactionCategoryKey(nextEntry.type, merchant, original?.note || nextEntry.note)]: category, [transactionCategoryKey(nextEntry.type, merchant, nextEntry.note)]: category } : current.merchantCategories,
        paymentRules: learnPayment && nextEntry.type !== "topup" ? { ...current.paymentRules, [paymentAmountKey(nextEntry.type, merchant, amountCents)]: { category, purpose } } : current.paymentRules,
      };
    });
    if (editor.mode === "create") {
      setSelectedMonth(nextEntry.date.slice(0, 7));
      setSelectedDay(nextEntry.date);
      setTypeFilter("all");
      setCategoryFilter("all");
      setQuery("");
    }
    setEditor(null);
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    onChange((current) => ({ ...current, entries: current.entries.filter((entry) => entry.id !== pendingDelete.id) }));
    setPendingDelete(null);
  };

  const confirmRecategorize = () => {
    if (!pendingRecategorize || readOnly) return;
    const { month } = pendingRecategorize;
    onChange((current) => recategorizeWeChatMonth(current, month).finance);
    setPendingRecategorize(null);
    setImportNotice(`已重新识别 ${monthLabel(month)}的微信账单分类，正在自动保存。`);
  };

  const updateBudget = (patch: { totalCents?: number; category?: string; categoryCents?: number }) => {
    onChange((current) => {
      const previous = current.budgets[selectedMonth] ?? { totalCents: 0, categoryCents: {} };
      const next = {
        totalCents: patch.totalCents ?? previous.totalCents,
        categoryCents: patch.category ? { ...previous.categoryCents, [patch.category]: patch.categoryCents ?? 0 } : previous.categoryCents,
      };
      return { ...current, budgets: { ...current.budgets, [selectedMonth]: next } };
    });
  };

  const commitBudget = (input: HTMLInputElement, previousCents: number, patch: { category?: string }) => {
    const parsed = budgetInputToCents(input.value);
    if (parsed === null) {
      input.value = previousCents ? centsToYuanInput(previousCents) : "";
      setBudgetError("预算请输入大于 0、最多两位小数的金额；留空可清除预算。");
      return;
    }
    setBudgetError("");
    if (patch.category) updateBudget({ category: patch.category, categoryCents: parsed });
    else updateBudget({ totalCents: parsed });
  };

  const exportLedger = () => {
    const blob = new Blob([financeCsv(filteredEntries, accounts)], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `序流记账-${selectedMonth}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const chooseWeChatBill = async (file: File | undefined) => {
    if (!file || readOnly) return;
    setImportBusy(true);
    setImportError("");
    setImportNotice("");
    try {
      const result = await readWeChatBillFile(file);
      const merged = mergeWeChatBillEntries(finance, result.entries);
      const recategorized = mergeWeChatBillEntries(finance, result.entries, { updateExistingCategories: true }).recategorized;
      const addedEntries = merged.finance.entries.slice(0, merged.added);
      const projectedBytes = getWorkspaceBytes() + new Blob([JSON.stringify(addedEntries)]).size + 4_000;
      setPendingImport({ fileName: file.name, result, added: merged.added, duplicates: merged.duplicates, recategorized, projectedBytes, previewEntries: addedEntries.slice(0, 5) });
      setReclassifyDuplicates(false);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "账单读取失败，请检查文件格式后重试。");
    } finally {
      setImportBusy(false);
    }
  };

  const confirmWeChatImport = () => {
    if (!pendingImport || readOnly) return;
    const updated = reclassifyDuplicates ? mergeWeChatBillEntries(finance, pendingImport.result.entries, { updateExistingCategories: true }).recategorized : 0;
    if (!pendingImport.added && !updated) return;
    if (pendingImport.projectedBytes > 1_900_000) {
      setImportError("导入后会超过当前空间的云端保存容量，请换用较短日期范围的账单。");
      return;
    }
    const { added, result } = pendingImport;
    onChange((current) => mergeWeChatBillEntries(current, result.entries, { updateExistingCategories: reclassifyDuplicates }).finance);
    const latestDate = result.entries.reduce((latest, entry) => entry.date > latest ? entry.date : latest, "");
    if (latestDate) setSelectedMonth(latestDate.slice(0, 7));
    setTypeFilter("all");
    setCategoryFilter("all");
    setQuery("");
    setPendingImport(null);
    setImportNotice(`已添加 ${added} 笔${updated ? `，更新 ${updated} 笔分类` : ""}，正在自动保存。`);
  };

  const renderEntry = (entry: FinanceEntry, showDate = false) => <article className="ledgerRow" key={entry.id}>
    <span className={`ledgerType ${entry.type}`}>{entry.type === "topup" ? "储" : categoryGlyphs[entry.category] || (entry.type === "income" ? "收" : "记")}</span>
    <div className="ledgerMain"><strong>{entry.purpose || entry.note || entry.category}</strong><span>{showDate ? `${entry.date} · ` : ""}{entry.category}{entry.storedValueAccountId ? ` · ${accounts.find((account) => account.id === entry.storedValueAccountId)?.name || "储值"}${entry.type === "expense" ? "支付" : ""}` : ""}{entry.purpose && entry.note ? ` · ${entry.note}` : ""}{entry.relatedProject ? ` · ${entry.relatedProject}` : ""}{entry.origin === "wechat" ? " · 微信" : ""}</span>{entry.type === "topup" && <small className="storedValueSplit">实付 {formatCny(storedValuePaidCents(entry))} · 赠送 {formatCny(entry.bonusCents ?? 0)}</small>}</div>
    <time>{entry.time}</time>
    <b className={entry.type === "income" ? "incomeText" : entry.type === "topup" ? "storedValueText" : "expenseText"}>{entry.type === "income" ? "+" : entry.type === "expense" ? "−" : ""}{formatCny(entry.amountCents)}</b>
    {!readOnly && <div className="ledgerActions"><button {...dialogTrigger} onClick={() => openEdit(entry)} aria-label={`编辑${entry.note || entry.category}`}>编辑</button><button className="dangerText" {...dialogTrigger} onClick={() => setPendingDelete(entry)} aria-label={`删除${entry.note || entry.category}`}>删除</button></div>}
  </article>;

  return <div className="page financePage">
    <div className="pageHead financeHead">
      <div><h1>记账</h1></div>
      <div className="financeHeadActions">
        <label className="monthPicker"><span>查看月份</span><input type="month" value={selectedMonth} onChange={(event) => { setSelectedMonth(event.target.value || monthKey()); setSelectedDay(null); }} /></label>
        {!readOnly && <><input ref={wechatFileInput} className="financeFileInput" type="file" accept=".xlsx,.csv" aria-label="选择微信账单文件" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; void chooseWeChatBill(file); }} /><button className="softButton" disabled={importBusy} onClick={() => wechatFileInput.current?.click()}>{importBusy ? "正在读取账单…" : "导入微信账单"}</button></>}
        {!readOnly && <button className="softButton expenseAction" {...dialogTrigger} onClick={() => openCreate("expense")}>− 记支出</button>}
        {!readOnly && <button className="primaryButton" {...dialogTrigger} onClick={() => openCreate("income")}>＋ 记收入</button>}
        <button className="softButton" onClick={() => { if (storedValuePanel.current) { storedValuePanel.current.open = true; storedValuePanel.current.scrollIntoView({ behavior: "smooth", block: "start" }); } }}>储值</button>
      </div>
    </div>
    {importError && <p className="financeImportMessage error" role="alert">{importError}</p>}
    {importNotice && <p className="financeImportMessage" role="status">{importNotice}</p>}

    <section className="panel financeOverview" aria-label={`${monthLabel(selectedMonth)}收支概览`}>
      <div className="financeOverviewPrimary"><span>{monthLabel(selectedMonth)} · 总支出</span><strong className="expenseText">{formatCny(summary.expenseCents)}</strong><small>{monthEntries.filter((entry) => entry.type === "expense").length} 笔支出</small></div>
      {finish === "air" && <ExpenseProfile entries={monthEntries} days={calendarDays} categories={categoryTotals} />}
      <div className="financeOverviewSecondary"><div><span>总收入</span><b className="incomeText">{formatCny(summary.incomeCents)}</b></div><div><span>结余</span><b>{formatSignedCny(summary.netCents)}</b></div></div>
      <div className="financeOverviewActions"><button type="button" className="financeStatsToggle" aria-expanded={statisticsOpen} aria-controls={statisticsId} onClick={() => setStatisticsOpen((value) => !value)}>{statisticsOpen ? "收起统计详情" : "查看统计详情"}<span aria-hidden="true">⌄</span></button></div>
    </section>

    <div className="financeDetails" id={statisticsId} role="region" aria-label="统计详情" hidden={!statisticsOpen}>
    <div className="financeInsightGrid financeDistributionGrid">
      <FinanceDistribution label="支出分类饼图" totals={categoryTotals} />
      <FinanceDistribution label="收入分类饼图" totals={incomeTotals} />
    </div>

    <details className="panel budgetPanel financeBudgetDetails">
      <summary className="financeBudgetSummary"><h2>月度预算</h2><div><span className="countChip">{budgetRate}%</span><i aria-hidden="true">⌄</i></div></summary>
      <div className="totalBudgetRow">
        <label><span>本月总预算</span><div><b>¥</b><input key={`total-${selectedMonth}-${currentBudget.totalCents}`} disabled={readOnly} inputMode="decimal" defaultValue={currentBudget.totalCents ? centsToYuanInput(currentBudget.totalCents) : ""} placeholder="例如 3000" onBlur={(event) => commitBudget(event.currentTarget, currentBudget.totalCents, {})} /></div></label>
        <div className="budgetTrack"><i><b style={{ width: `${Math.min(100, budgetRate)}%` }} /></i><span>{currentBudget.totalCents ? `${formatCny(summary.expenseCents)} / ${formatCny(currentBudget.totalCents)}` : "设置预算后显示进度"}</span></div>
      </div>
      {budgetError && <p className="financeFormError" role="alert">{budgetError}</p>}
      <div className="categoryBudgetGrid">{finance.expenseCategories.map((category) => {
        const spent = categoryTotals.find((item) => item.category === category)?.amountCents ?? 0;
        const budget = currentBudget.categoryCents[category] ?? 0;
        const rate = budget ? Math.round(spent / budget * 100) : 0;
        return <label key={category}><span>{category}<small>{spent ? `已用 ${formatCny(spent)}` : "暂无支出"}</small></span><div><b>¥</b><input key={`${selectedMonth}-${category}-${budget}`} disabled={readOnly} inputMode="decimal" defaultValue={budget ? centsToYuanInput(budget) : ""} placeholder="分类预算" onBlur={(event) => commitBudget(event.currentTarget, budget, { category })} /></div>{budget > 0 && <i><b style={{ width: `${Math.min(100, rate)}%` }} /></i>}</label>;
      })}</div>
    </details>

    </div>

    <FinanceCategorySection type="expense" totals={categoryTotals} entries={monthEntries} renderEntry={renderEntry} />
    <FinanceCategorySection type="income" totals={incomeTotals} entries={monthEntries} renderEntry={renderEntry} />

    <StoredValuePanel accounts={accounts} entries={finance.entries} month={selectedMonth} readOnly={readOnly} panelRef={storedValuePanel} onCreate={newAccount} onEdit={setAccountEditor} onRecord={(type, accountId) => openCreate(type, localDateKey(), accountId)} renderEntry={renderEntry} />

    <section className="panel ledgerPanel">
      <div className="ledgerToolbar">
        <div><h2>每日收支</h2></div>
        {!readOnly && reclassifiableCount > 0 && <button className="softButton" onClick={() => setPendingRecategorize({ month: selectedMonth, count: reclassifiableCount })}>更新本月微信识别 · {reclassifiableCount} 笔</button>}
      </div>
      <details className="ledgerTools"><summary>搜索、筛选与导出 <span>⌄</span></summary><div className="ledgerFilters">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索备注、分类或项目" />
        <select aria-label="记录类型" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as "all" | FinanceEntryType)}><option value="all">全部类型</option><option value="expense">支出</option><option value="income">收入</option><option value="topup">储值充值</option></select>
        <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}><option value="all">全部分类</option>{allCategories.map((category) => <option key={category}>{category}</option>)}</select>
        <button className="softButton" onClick={exportLedger}>导出</button>
      </div></details>
      <div className="financeCalendar" aria-label={`${monthLabel(selectedMonth)}每日收支日历`}>
        <div className="financeCalendarWeekdays">{["一", "二", "三", "四", "五", "六", "日"].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="financeCalendarGrid">{Array.from({ length: calendarStart }, (_, index) => <span className="financeCalendarBlank" key={`blank-${index}`} />)}
          {Array.from({ length: calendarDays }, (_, index) => {
            const day = `${selectedMonth}-${String(index + 1).padStart(2, "0")}`;
            const entries = entriesByDay[day] || [];
            const { expenseCents, incomeCents, netCents } = financeSummary(entries, day);
            const topup = entries.reduce((sum, entry) => sum + (entry.type === "topup" ? entry.amountCents : 0), 0);
            const hasCashFlow = expenseCents > 0 || incomeCents > 0;
            return <button key={day} type="button" className={activeDay === day ? "active" : ""} aria-pressed={activeDay === day} aria-label={`${dayLabel(day)}，收入 ${formatCny(incomeCents)}，支出 ${formatCny(expenseCents)}，结余 ${formatSignedCny(netCents)}，储值充值 ${formatCny(topup)}，${entries.length} 笔记录`} onClick={() => setSelectedDay(day)}>
              <strong>{index + 1}</strong><small className={hasCashFlow ? netAmountClass(netCents) : "storedValueText"}>{hasCashFlow ? calendarAmount(netCents) : topup ? "储值" : ""}</small>
            </button>;
          })}</div>
        {activeDay && !readOnly && <div className="financeCalendarActions"><span>为 {dayLabel(activeDay)} 记账</span><button type="button" className="primaryButton" {...dialogTrigger} onClick={() => openCreate("expense", activeDay)}>＋ 记一笔</button></div>}
      </div>
      {activeDay && <div className="financeSelectedDay"><div className="financeSelectedDayHead"><div><strong>{dayLabel(activeDay)}</strong><span>{activeDayEntries.length} 笔记录</span></div><div><span>支出 <b className="expenseText">{formatCny(activeDaySummary.expenseCents)}</b></span><span>收入 <b className="incomeText">{formatCny(activeDaySummary.incomeCents)}</b></span><span>结余 <b className={netAmountClass(activeDaySummary.netCents)}>{formatSignedCny(activeDaySummary.netCents)}</b></span></div></div>
        {activeDayEntries.length ? <div className="financeSelectedDayEntries">{activeDayEntries.map((entry) => renderEntry(entry))}</div> : <div className="financeEmpty financeSelectedDayEmpty">这一天没有符合条件的收支记录。</div>}
      </div>}

    </section>

    {pendingRecategorize && <WorkspaceDialog finance confirmation labelledBy="finance-recategorize-title" onClose={() => setPendingRecategorize(null)}><section className="financeModal compact">
      <div className="financeModalHead"><div><h2 id="finance-recategorize-title">更新本月账单识别？</h2></div></div>
      <p className="deleteDescription">按已修改账单和新的识别规则更新 {pendingRecategorize.count} 笔微信记录的用途或分类。金额、日期和原备注保持不变。</p>
      <div className="financeModalActions"><button className="softButton" onClick={() => setPendingRecategorize(null)}>取消</button><button className="primaryButton" onClick={confirmRecategorize}>确认更新</button></div>
    </section></WorkspaceDialog>}

    {pendingImport && <WorkspaceDialog finance labelledBy="finance-import-title" onClose={() => setPendingImport(null)}><section className="financeModal financeImportModal">
      <div className="financeModalHead"><div><h2 id="finance-import-title">确认导入微信账单</h2></div><button aria-label="关闭" onClick={() => setPendingImport(null)}>×</button></div>
      <p className="financeImportIntro">{pendingImport.fileName}</p>
      <div className="financeImportStats"><div><strong>{pendingImport.added}</strong><span>待新增</span></div><div><strong>{pendingImport.duplicates + pendingImport.result.skippedDuplicate}</strong><span>重复跳过</span></div><div><strong>{pendingImport.result.skippedNeutral}</strong><span>非收支</span></div><div><strong>{pendingImport.result.skippedUnsuccessful + pendingImport.result.skippedInvalid}</strong><span>失败或无效</span></div></div>

      {pendingImport.recategorized > 0 && <label className="financeImportReclassify"><input type="checkbox" checked={reclassifyDuplicates} onChange={(event) => setReclassifyDuplicates(event.target.checked)} /><span>同时更新已导入记录的分类（{pendingImport.recategorized} 笔）<small>会覆盖这些记录此前手动选择的分类，不修改金额和备注。</small></span></label>}
      {pendingImport.added > 0 && <div className="financeImportPreview"><strong>记录预览</strong>{pendingImport.previewEntries.map((entry) => <div key={entry.id}><span>{entry.date} · {entry.category} · {entry.note}</span><b className={entry.type === "income" ? "incomeText" : "expenseText"}>{entry.type === "income" ? "+" : "−"}{formatCny(entry.amountCents)}</b></div>)}</div>}
      {!pendingImport.added && <p className="financeImportHint">没有需要新增的收支记录。{pendingImport.recategorized ? "可勾选上方选项更新旧分类。" : ""}</p>}
      {pendingImport.projectedBytes > 1_900_000 && <p className="financeFormError" role="alert">导入后会超过当前空间的云端保存容量，请换用较短日期范围的账单。</p>}
      <div className="financeModalActions"><button className="softButton" onClick={() => setPendingImport(null)}>取消</button><button className="primaryButton" disabled={(!pendingImport.added && !(reclassifyDuplicates && pendingImport.recategorized)) || pendingImport.projectedBytes > 1_900_000} onClick={confirmWeChatImport}>确认{pendingImport.added ? `导入 ${pendingImport.added} 笔` : `更新 ${pendingImport.recategorized} 笔`}</button></div>
    </section></WorkspaceDialog>}

    {editor && <WorkspaceDialog finance labelledBy="finance-editor-title" onClose={() => setEditor(null)}><section className="financeModal" onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement && event.target.type === "text") { event.preventDefault(); saveEntry(); } }}>
      <div className="financeModalHead"><div><h2 id="finance-editor-title">{editor.mode === "edit" ? "编辑记录" : editor.entry.type === "income" ? "记录一笔收入" : editor.entry.type === "topup" ? "记录储值充值" : "记录一笔支出"}</h2></div><button aria-label="关闭" onClick={() => setEditor(null)}>×</button></div>
      <div className="entryTypeSwitch">{([{ type: "expense", label: "支出" }, { type: "income", label: "收入" }, { type: "topup", label: "储值" }] as const).map(({ type, label }) => <button key={type} type="button" className={editor.entry.type === type ? `active ${type}` : ""} aria-pressed={editor.entry.type === type} onClick={() => changeEntryType(type)}>{label}</button>)}</div>
      <div className={editor.entry.type === "topup" ? "storedValueAmountFields" : undefined}><label className="amountField"><span>{editor.entry.type === "topup" ? "实付金额" : "金额"}</span><div><b>¥</b><input data-initial-focus inputMode="decimal" aria-label={editor.entry.type === "topup" ? "实付金额" : "金额"} value={amountInput} placeholder="0.00" onChange={(event) => setAmountInput(event.target.value)} /></div></label>{editor.entry.type === "topup" && <label className="amountField"><span>赠送金额</span><div><b>¥</b><input inputMode="decimal" aria-label="赠送金额" value={bonusInput} placeholder="0.00" onChange={(event) => setBonusInput(event.target.value)} /></div></label>}</div>
      {editor.entry.type === "topup" && <p className="storedValueCredit">到账余额 <strong>{formatCny(parseStoredValueTopup(amountInput, bonusInput)?.amountCents ?? 0)}</strong></p>}
      {editor.entry.type !== "topup" && <div className="financeCategorySection"><span>分类</span><div className="financeCategoryChoices" role="group" aria-label="选择分类">{categoryChoices.map((category) => <button key={category} type="button" className={editor.entry.category === category ? "active" : ""} aria-pressed={editor.entry.category === category} onClick={() => patchEditor({ category })}><i>{categoryGlyphs[category] || "记"}</i>{category}</button>)}</div><label>自定义分类<input value={editor.entry.category} maxLength={40} onChange={(event) => patchEditor({ category: event.target.value })} placeholder="输入或点选上方分类" /></label></div>}
      {editor.entry.type !== "income" && <div className="financePaymentField"><label><span>{editor.entry.type === "topup" ? "储值项目" : "付款方式"}</span><select aria-label={editor.entry.type === "topup" ? "储值项目" : "付款方式"} value={editor.entry.storedValueAccountId || ""} onChange={(event) => { patchEditor({ storedValueAccountId: event.target.value || undefined }); setFormError(""); }}><option value="">{editor.entry.type === "topup" ? "请选择储值项目" : "直接支付"}</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label><button type="button" className="softButton" disabled={accounts.length >= 100} onClick={newAccount}>新建储值项目</button>{editor.entry.type === "topup" && <small>充值只增加储值余额，不计入本月消费。</small>}</div>}
      <div className="financeFormGrid">
        <label><span>日期</span><input type="date" value={editor.entry.date} onChange={(event) => patchEditor({ date: event.target.value })} /></label>
        <label><span>时间</span><input type="time" value={editor.entry.time} onChange={(event) => patchEditor({ time: event.target.value })} /></label>
        <label className="wide"><span>备注</span><input value={editor.entry.note} maxLength={500} placeholder="备注" onChange={(event) => patchEditor({ note: event.target.value })} /></label>
        {editor.entry.origin === "wechat" && <label className="wide"><span>这笔付款是什么（可选）</span><input value={editor.entry.purpose || ""} maxLength={80} placeholder="例如：微信读书续费" onChange={(event) => patchEditor({ purpose: event.target.value })} /></label>}
        <label className="wide"><span>关联项目（可选）</span><input list="finance-projects" value={editor.entry.relatedProject} maxLength={200} placeholder="课程、研究或任务" onChange={(event) => patchEditor({ relatedProject: event.target.value })} /><datalist id="finance-projects">{projectOptions.map((project) => <option key={project} value={project} />)}</datalist></label>
      </div>
      {formError && <p className="financeFormError">{formError}</p>}
      <div className="financeModalActions"><button className="softButton" onClick={() => setEditor(null)}>取消</button><button className="primaryButton" onClick={saveEntry}>保存记录</button></div>
    </section></WorkspaceDialog>}

    {accountEditor && <StoredValueEditor key={accountEditor.id} account={accountEditor} existingNames={accounts.filter((account) => account.id !== accountEditor.id).map((account) => account.name)} onSave={saveAccount} onClose={() => setAccountEditor(null)} />}

    {pendingDelete && <WorkspaceDialog finance confirmation labelledBy="finance-delete-title" onClose={() => setPendingDelete(null)}><section className="financeModal compact"><div className="financeModalHead"><div><h2 id="finance-delete-title">删除这笔记录？</h2></div></div><p className="deleteDescription">{pendingDelete.date} {pendingDelete.time} · {pendingDelete.category} · {formatCny(pendingDelete.amountCents)}。删除后会立即影响统计与预算进度。</p><div className="financeModalActions"><button className="softButton" onClick={() => setPendingDelete(null)}>取消</button><button className="dangerButton" onClick={confirmDelete}>确认删除</button></div></section></WorkspaceDialog>}
  </div>;
}
