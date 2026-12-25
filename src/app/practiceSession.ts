import type { PracticeView } from "../components/PracticeScreen"
import type { Lang } from "../i18n/text"
import type { LangProgress } from "../progress/learning"
import type { PracticeItem } from "./practiceItem"
import type { SheetResult } from "./practiceSheet"
import type { Route } from "./routes"
import { RUN_SIZE } from "./selection"
import type { BankState } from "./useBank"

/** Today's five in progress. `index === items.length` means finished. */
export type Run = {
  day: string
  id: number
  lang: Lang
  restored?: boolean
  skippedIds?: string[]
  items: PracticeItem[]
  index: number
  results: (SheetResult | { passed: true } | undefined)[]
  /** Progress when the bundle started; the summary shows what changed. */
  before: LangProgress
}

/** One mark (or one linked document) practised open-endedly. */
export type Single = {
  /** Null after leaving practice. Keep the item for avoidance and language changes. */
  key: string | null
  seq: number
  skippedIds?: string[]
  item: PracticeItem | null
}

/** A single sheet keeps its address for matching the document and mark. */
export function practiceTarget(route: Route) {
  if (route.name !== "practice") return null
  return route.doc || route.mark ? route : "run"
}

export function singleKey(lang: Lang, route: Extract<Route, { name: "practice" }>) {
  return `${lang}|${route.doc ?? ""}|${route.mark ?? ""}`
}

export function practiceView(
  route: Route,
  bank: BankState,
  run: Run | null,
  single: Single | null,
  lang: Lang,
  focusEditor: boolean,
): PracticeView {
  const target = practiceTarget(route)
  if (!target || bank.status === "loading") return { status: "loading" }
  if (bank.status === "failed") return { status: "failed" }

  if (target !== "run") {
    if (single?.key !== singleKey(lang, target)) return { status: "loading" }
    if (!single.item) return { status: "empty" }
    return {
      status: "ready",
      item: single.item,
      sheetKey: `single-${single.seq}-${single.item.problem.id}`,
      isLast: false,
      focusEditor,
    }
  }

  if (run?.items.length === 0) return { status: "empty" }
  const item = run?.items[run.index]
  if (!run || run.lang !== lang || !item) return { status: "loading" }
  const result = run.results[run.index]
  return {
    status: "ready",
    item,
    sheetKey: `run-${run.id}-${run.index}-${item.problem.id}`,
    passed: result?.passed,
    initialRetries: result?.passed === false ? result.retriesBefore + 1 : 0,
    position: { current: run.index + 1, total: run.items.length },
    isLast: run.index === run.items.length - 1,
    focusEditor,
  }
}

export function setResult(run: Run, result: SheetResult | undefined): Run {
  const results = [...run.results]
  results[run.index] = result
  return { ...run, results }
}

export function advanceRun(run: Run) {
  const index = run.index + 1
  const completed =
    index === run.items.length && index === RUN_SIZE && run.results.every((result) => result?.passed)
  return { run: { ...run, index, skippedIds: undefined }, completed }
}

export function skipSheet(current: PracticeItem, next: PracticeItem, skippedIds: readonly string[] = []) {
  return [...skippedIds.filter((id) => id !== next.problem.id), current.problem.id]
}

export function replaceItem(run: Run, replacement: PracticeItem, id: number): Run {
  const current = run.items[run.index]!
  const items = [...run.items]
  items[run.index] = replacement
  const skippedIds = skipSheet(current, replacement, run.skippedIds)
  return { ...setResult(run, undefined), id, items, skippedIds }
}
