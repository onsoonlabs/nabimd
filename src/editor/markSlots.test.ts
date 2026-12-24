import { history, undo } from "@codemirror/commands"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { act, fireEvent, render, renderHook } from "@testing-library/react"
import { createElement } from "react"
import { describe, expect, it } from "vitest"
import { englishItems } from "../app/bankEn"
import { koreanItems } from "../app/bankKo"
import type { MarkId } from "../app/marks"
import { usePracticeSheet } from "../app/practiceSheet"
import { MarkdownKeys } from "../components/MarkdownKeys"
import { koProblems } from "../content/ko"
import {
  deriveMarkdownBlankGuides,
  derivePlaintextStarter,
} from "../content/plaintextStarter"
import { evaluateProblem } from "../engine/evaluateProblem"
import { LanguageProvider } from "../i18n/useText"
import {
  alignMarkSlots,
  enterFirstMarkSlot,
  markSlots,
  markSlotsOf,
  nextMarkSlot,
  puzzleCursor,
  showFailedMarkSlots,
} from "./markSlots"
import { flaggedLines, setFlaggedLines } from "./flaggedLine"

function sourceOf(target: string) {
  return {
    guides: deriveMarkdownBlankGuides(target),
    starterText: derivePlaintextStarter(target),
  }
}

const target = "# 장보기\n\n**우유**와 *빵*을 산다."
const source = sourceOf(target)

function editor(doc = source.starterText) {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [flaggedLines(), markSlots(source, () => false)],
    }),
  })
  enterFirstMarkSlot(view)
  return view
}

const head = (view: EditorView) => view.state.selection.main.head
const type = (view: EditorView, text: string) =>
  view.dispatch(view.state.replaceSelection(text))

function failedHeading(typed: string) {
  const guide = { from: 0, markers: "##", expected: "## " }
  const puzzle = { starterText: "설치", guides: [guide] }
  const view = new EditorView({
    state: EditorState.create({
      doc: typed + puzzle.starterText,
      extensions: [history(), markSlots(puzzle, () => false)],
    }),
  })
  showFailedMarkSlots(view, null)
  return view
}

function pressNeeded(view: EditorView, key: string, marks: readonly MarkId[] = ["heading"]) {
  const highlight = puzzleCursor(view)?.help?.key
  expect(highlight).toBe(key)
  const keys = render(
    createElement(MarkdownKeys, {
      fill: true,
      marks,
      highlight,
      viewRef: { current: view },
    }),
    { wrapper: LanguageProvider },
  )
  fireEvent.click(keys.container.querySelector("[data-needed]")!)
  keys.unmount()
}

describe("mark slots", () => {
  const blocks = [...koreanItems(), ...englishItems()].filter((item) =>
    item.marks.includes("code-block"),
  )
  function checkDraft(item: (typeof blocks)[number], draft: string, blankPage = false) {
    const { result } = renderHook(() =>
      usePracticeSheet(item, { blankPage, onBlankPageChange() {}, onChecked() {} }),
    )
    act(() => {
      result.current.changeDraft(draft)
      result.current.check()
    })
    return result.current
  }

  it("keeps the original guidance for an incomplete opener and for a blank page", () => {
    const item = blocks.find(({ problem }) => problem.id === "ko-code-block-moa-build")!
    const draft = item.problem.target.slice(0, -3)
    const incomplete = checkDraft(item, draft.replace("```", "``"))
    const range = { from: 5, to: 7 }
    const original = { kind: "retry", lines: range, failedLines: [range] }
    expect(incomplete.verdict).toMatchObject(original)
    const free = checkDraft(item, draft, true)
    expect(free.verdict).toMatchObject(original)
    const alternate = checkDraft(item, item.problem.target.replaceAll("```", "~~~"))
    expect(alternate.verdict?.kind).toBe("pass")
  })

  it.each(blocks)("keeps the opener and sends Tab to the empty closing line in $problem.id", (item) => {
    const { target } = item.problem
    const close = target.lastIndexOf("```")
    const draft = target.slice(0, close) + target.slice(close + 3)
    const { verdict, markSlots: guides } = checkDraft(item, draft)
    if (verdict?.kind !== "retry" || !guides) throw new Error("Expected a retry in fill mode")
    const view = new EditorView({
      doc: draft,
      extensions: [markSlots(guides, () => false)],
    })
    try {
      showFailedMarkSlots(view, verdict.failedLines)
      expect(head(view)).toBe(close)
      nextMarkSlot(view)
      expect(head(view)).toBe(close)
      expect(view.state.doc.toString()).toBe(draft)
      const line = view.state.doc.lineAt(close).number
      expect(verdict.lines).toEqual({ from: line, to: line })
      expect(verdict.failedLines).toEqual([verdict.lines])
    } finally {
      view.destroy()
    }
  })

  it.each(blocks)("repairs empty and partial tilde closers in $problem.id", (item) => {
    const target = item.problem.target.replaceAll("```", "~~~")
    const close = target.lastIndexOf("~~~")
    for (const typed of ["", "~", "~~"]) {
      const draft = target.slice(0, close) + typed + target.slice(close + 3)
      const { verdict, markSlots: guides } = checkDraft(item, draft)
      if (verdict?.kind !== "retry" || !guides) throw new Error("Expected a retry in fill mode")
      const view = new EditorView({ doc: draft, extensions: [markSlots(guides, () => false)] })
      try {
        showFailedMarkSlots(view, verdict.failedLines)
        expect(head(view)).toBe(close + typed.length)
        for (let left = 3 - typed.length; left > 0; left--) {
          expect(puzzleCursor(view)).toMatchObject({ resolved: false, help: { key: "~", count: left } })
          pressNeeded(view, "~", item.marks)
        }
        expect(puzzleCursor(view)?.resolved).toBe(true)
        expect(view.state.doc.toString()).toBe(target)
        expect(evaluateProblem(item.problem, view.state.doc.toString()).status).toBe("matched")
      } finally {
        view.destroy()
      }
    }
  })

  it("keeps a partial tilde closer and does not accept backticks as a repair", () => {
    const item = blocks.find(({ problem }) => problem.id === "ko-code-block-moa-build")!
    const draft = item.problem.target.replaceAll("```", "~~~").slice(0, -1)
    const { verdict, markSlots: guides } = checkDraft(item, draft)
    if (verdict?.kind !== "retry" || !guides) throw new Error("Expected a retry in fill mode")
    expect(verdict.lines).toEqual({ from: 8, to: 8 })
    const view = new EditorView({ doc: draft, extensions: [markSlots(guides, () => false)] })
    try {
      showFailedMarkSlots(view, verdict.failedLines)
      view.dispatch({ changes: { from: draft.length - 2, to: draft.length, insert: "```" } })
      expect(puzzleCursor(view)).toMatchObject({ resolved: false, help: { key: "delete" } })
    } finally {
      view.destroy()
    }
  })

  it("deletes one extra code point after a check and restores it in one undo", () => {
    const view = failedHeading("")
    type(view, "##🦋 ")
    pressNeeded(view, "delete")
    expect(view.state.doc.toString()).toBe("## 설치")
    expect(head(view)).toBe(2)
    expect(puzzleCursor(view)?.resolved).toBe(true)
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe("##🦋 설치")
    view.destroy()
  })

  it("removes only the two extra characters and undoes one repair at a time", () => {
    const view = failedHeading("##** ")
    pressNeeded(view, "delete")
    expect(view.state.doc.toString()).toBe("##* 설치")
    expect(head(view)).toBe(2)
    pressNeeded(view, "delete")
    expect(view.state.doc.toString()).toBe("## 설치")
    expect(head(view)).toBe(2)
    expect(puzzleCursor(view)?.help).toBeUndefined()
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe("##* 설치")
    view.destroy()
  })

  it("follows highlighted keys across extra and missing characters", () => {
    const view = failedHeading("*#")
    pressNeeded(view, "delete")
    expect(view.state.doc.toString()).toBe("#설치")
    pressNeeded(view, "#")
    expect(head(view)).toBe(2)
    pressNeeded(view, " ")
    expect(view.state.doc.toString()).toBe("## 설치")
    expect(head(view)).toBe(3)
    view.destroy()
  })

  it("opens one slot per missing mark and starts in the first", () => {
    const view = editor()
    expect(markSlotsOf(view).map((slot) => slot.markers)).toEqual([
      "#",
      "**",
      "**",
      "*",
      "*",
    ])
    expect(head(view)).toBe(0)
    view.destroy()
  })

  it("takes typing in a slot and refuses it anywhere else", () => {
    const view = editor()
    type(view, "# ")
    expect(view.state.doc.line(1).text).toBe("# 장보기")

    view.dispatch({ changes: { from: 4, insert: "x" } })
    view.dispatch({ changes: { from: 3, to: 4 } })
    view.dispatch(view.state.replaceSelection("\n"))
    expect(view.state.doc.line(1).text).toBe("# 장보기")
    expect(view.state.doc.lines).toBe(3)
    view.destroy()
  })

  it("keeps the cursor in the slots when it is moved or clicked elsewhere", () => {
    const view = editor()
    // An arrow key leaving the first slot lands in the next one.
    view.dispatch({ selection: { anchor: 1 }, userEvent: "select" })
    expect(view.state.doc.sliceString(0, head(view))).toBe("장보기\n\n")
    // A click in the prose lands in the nearest slot.
    view.dispatch({ selection: { anchor: 8 }, userEvent: "select.pointer" })
    expect(view.state.doc.sliceString(0, head(view))).toBe("장보기\n\n우유")
    view.destroy()
  })

  it("accepts a finished answer pasted over the selected draft", () => {
    const view = editor()
    view.dispatch({
      selection: { anchor: 0, head: view.state.doc.length },
      userEvent: "select",
    })
    expect(view.state.selection.main.to).toBe(view.state.doc.length)
    type(view, "x")
    expect(view.state.doc.toString()).toBe(source.starterText)
    type(view, target)
    expect(view.state.doc.toString()).toBe(target)
    view.destroy()
  })

  it("flags a mistyped slot on a failed line even when other slots are empty", () => {
    // The heading has its `#` but not the space; the bold marks are missing.
    const view = editor("#장보기\n\n우유와 *빵*을 산다.")
    showFailedMarkSlots(view, [{ from: 1, to: 1 }])
    // Arriving clears the graded `#`, so the mark is written again.
    expect(view.state.doc.line(1).text).toBe("장보기")
    expect(head(view)).toBe(0)
    // Only the heading slot is flagged, so Tab stays on it.
    nextMarkSlot(view)
    expect(head(view)).toBe(0)
    view.destroy()
  })

  it("keeps a mistyped slot flagged while another slot is being fixed", () => {
    const view = editor("#장보기\n\n우유와 *빵*을 산다.")
    showFailedMarkSlots(view, [
      { from: 1, to: 1 },
      { from: 3, to: 3 },
    ])
    nextMarkSlot(view)
    type(view, "**")
    nextMarkSlot(view)
    type(view, "**")
    // The bold slots are done; Tab comes back to the heading still to fix,
    // already cleared when the check sent the cursor there.
    nextMarkSlot(view)
    expect(head(view)).toBe(0)
    type(view, "# ")
    nextMarkSlot(view)
    expect(view.state.doc.toString()).toBe(target)
    view.destroy()
  })

  it("clears each graded slot once, never what was typed after the check", () => {
    // Both bold slots hold one `*` where `**` belongs.
    const view = editor("# 장보기\n\n*우유*와 *빵*을 산다.")
    showFailedMarkSlots(view, null)
    expect(view.state.doc.line(3).text).toBe("우유*와 *빵*을 산다.")
    type(view, "*")
    nextMarkSlot(view)
    expect(view.state.doc.line(3).text).toBe("*우유와 *빵*을 산다.")
    // Back at the first slot: the `*` typed after the check stays.
    nextMarkSlot(view)
    expect(view.state.doc.line(3).text).toBe("*우유와 *빵*을 산다.")
    type(view, "*")
    expect(view.state.doc.line(3).text).toBe("**우유와 *빵*을 산다.")
    view.destroy()
  })

  it("keeps the failed line underlined when a graded slot is cleared", () => {
    const view = editor("#장보기\n\n**우유**와 *빵*을 산다.")
    view.dispatch({ effects: setFlaggedLines.of({ from: 1, to: 1 }) })
    showFailedMarkSlots(view, [{ from: 1, to: 1 }])
    const underlined = view.dom.querySelectorAll(".cm-flagged-line")
    expect(underlined).toHaveLength(1)
    expect(underlined[0]).toHaveTextContent("장보기")
    // The learner's own typing still takes the underline away.
    type(view, "# ")
    expect(view.dom.querySelectorAll(".cm-flagged-line")).toHaveLength(0)
    view.destroy()
  })

  it("walks the slots with Tab, and only the failed ones after a check", () => {
    const view = editor("# 장보기\n\n**우유**와 빵을 산다.")
    expect(showFailedMarkSlots(view, null)).toBe(true)
    expect(view.state.doc.sliceString(0, head(view))).toBe("# 장보기\n\n**우유**와 ")
    type(view, "*")
    nextMarkSlot(view)
    expect(view.state.doc.sliceString(0, head(view))).toBe(
      "# 장보기\n\n**우유**와 *빵",
    )
    type(view, "*")
    expect(view.state.doc.toString()).toBe(target)
    // Nothing is flagged any more, so Tab walks every slot again.
    nextMarkSlot(view)
    expect(head(view)).toBe(2)
    view.destroy()
  })

  it("can reach every Korean answer by typing in slots alone", () => {
    for (const problem of koProblems) {
      const problemSource = sourceOf(problem.target)
      expect(
        alignMarkSlots(problemSource.starterText, problemSource),
        problem.id,
      ).not.toBeNull()
      expect(alignMarkSlots(problem.target, problemSource), problem.id).not.toBeNull()
    }
  })
})
