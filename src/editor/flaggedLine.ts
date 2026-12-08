import {
  Annotation,
  type EditorState,
  type Extension,
  StateEffect,
  StateField,
} from "@codemirror/state"
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view"

/** 1-based, inclusive source lines a failed check points at. */
export type FlaggedLineRange = {
  from: number
  to: number
}

/**
 * Marks the source lines a failed check points at. The verdict text names
 * them ("3~4번째 줄: …") and this draws the matching underline in place.
 *
 * `null` or a range outside the document clears the mark. Any edit clears it
 * too: the underline belongs to the check that was just run, and keeping it
 * while the learner retypes would point at text that no longer exists.
 */
export const setFlaggedLines = StateEffect.define<FlaggedLineRange | null>()

/**
 * An edit the app makes for the check itself, such as emptying a graded mark
 * slot, which keeps the underline: the learner has not retyped anything yet.
 */
export const keepsFlaggedLines = Annotation.define<boolean>()

const flaggedLineMark = Decoration.line({ class: "cm-flagged-line" })

const flaggedLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = !transaction.docChanged
      ? decorations
      : transaction.annotation(keepsFlaggedLines)
        ? decorations.map(transaction.changes)
        : Decoration.none
    for (const effect of transaction.effects) {
      if (!effect.is(setFlaggedLines)) continue
      const range = effect.value
      const lineCount = transaction.state.doc.lines
      if (
        range === null ||
        range.from < 1 ||
        range.to < range.from ||
        range.to > lineCount
      ) {
        next = Decoration.none
        continue
      }
      const marks = []
      for (let line = range.from; line <= range.to; line += 1) {
        marks.push(flaggedLineMark.range(transaction.state.doc.line(line).from))
      }
      next = Decoration.set(marks)
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** The line numbers underlined now, in order. */
export function flaggedLineNumbers(state: EditorState): number[] {
  const decorations = state.field(flaggedLineField, false)
  if (!decorations) return []
  const lines: number[] = []
  decorations.between(0, state.doc.length, (from) => {
    lines.push(state.doc.lineAt(from).number)
  })
  return lines
}

export function flaggedLines(): Extension {
  return flaggedLineField
}
