import { expect, it } from "vitest"
import type { NormalizedProblem } from "../content/types"
import { emptyLangProgress } from "../progress/learning"
import type { PracticeItem } from "./practiceItem"
import { advanceRun, practiceView, replaceItem, setResult, type Run } from "./practiceSession"
import type { Route } from "./routes"

function sheet(id: string, mixed = false): PracticeItem {
  const marks: PracticeItem["marks"] = mixed ? ["heading", "bold"] : ["heading"]
  return { problem: { id } as NormalizedProblem, marks, mixed }
}

const firstFour = [sheet("a"), sheet("b"), sheet("c"), sheet("d")]
const last = sheet("last", true)
const pass = { passed: true } as const
const run: Run = {
  day: "2026-01-15", id: 1, lang: "ko", before: emptyLangProgress(),
  items: [...firstFour, last], index: 4, results: [pass, pass, pass, pass, pass],
}
const miss = { problemId: "last", passed: false, source: "", retriesBefore: 1 }

it("shows the run, a matching single sheet, or neither according to the address", () => {
  const item = sheet("linked")
  const bank = { status: "ready", lang: "ko", items: [...run.items, item] } as const
  const view = (route: Route, key: string) =>
    practiceView(route, bank, run, { item, key, seq: 2 }, "ko", false)
  expect(view({ name: "practice" }, "")).toMatchObject({ item: last, isLast: true })
  expect(view({ name: "practice", mark: "heading" }, "ko||heading")).toMatchObject({ item, isLast: false })
  expect(view({ name: "practice", doc: "linked" }, "ko|linked|")).toMatchObject({ item })
  expect(view({ name: "practice", mark: "bold" }, "ko||heading")).toEqual({ status: "loading" })
  expect(view({ name: "home" }, "")).toEqual({ status: "loading" })
})

it("replaces the current result without changing the previous run", () => {
  const checked = setResult(run, miss)
  expect(checked.results).toEqual([pass, pass, pass, pass, miss])
  expect(run.results).toEqual([pass, pass, pass, pass, pass])
})

it("completes only after advancing past five passed sheets", () => {
  expect(advanceRun({ ...run, index: 3 })).toMatchObject({ run: { index: 4 }, completed: false })
  expect(advanceRun(run)).toMatchObject({ run: { index: 5 }, completed: true })
  expect(advanceRun(setResult(run, miss)).completed).toBe(false)
  const short = { ...run, index: 3, items: firstFour, results: run.results.slice(0, 4) }
  expect(advanceRun(short).completed).toBe(false)
})

it("clears only the replaced sheet's result and rotates skipped mixed documents", () => {
  const next = sheet("next", true)
  const mixed = { ...run, skippedMixedIds: ["next", "older"] }
  const changed = replaceItem(mixed, next, 2)
  expect(changed.items).toEqual([...firstFour, next])
  expect(changed.results).toEqual([pass, pass, pass, pass, undefined])
  expect(changed.skippedMixedIds).toEqual(["older", "last"])
  expect(mixed.items[4]).toBe(last)
  expect(mixed.results[4]).toBe(pass)
})
