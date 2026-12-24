import { expect, it } from "vitest"
import { MARKS } from "../app/marks"
import { localDay, readCollection, streak } from "./collection"
import { emptyProgress, recordCheck } from "./learning"
import { parseLearning } from "./learningStore"

it("credits only verifiable old rewards and repairs fields separately", () => {
  const old = { ...emptyProgress(), blankPage: true }
  for (const mark of MARKS) old.ko.marks[mark] = { tries: 3, passes: 3, lastAt: 1 }
  const parsed = parseLearning(JSON.stringify(old))
  expect(parsed.collection).toEqual({ ids: ["sprout", "yellow", "morpho"], docs: [], days: [] })
  const fixed = parseLearning(
    JSON.stringify({
      ...old,
      collection: {
        ids: ["tiger", "bad", "tiger"],
        docs: ["ko:x", false, "ko:x"],
        days: ["2026-02-30", "2026-01-31"],
      },
    }),
  )
  expect(fixed.collection).toEqual({
    ids: ["tiger", "sprout", "yellow", "morpho"],
    days: ["2026-01-31"],
    docs: ["ko:x"],
  })
  expect(fixed.ko).toEqual(old.ko)
  expect(fixed.blankPage).toBe(true)
})

it("keeps the 100-document reward and its position when opening an old collection", () => {
  expect(readCollection({ ids: ["sprout", "gold", "morpho", "black"] }).ids).toEqual([
    "sprout",
    "black",
    "morpho",
  ])
})

it("keeps the streak through today, restarts after a missed day, and uses local midnight", () => {
  const days = [localDay(new Date(2025, 11, 31, 23, 59)), localDay(new Date(2026, 0, 1, 0, 0))]
  expect(days).toEqual(["2025-12-31", "2026-01-01"])
  expect(streak(days, new Date(2026, 0, 2))).toBe(2)
  expect(streak(days, new Date(2026, 0, 3))).toBe(0)
  expect(streak([...days, "2026-01-03"], new Date(2026, 0, 3))).toBe(1)
  expect(streak(["2024-02-29", "2024-03-01"], new Date(2024, 2, 1))).toBe(2)
})

it("moves a repeated pass to the end of the book", () => {
  let p = emptyProgress()
  for (const problemId of ["a", "b", "a"]) {
    p = recordCheck(p, "en", { problemId, marks: ["heading"], passed: true, at: 1 })
  }
  expect(p.collection?.docs).toEqual(["en:b", "en:a"])
})

it("deduplicates mixed passes, days and rewards, caps the book at 100 distinct documents", () => {
  let p = emptyProgress()
  for (let i = 0; i < 102; i++) {
    const pass = {
      at: new Date(2026, 0, 1 + (i % 7)).getTime(),
      problemId: String(i),
      passed: true,
      marks: MARKS.filter((m) => m !== "task-list"),
    }
    p = recordCheck(p, "en", pass)
    p = recordCheck(p, "en", pass)
    if (i === 98) expect(p.collection?.ids).not.toContain("black")
    if (i === 99) expect(p.collection?.ids).toContain("black")
  }
  expect(p.collection?.docs).toHaveLength(100)
  expect(p.collection?.docs).toEqual(Array.from({ length: 100 }, (_, i) => `en:${i + 2}`))
  expect(p.collection?.days).toHaveLength(7)
  expect(p.collection?.ids).toEqual(["sprout", "yellow", "morpho", "tiger", "black"])
})
