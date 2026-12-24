import { describe, expect, it } from "vitest"
import type { NormalizedProblem } from "../content/types"
import { emptyLangProgress, emptyProgress, recordCheck, type LangProgress } from "../progress/learning"
import { parseLearning } from "../progress/learningStore"
import type { MarkId } from "./marks"
import type { PracticeItem } from "./practiceItem"
import { englishItems } from "./bankEn"
import { koreanItems } from "./bankKo"
import { pickForMark, pickMixed, pickTodayFive, RUN_SIZE } from "./selection"

function item(id: string, marks: MarkId[]): PracticeItem {
  return {
    problem: { id } as NormalizedProblem,
    marks: [marks[0]!, ...marks.slice(1)],
    mixed: marks.length > 1,
  }
}

/** A seeded generator, so a failure replays. */
function seeded(seed: number) {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

const bank: PracticeItem[] = [
  ...(["heading", "bold", "italic", "blockquote", "link", "table"] as const).flatMap(
    (mark) => [item(`${mark}-1`, [mark]), item(`${mark}-2`, [mark])],
  ),
  item("mixed-heading-list", ["heading", "unordered-list"]),
  item("mixed-quote-code", ["blockquote", "inline-code"]),
]

function triedAll(except: MarkId[] = []): LangProgress {
  const progress = emptyLangProgress()
  const marks: MarkId[] = ["heading", "bold", "italic", "blockquote", "link", "table"]
  return {
    ...progress,
    marks: Object.fromEntries(
      marks
        .filter((mark) => !except.includes(mark))
        .map((mark) => [mark, { tries: 1, passes: 1, lastAt: 1 }]),
    ),
  }
}

describe("passed documents", () => {
  const progress = {
    ...emptyLangProgress(),
    passedDocs: ["en:heading-1", "ko:heading-2", "en:mixed-heading-list", "ko:mixed-quote-code"],
  }

  it("opens today's five with the unpassed document of the same mark", () => {
    expect(pickTodayFive(bank, progress, () => 0)[0]?.problem.id).toBe("heading-2")
  })

  it("prefers the unpassed document in mark practice", () => {
    expect(pickForMark(bank, "heading", progress, [], () => 0)?.problem.id).toBe("heading-2")
  })

  it("prefers the unpassed mixed document", () => {
    const choice = pickMixed(bank, [], progress, { avoidIds: [] }, () => 0)
    expect(choice?.problem.id).toBe("mixed-quote-code")
  })

  it("avoids recent documents when all have passed", () => {
    const all = { ...progress, passedDocs: ["en:heading-1", "en:heading-2"], recentIds: ["heading-1"] }
    expect(pickForMark(bank, "heading", all, [], () => 0)?.problem.id).toBe("heading-2")
  })

  it("chooses the oldest pass even when every candidate is recent", () => {
    const passedDocs = ["en:heading-2", "en:heading-1"]
    for (const recentIds of [[], ["heading-2", "heading-1"]]) {
      const state = { ...progress, passedDocs, recentIds }
      expect(pickForMark(bank, "heading", state, [], () => 0)?.problem.id).toBe("heading-2")
    }
  })

  it("keeps the same five marks when only headings remain unpassed", () => {
    const state = triedAll()
    const passedDocs = bank.filter((entry) => entry.mixed || entry.marks[0] !== "heading")
      .map(({ problem }) => `en:${problem.id}`)
    const original = pickTodayFive(bank, state, seeded(1))
    const run = pickTodayFive(bank, { ...state, passedDocs }, seeded(1))
    expect(run).toHaveLength(RUN_SIZE)
    expect(run.map((entry) => entry.marks)).toEqual(original.map((entry) => entry.marks))
  })

  it("opens five sheets with damaged collection data", () => {
    for (const docs of [{}, [null, "bad id", "xx:heading-1"]]) {
      const saved = parseLearning(JSON.stringify({ ...emptyProgress(), collection: { docs } }))
      const state = { ...saved.en, passedDocs: saved.collection?.docs }
      expect(pickTodayFive(bank, state, seeded(1))).toHaveLength(RUN_SIZE)
    }
  })

  it.each([
    ["ko", koreanItems()],
    ["en", englishItems()],
  ] as const)("passes fourteen daily bundles without repeats (%s)", (lang, items) => {
    for (const seed of [1, 2, 3]) {
      const random = seeded(seed)
      let learning = emptyProgress()
      for (let day = 1; day <= 14; day++) {
        const state = { ...learning[lang], passedDocs: learning.collection?.docs }
        const run = pickTodayFive(items, state, random)
        expect(run).toHaveLength(RUN_SIZE)
        for (const { problem, marks } of run) {
          learning = recordCheck(learning, lang, {
            problemId: problem.id, marks, passed: true, at: Date.UTC(2026, 0, day),
          })
        }
        expect(learning.collection?.docs).toHaveLength(day * RUN_SIZE)
      }
    }
  })
})

describe("pickTodayFive", () => {
  it("keeps the original draw for a fixed seed", () => {
    expect(pickTodayFive(bank, emptyLangProgress(), seeded(1)).map((entry) => entry.problem.id))
      .toEqual(["heading-2", "bold-1", "italic-1", "blockquote-1", "mixed-heading-list"])
  })

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "keeps the bundle rules for seed %i",
    (seed) => {
      const run = pickTodayFive(bank, emptyLangProgress(), seeded(seed))
      expect(run).toHaveLength(RUN_SIZE)
      expect(run.filter((entry) => entry.mixed).length).toBeLessThanOrEqual(1)
      // A mixed document, when there is one, closes the bundle.
      expect(run.slice(0, -1).some((entry) => entry.mixed)).toBe(false)
      for (let index = 1; index < run.length; index += 1) {
        const shared = run[index]!.marks.filter((mark) =>
          run[index - 1]!.marks.includes(mark),
        )
        expect(shared).toEqual([])
      }
      expect(new Set(run.map((entry) => entry.problem.id)).size).toBe(run.length)
    },
  )

  it("puts the marks the learner has not tried first", () => {
    const progress = triedAll(["table", "italic"])
    for (const seed of [1, 2, 3]) {
      const run = pickTodayFive(bank, progress, seeded(seed))
      expect(new Set(run.slice(0, 2).map((entry) => entry.marks[0]))).toEqual(
        new Set(["table", "italic"]),
      )
    }
  })

  it.each([
    ["ko", koreanItems()],
    ["en", englishItems()],
  ] as const)(
    "opens a first visit (%s) with 제목 → 굵게 → 목록 → 기울임, then a document of those marks",
    (_lang, items) => {
      for (const seed of [1, 2, 3, 4, 5]) {
        const run = pickTodayFive(items, emptyLangProgress(), seeded(seed))
        expect(run.slice(0, 4).map((entry) => entry.marks[0])).toEqual([
          "heading",
          "bold",
          "unordered-list",
          "italic",
        ])
        const closing = run[4]!
        expect(closing.mixed).toBe(true)
        expect(
          closing.marks.every((mark) =>
            ["heading", "bold", "unordered-list", "italic"].includes(mark),
          ),
        ).toBe(true)
        expect(closing.marks).not.toContain("italic")
      }
    },
  )

  it("prefers documents the learner has not written recently", () => {
    const progress: LangProgress = {
      ...emptyLangProgress(),
      recentIds: bank.filter((entry) => entry.problem.id.endsWith("-1")).map(
        (entry) => entry.problem.id,
      ),
    }
    const run = pickTodayFive(bank, progress, seeded(9))
    const singles = run.filter((entry) => !entry.mixed)
    expect(singles.every((entry) => entry.problem.id.endsWith("-2"))).toBe(true)
  })

  it("fills five from three documents without repeating a neighbour", () => {
    const small = [
      item("list", ["unordered-list"]),
      item("steps", ["ordered-list"]),
      item("quote", ["blockquote"]),
    ]
    const run = pickTodayFive(small, emptyLangProgress(), seeded(3))
    expect(run).toHaveLength(RUN_SIZE)
    for (let index = 1; index < run.length; index += 1) {
      expect(run[index]!.problem.id).not.toBe(run[index - 1]!.problem.id)
    }
  })

  it("returns nothing for an empty bank", () => {
    expect(pickTodayFive([], emptyLangProgress())).toEqual([])
  })
})

describe("pickMixed", () => {
  const preceding = [item("title", ["heading"]), item("last", ["italic"])]
  const overlap = item("overlap", ["heading", "italic"])
  const unknown = item("unknown", ["heading", "image"])
  const recent = item("recent", ["heading", "bold"])
  const fresh = item("fresh", ["heading", "link"])
  const items = [...preceding, overlap, unknown, recent, fresh]
  const progress = { ...triedAll(["heading"]), recentIds: ["recent"] }

  function pick(avoidIds: string[], skippedIds: string[] = []) {
    return pickMixed(items, preceding, progress, { avoidIds, skippedIds }, () => 0)
  }

  it("prefers separation, then marks from the bundle or progress, then freshness", () => {
    expect(pick([])).toBe(fresh)
    expect(pick(["fresh"])).toBe(recent)
    expect(pick(["fresh", "recent"])).toBe(unknown)
    expect(pick(["fresh", "recent", "unknown"])).toBe(overlap)
  })

  it("never returns a single or an excluded sheet", () => {
    expect(pick(["fresh", "recent", "unknown", "overlap"])).toBeUndefined()
  })

  it("reuses skipped known sheets before introducing new marks", () => {
    expect(pick(["fresh"], ["recent"])).toBe(recent)
    expect(pick([], ["fresh"])).toBe(recent)
  })
})

describe("pickForMark", () => {
  it("opens a single-mark document of that mark, avoiding the current one", () => {
    const choice = pickForMark(bank, "bold", emptyLangProgress(), ["bold-1"], seeded(1))
    expect(choice?.problem.id).toBe("bold-2")
  })

  it("does not borrow a document written for another mark", () => {
    expect(pickForMark(bank, "unordered-list", emptyLangProgress())).toBeNull()
  })

  it("finds nothing for a mark no document contains", () => {
    expect(pickForMark(bank, "task-list", emptyLangProgress())).toBeNull()
  })
})
