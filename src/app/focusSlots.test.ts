import { EditorView } from "@codemirror/view"
import { describe, expect, it } from "vitest"
import { derivePlaintextStarter } from "../content/plaintextStarter"
import { puzzleKeys, repair } from "../editor/puzzle"
import { alignMarkSlots, markSlots, puzzleCursor } from "../editor/markSlots"
import { evaluateProblem } from "../engine/evaluateProblem"
import { describePuzzlePlace, translator } from "../i18n/text"
import { englishItems } from "./bankEn"
import { koreanItems } from "./bankKo"
import { blankSourceForItem, marksInBlank } from "./focusSlots"

describe("fill mode for one document", () => {
  it("provides the projected starter for every practice document", () => {
    for (const { problem } of [...koreanItems(), ...englishItems()]) {
      expect(problem.starterText, problem.id).toBe(derivePlaintextStarter(problem.target))
    }
  })

  it("writes the title in and leaves only the fences blank on a code-block page", () => {
    const item = koreanItems().find(
      (candidate) =>
        candidate.marks.join() === "code-block" && candidate.problem.target.startsWith("# "),
    )!
    const source = blankSourceForItem(item)
    expect(source.starterText.startsWith("# ")).toBe(true)
    expect(source.guides.map((guide) => guide.markers)).toEqual(["```", "```"])
  })

  it("keeps a blank that holds this mark and another together", () => {
    expect([...marksInBlank("-**")].sort()).toEqual(["bold", "unordered-list"])
    expect([...marksInBlank("-[][")].sort()).toEqual(["link", "task-list"])
  })

  it("distinguishes adjacent groups in every document's spoken positions", () => {
    for (const item of [...koreanItems(), ...englishItems()]) {
      const source = blankSourceForItem(item)
      const t = translator(item.problem.locale ?? "en")
      const view = new EditorView({
        doc: source.starterText,
        extensions: [markSlots(source, () => false)],
      })
      try {
        let previous = ""
        for (const { from } of source.guides) {
          view.dispatch({ selection: { anchor: from } })
          const place = describePuzzlePlace(puzzleCursor(view)!, t)
          expect(place, item.problem.id).not.toBe(previous)
          previous = place
        }
      } finally {
        view.destroy()
      }
    }
  })

  it("rebuilds every goal one keypad character at a time with an actionable hint", () => {
    for (const item of [...koreanItems(), ...englishItems()]) {
      const source = blankSourceForItem(item)
      const available = [...puzzleKeys(item.marks), " "]
      let draft = source.starterText
      for (const [index, guide] of source.guides.entries()) {
        let typed = ""
        for (const key of guide.expected!) {
          const slot = alignMarkSlots(draft, source)![index]!
          expect(repair(guide.expected!, typed).key).toBe(key)
          expect(available, item.problem.id).toContain(key)
          draft = draft.slice(0, slot.to) + key + draft.slice(slot.to)
          typed += key
        }
      }
      expect(draft, item.problem.id).toBe(item.problem.target)
      expect(evaluateProblem(item.problem, draft).status, item.problem.id).toBe("matched")
    }
  }, 30000)

  it("fits every document: blanks to fill, and the goal is the blanks filled in", () => {
    for (const item of [...koreanItems(), ...englishItems()]) {
      const source = blankSourceForItem(item)
      expect(source.guides.length, item.problem.id).toBeGreaterThan(0)
      expect(alignMarkSlots(item.problem.target, source), item.problem.id).toHaveLength(
        source.guides.length,
      )
      expect(evaluateProblem(item.problem, source.starterText).status, item.problem.id).not.toBe(
        "matched",
      )
    }
  })
})
