import {
  type EditorState,
  type Extension,
  StateEffect,
  StateField,
} from "@codemirror/state"
import {
  type BlockInfo,
  BlockType,
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  gutter,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view"
import { keepsFlaggedLines } from "./flaggedLine"

/**
 * The review sheet (variant 1, Jiwon 2026-12-08) sets each source line next
 * to the line of the goal it writes. Two pieces live in the editor:
 *
 * - spacers: empty space above a source line, so it can wait for a goal line
 *   that renders taller (a heading) on the other side;
 * - the shared gutter: the line number both sides use, with a mark after a
 *   check (right, or to redo).
 *
 * Both are keyed by line number, because the goal is matched line by line.
 */

/** Line number → pixels of space above that line. */
export const setRowSpacers = StateEffect.define<ReadonlyMap<number, number>>()

export type RowMark = "right" | "redo"

/** Line number → the mark the last check left on it. */
export const setRowMarks = StateEffect.define<ReadonlyMap<number, RowMark>>()

class SpacerWidget extends WidgetType {
  constructor(readonly height: number) {
    super()
  }

  eq(other: SpacerWidget): boolean {
    return other.height === this.height
  }

  toDOM(): HTMLElement {
    const element = document.createElement("div")
    element.className = "cm-row-spacer"
    element.setAttribute("aria-hidden", "true")
    element.style.height = `${this.height}px`
    return element
  }

  get estimatedHeight(): number {
    return this.height
  }

  ignoreEvent(): boolean {
    return true
  }
}

function spacerDecorations(
  state: EditorState,
  spacers: ReadonlyMap<number, number>,
): DecorationSet {
  const ranges = []
  for (const [line, height] of [...spacers].sort((a, b) => a[0] - b[0])) {
    if (line < 1 || line > state.doc.lines || height <= 0) continue
    ranges.push(
      Decoration.widget({
        widget: new SpacerWidget(height),
        block: true,
        side: -1,
      }).range(state.doc.line(line).from),
    )
  }
  return Decoration.set(ranges)
}

type SpacerState = {
  spacers: ReadonlyMap<number, number>
  decorations: DecorationSet
}

const spacerField = StateField.define<SpacerState>({
  create: () => ({ spacers: new Map(), decorations: Decoration.none }),
  update(value, transaction) {
    let spacers = value.spacers
    for (const effect of transaction.effects) {
      if (effect.is(setRowSpacers)) spacers = effect.value
    }
    if (spacers === value.spacers && !transaction.docChanged) return value
    return { spacers, decorations: spacerDecorations(transaction.state, spacers) }
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
})

/** The spacer heights now in the editor, by line number. */
export function rowSpacers(state: EditorState): ReadonlyMap<number, number> {
  return state.field(spacerField, false)?.spacers ?? new Map()
}

/**
 * A mark belongs to the check that made it: typing on a line takes its mark
 * away, and adding or removing a line drops them all, since the numbers no
 * longer point at the same text. An edit the app makes for the check
 * (emptying a graded slot) keeps them.
 */
const markField = StateField.define<ReadonlyMap<number, RowMark>>({
  create: () => new Map(),
  update(marks, transaction) {
    let next = marks
    if (
      transaction.docChanged &&
      marks.size > 0 &&
      !transaction.annotation(keepsFlaggedLines)
    ) {
      if (transaction.startState.doc.lines !== transaction.state.doc.lines) {
        next = new Map()
      } else {
        const touched = new Set<number>()
        const doc = transaction.startState.doc
        transaction.changes.iterChangedRanges((from, to) => {
          const last = doc.lineAt(to).number
          for (let line = doc.lineAt(from).number; line <= last; line += 1) {
            touched.add(line)
          }
        })
        next = new Map([...marks].filter(([line]) => !touched.has(line)))
      }
    }
    for (const effect of transaction.effects) {
      if (effect.is(setRowMarks)) next = effect.value
    }
    return next
  },
})

/** The marks now in the gutter, by line number. */
export function rowMarks(state: EditorState): ReadonlyMap<number, RowMark> {
  return state.field(markField, false) ?? new Map()
}

class RowNumber extends GutterMarker {
  constructor(
    readonly line: number,
    readonly mark: RowMark | undefined,
  ) {
    super()
  }

  eq(other: RowNumber): boolean {
    return other.line === this.line && other.mark === this.mark
  }

  toDOM(): Node {
    const element = document.createElement("span")
    element.className = "cm-row-number"
    if (this.mark) element.dataset.mark = this.mark
    const number = document.createElement("span")
    number.className = "cm-row-number__line"
    number.textContent = String(this.line)
    element.append(number)
    if (this.mark) {
      const mark = document.createElement("span")
      mark.className = "cm-row-number__mark"
      mark.setAttribute("aria-hidden", "true")
      element.append(mark)
    }
    return element
  }
}

const rowGutter = gutter({
  class: "cm-row-gutter",
  lineMarker(view, line) {
    const number = view.state.doc.lineAt(line.from).number
    return new RowNumber(number, view.state.field(markField).get(number))
  },
  lineMarkerChange: (update) =>
    update.startState.field(markField) !== update.state.field(markField),
  initialSpacer: () => new RowNumber(99, undefined),
})

/** A source line's own text block, below any spacer above it. */
export function lineTextBlock(view: EditorView, line: number): BlockInfo {
  const block = view.lineBlockAt(view.state.doc.line(line).from)
  if (!Array.isArray(block.type)) return block
  const parts = block.type as readonly BlockInfo[]
  return parts.find((part) => part.type === BlockType.Text) ?? block
}

/**
 * The sheet's side of the editor: it learns the view once mounted and is
 * told whenever the editor's layout may have moved.
 */
export type ReviewRowsHost = {
  attach: (view: EditorView | null) => void
  layoutChanged: () => void
}

export function reviewRows(host: ReviewRowsHost): Extension {
  return [
    spacerField,
    markField,
    rowGutter,
    ViewPlugin.define((view) => {
      host.attach(view)
      return {
        update(update: ViewUpdate) {
          // Effects include a new flagged line, which moves the band.
          if (
            update.geometryChanged ||
            update.docChanged ||
            update.heightChanged ||
            update.transactions.some((transaction) => transaction.effects.length > 0)
          ) {
            host.layoutChanged()
          }
        },
        destroy() {
          host.attach(null)
        },
      }
    }),
  ]
}
