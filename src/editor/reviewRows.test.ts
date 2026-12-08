import { EditorState } from "@codemirror/state"
import { describe, expect, it } from "vitest"
import { keepsFlaggedLines } from "./flaggedLine"
import { reviewRows, rowMarks, rowSpacers, setRowMarks, setRowSpacers } from "./reviewRows"

const host = { attach: () => undefined, layoutChanged: () => undefined }

function marked(doc: string) {
  const state = EditorState.create({ doc, extensions: reviewRows(host) })
  return state.update({
    effects: setRowMarks.of(
      new Map([
        [1, "right"],
        [3, "redo"],
      ]),
    ),
  }).state
}

describe("reviewRows", () => {
  it("takes the mark off a line the learner types on, and only that line", () => {
    const state = marked("# 제목\n\n증상\n본문")
    const typed = state.update({ changes: { from: 7, insert: "## " } }).state

    expect([...rowMarks(typed)]).toEqual([[1, "right"]])
  })

  it("keeps the marks through an edit the check itself makes", () => {
    const state = marked("# 제목\n\n증상\n본문")
    const cleared = state.update({
      changes: { from: 0, to: 2 },
      annotations: keepsFlaggedLines.of(true),
    }).state

    expect(rowMarks(cleared).size).toBe(2)
  })

  it("drops every mark once a line is added, since the numbers moved", () => {
    const state = marked("# 제목\n\n증상\n본문")
    const split = state.update({ changes: { from: 4, insert: "\n" } }).state

    expect(rowMarks(split).size).toBe(0)
  })

  it("keeps spacers on their line numbers across edits", () => {
    const state = EditorState.create({ doc: "a\nb\nc", extensions: reviewRows(host) })
    const spaced = state.update({ effects: setRowSpacers.of(new Map([[3, 12]])) }).state
    const typed = spaced.update({ changes: { from: 0, insert: "x" } }).state

    expect([...rowSpacers(typed)]).toEqual([[3, 12]])
  })
})
