import type { EditorView } from "@codemirror/view"
import { type RefObject, useEffect, useRef, useState } from "react"
import { flaggedLineNumbers } from "../editor/flaggedLine"
import {
  lineTextBlock,
  type RowMark,
  reviewRows,
  rowSpacers,
  setRowMarks,
  setRowSpacers,
} from "../editor/reviewRows"

/** The two sides stand next to each other only on a wide screen. */
const SIDE_BY_SIDE = "(min-width: 1024px)"
/** A gap smaller than this is left alone; it is rounding, not layout. */
const SLACK = 0.25
/** Space that changed by less than this is not written again. */
const TOLERANCE = 0.5
/** Runs in a row that may still move things before the sheet gives up. */
const MAX_SETTLING_RUNS = 6
/** Room the failed-line band leaves above and below the text. */
const BAND_PAD = 4

type Anchor = {
  line: number
  element: HTMLElement
  /** A table row takes its space inside its cells; other blocks above. */
  isRow: boolean
}

function sideBySide(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.(SIDE_BY_SIDE).matches === true
  )
}

/** Blocks of the goal in reading order, one per source line. */
function anchorsOf(target: HTMLElement): Anchor[] {
  const anchors: Anchor[] = []
  let lastLine = 0
  for (const element of target.querySelectorAll<HTMLElement>("[data-line]")) {
    const line = Number(element.dataset.line)
    // A paragraph inside a list item starts on the item's line; the item,
    // which comes first, speaks for it.
    if (!Number.isFinite(line) || line <= lastLine) continue
    lastLine = line
    anchors.push({ line, element, isRow: element.tagName === "TR" })
  }
  return anchors
}

function currentExtra(anchor: Anchor): number {
  return Number(anchor.element.dataset.rowExtra ?? 0)
}

function setExtra(anchor: Anchor, extra: number) {
  const { element } = anchor
  if (extra <= 0) {
    delete element.dataset.rowExtra
    if (anchor.isRow) element.style.removeProperty("--row-extra")
    else element.style.removeProperty("margin-top")
    return
  }
  element.dataset.rowExtra = String(extra)
  if (anchor.isRow) element.style.setProperty("--row-extra", `${extra}px`)
  else element.style.marginTop = `${extra}px`
}

/**
 * Where the first line of text in a block starts, half its height, and the
 * space a heading keeps above its text (its top padding).
 */
function textLine(anchor: Anchor): { top: number; half: number; lead: number } {
  const box = anchor.isRow
    ? ((anchor.element.firstElementChild as HTMLElement | null) ?? anchor.element)
    : anchor.element
  const rect = box.getBoundingClientRect()
  if (box.tagName === "HR") return { top: rect.top, half: rect.height / 2, lead: 0 }
  const style = getComputedStyle(box)
  const fontSize = Number.parseFloat(style.fontSize) || 16
  const lineHeight = Number.parseFloat(style.lineHeight)
  const paddingTop = Number.parseFloat(style.paddingTop) || 0
  return {
    top: rect.top + paddingTop + (Number.parseFloat(style.borderTopWidth) || 0),
    half: (Number.isFinite(lineHeight) ? lineHeight : fontSize * 1.2) / 2,
    lead: /^H[1-6]$/.test(box.tagName) ? paddingTop : 0,
  }
}

function sameSpacers(
  a: ReadonlyMap<number, number>,
  b: ReadonlyMap<number, number>,
): boolean {
  if (a.size !== b.size) return false
  for (const [line, height] of a) {
    const other = b.get(line)
    if (other === undefined || Math.abs(other - height) > TOLERANCE) return false
  }
  return true
}

/**
 * Sets every line of the goal beside the source line it comes from: the
 * first line of text on each side shares one centre. Whichever side reaches
 * a line first waits for the other, the goal with space above its block,
 * the editor with a spacer above its line. Returns whether anything moved.
 */
function alignRows(view: EditorView, target: HTMLElement): boolean {
  const anchors = anchorsOf(target)
  const oldSpacers = rowSpacers(view.state)

  if (!sideBySide() || view.dom.classList.contains("cm-mark-slot-mode")) {
    let moved = false
    for (const anchor of anchors) {
      if (currentExtra(anchor) > 0) {
        setExtra(anchor, 0)
        moved = true
      }
    }
    if (oldSpacers.size > 0) {
      view.dispatch({ effects: setRowSpacers.of(new Map()) })
      moved = true
    }
    return moved
  }

  const lineCount = view.state.doc.lines
  const documentTop = view.documentTop
  const halfLine = view.defaultLineHeight / 2
  const spacerLines = [...oldSpacers].sort((a, b) => a[0] - b[0])

  // Where each side would put a line with no added space at all.
  const editorNatural = (line: number) => {
    let above = 0
    for (const [spacerLine, height] of spacerLines) {
      if (spacerLine > line) break
      above += height
    }
    // A spacer change makes CodeMirror estimate wrapped lines again. Using
    // that estimate to set the next spacer can move a whole row back and
    // forth every frame. Measure mounted lines, keeping estimates offscreen.
    const pos = view.state.doc.line(line).from
    const { node } = view.domAtPos(pos)
    const element = node instanceof Element ? node : node.parentElement
    const row = element?.closest(".cm-line")
    const top = row?.getBoundingClientRect().top ?? documentTop + lineTextBlock(view, line).top
    return top - above
  }

  let goalAdded = 0
  let editorAdded = 0
  let extrasBefore = 0
  let moved = false
  const spacers = new Map<number, number>()
  for (const anchor of anchors) {
    const extra = currentExtra(anchor)
    extrasBefore += extra
    const text = textLine(anchor)
    if (anchor.line > lineCount) {
      if (extra > 0) {
        setExtra(anchor, 0)
        moved = true
      }
      continue
    }
    // Space a heading keeps above itself is kept on both sides, so the
    // source line gets the same breath instead of the goal absorbing it.
    const lead = text.lead
    if (lead > 0) {
      spacers.set(anchor.line, lead)
      editorAdded += lead
    }
    const goalCentre = text.top - extrasBefore + text.half + goalAdded
    const editorCentre = editorNatural(anchor.line) + halfLine + editorAdded
    let nextExtra = 0
    if (goalCentre < editorCentre - SLACK) {
      nextExtra = editorCentre - goalCentre
      goalAdded += nextExtra
    } else if (editorCentre < goalCentre - SLACK) {
      const height = goalCentre - editorCentre
      spacers.set(anchor.line, (spacers.get(anchor.line) ?? 0) + height)
      editorAdded += height
    }
    if (Math.abs(nextExtra - extra) > TOLERANCE) {
      setExtra(anchor, nextExtra)
      moved = true
    }
  }

  if (!sameSpacers(spacers, oldSpacers)) {
    view.dispatch({ effects: setRowSpacers.of(spacers) })
    moved = true
  }
  return moved
}

/** The band behind the line a failed check names, across the whole sheet. */
function placeBand(
  view: EditorView,
  target: HTMLElement,
  sheet: HTMLElement,
  band: HTMLElement,
) {
  const lines = sideBySide() && !view.dom.classList.contains("cm-mark-slot-mode") ? flaggedLineNumbers(view.state) : []
  if (lines.length === 0) {
    band.hidden = true
    return
  }
  const anchors = new Map(anchorsOf(target).map((anchor) => [anchor.line, anchor]))
  let top = Number.POSITIVE_INFINITY
  let bottom = Number.NEGATIVE_INFINITY
  for (const line of lines) {
    const block = lineTextBlock(view, line)
    top = Math.min(top, view.documentTop + block.top)
    bottom = Math.max(bottom, view.documentTop + block.bottom)
    const anchor = anchors.get(line)
    if (anchor) {
      // From the first line of text down; the space above a heading, and a
      // row's added space, stay out of the band.
      const text = textLine(anchor)
      const rect = anchor.element.getBoundingClientRect()
      top = Math.min(top, text.top)
      bottom = Math.max(bottom, rect.bottom)
    }
  }
  const origin = sheet.getBoundingClientRect().top
  band.hidden = false
  band.style.top = `${top - origin - BAND_PAD}px`
  band.style.height = `${bottom - top + BAND_PAD * 2}px`
}

/**
 * Keeps the review sheet's two sides on the same lines while either moves:
 * the learner types, the window resizes, a font arrives. Hand `extension` to
 * the editor; `setMarks` writes the last check's marks into the gutter.
 */
export function useRowAlignment({
  viewRef,
  sheetRef,
  targetRef,
  bandRef,
}: {
  viewRef: RefObject<EditorView | null>
  sheetRef: RefObject<HTMLElement | null>
  targetRef: RefObject<HTMLElement | null>
  bandRef: RefObject<HTMLElement | null>
}) {
  const frameRef = useRef(0)
  const runsRef = useRef(0)
  const pendingMarksRef = useRef<ReadonlyMap<number, RowMark> | null>(null)

  const scheduleRef = useRef(() => {})
  scheduleRef.current = () => {
    if (frameRef.current || typeof requestAnimationFrame === "undefined") return
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0
      const view = viewRef.current
      const target = targetRef.current
      const sheet = sheetRef.current
      const band = bandRef.current
      if (!view || !target || !sheet || !band) return
      const moved = alignRows(view, target)
      placeBand(view, target, sheet, band)
      // Moving one side moves what follows it; look again until still.
      if (moved && runsRef.current < MAX_SETTLING_RUNS) {
        runsRef.current += 1
        scheduleRef.current()
      } else {
        runsRef.current = 0
      }
    })
  }

  const [extension] = useState(() =>
    reviewRows({
      attach: (view) => {
        viewRef.current = view
        if (view && pendingMarksRef.current) {
          const marks = pendingMarksRef.current
          pendingMarksRef.current = null
          queueMicrotask(() => view.dispatch({ effects: setRowMarks.of(marks) }))
        }
        if (view) scheduleRef.current()
      },
      layoutChanged: () => scheduleRef.current(),
    }),
  )

  useEffect(() => {
    const schedule = () => scheduleRef.current()
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule)
    if (sheetRef.current) observer?.observe(sheetRef.current)
    if (targetRef.current) observer?.observe(targetRef.current)
    const media =
      typeof window === "undefined" ? undefined : window.matchMedia?.(SIDE_BY_SIDE)
    media?.addEventListener?.("change", schedule)
    void document.fonts?.ready.then(schedule)
    schedule()
    return () => {
      observer?.disconnect()
      media?.removeEventListener?.("change", schedule)
      if (frameRef.current) cancelAnimationFrame(frameRef.current)
      frameRef.current = 0
    }
  }, [sheetRef, targetRef])

  const setMarks = (marks: ReadonlyMap<number, RowMark>) => {
    const view = viewRef.current
    if (!view) {
      pendingMarksRef.current = marks
      return
    }
    view.dispatch({ effects: setRowMarks.of(marks) })
  }

  return { extension, setMarks, realign: () => scheduleRef.current() }
}
