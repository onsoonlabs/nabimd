import { useCallback, useMemo, useRef, useState } from "react"
import type { GradableProblem } from "../content/types"
import type { FlaggedLineRange } from "../editor/flaggedLine"
import type { MarkdownBlankGuideSource } from "../editor/markdownBlankGuides"
import { alignMarkSlots } from "../editor/markSlots"
import { evaluateProblem } from "../engine/evaluateProblem"
import { createEvaluationContext, type EvaluationContext } from "../engine/evaluationContext"
import { diagnoseMatchFailure } from "../engine/matchDiagnostics"
import type { EngineMessageKey, MatchFailure, MatchFailureItem } from "../engine/types"
import { previewLimit, type PreviewLimit } from "./previewLimit"
import { blankSourceForItem } from "./focusSlots"
import type { PracticeItem } from "./practiceItem"

/** Failed checks on one document before "정답 보기" appears (plan §4.1). */
export const ANSWER_AFTER_RETRIES = 2

/**
 * How many editorial reviews a pass shows. A screen decision, so it lives
 * here and not in the engine (plan §3.2, the fix list's second item).
 */
export const REVIEWS_SHOWN = 3

export type HintStep = 0 | 1 | 2

export type SheetVerdict =
  | {
      kind: "retry"
      /** The last check, until the learner resets or undoes the draft. */
      source: string | null
      previewLimit?: PreviewLimit
      /** Grows with every check so the editor can re-flag the same line. */
      id: number
      /** The authored feedback, used when the engine gives no key. */
      message: string
      messageKey?: EngineMessageKey | "close-tilde-fence"
      /** 1-based source lines the first failed check points at, when known. */
      lines: FlaggedLineRange | null
      /**
       * The lines of every failed check, which decide the slots the cursor
       * is sent to; null when the engine could not place every failure.
       */
      failedLines: readonly FlaggedLineRange[] | null
    }
  | {
      kind: "pass"
      previewLimit?: PreviewLimit
      id: number
      /** The draft that passed, kept for the side-by-side render. */
      source: string
      nonDefaultStart?: boolean
      reviews: readonly string[]
    }

function lineNumberAt(source: string, offset: number): number {
  let line = 1
  for (let index = 0; index < offset && index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10) line += 1
  }
  return line
}

// Fill mode preserves line numbers even when an unclosed block swallows
// the rest of the document and the engine cannot align its observed range.
function missingClosingFence(
  problem: GradableProblem,
  evaluation: MatchFailure,
  draft: string,
  guides: MarkdownBlankGuideSource,
) {
  const failure = evaluation.failures.find(
    ({ check }) => check.kind === "code-block" && check.requireClosedFence,
  )
  const range = failure?.diagnostic?.expectedRange
  if (!failure || !range) return null

  const first = lineNumberAt(problem.target, range.start)
  const last = lineNumberAt(problem.target, range.end - 1)
  const slots = alignMarkSlots(draft, guides)
  const fences = slots?.filter((slot) => slot.markers === "```")
  const open = fences?.find((slot) => lineNumberAt(draft, slot.from) === first)
  const close = fences?.find((slot) => lineNumberAt(draft, slot.from) === last)
  if (!open || !close) return null
  const marker = draft.slice(open.from, open.to)
  if (marker !== open.expected && marker !== "~~~") return null
  const typed = draft.slice(close.from, close.to)
  if (typed && (marker !== "~~~" || (typed !== "~" && typed !== "~~"))) return null

  // Only collapse additional failures if closing this block resolves them.
  if (evaluation.failures.length > 1) {
    const closed = draft.slice(0, close.from) + marker + draft.slice(close.to)
    if (evaluateProblem(problem, closed).status !== "matched") return null
  }
  return { failure, marker, line: { from: last, to: last } }
}

/**
 * The lines the verdict names: the block the engine matched against the
 * failed check, as a line range. The engine diagnoses against the target's
 * block order, so a freely written document often yields no range (plan
 * §3.2); the verdict then shows the sentence alone.
 */
function linesOfFailure(
  problem: GradableProblem,
  failure: MatchFailureItem,
  checkedSource: string,
): FlaggedLineRange | null {
  const diagnostic =
    failure.diagnostic ??
    diagnoseMatchFailure(problem, failure.check, createEvaluationContext(checkedSource), 0)
  const range = diagnostic.observedRange
  if (!range) return null
  // The range end sits just past the block; back up one so a block that ends
  // in a newline is not counted into the following line.
  const lastOffset = Math.max(range.start, range.end - 1)
  return {
    from: lineNumberAt(checkedSource, range.start),
    to: lineNumberAt(checkedSource, lastOffset),
  }
}

export function failureLines(
  problem: GradableProblem,
  evaluation: MatchFailure,
  source: string,
): FlaggedLineRange | null {
  const first = evaluation.failures[0]
  if (!first) return null
  return linesOfFailure(problem, first, evaluation.checkedSource ?? source)
}

/**
 * The lines of every failed check, not only the one the verdict names. Null
 * when any failed check has no line: the failures then cover more of the
 * document than the known lines say.
 */
export function allFailureLines(
  problem: GradableProblem,
  evaluation: MatchFailure,
  source: string,
  fill?: { guides: MarkdownBlankGuideSource; headings: EvaluationContext["headings"] },
): FlaggedLineRange[] | null {
  const checkedSource = evaluation.checkedSource ?? source
  const lines: FlaggedLineRange[] = []
  for (const failure of evaluation.failures) {
    const { check } = failure
    if (
      fill && check.kind === "block-count" && check.block === "heading" &&
      check.depth === 2 && check.scope.kind === "document" && !check.recursive &&
      failure.diagnostic?.reason === "missing"
    ) {
      // Fill slots keep their line numbers even when a missing ## merges
      // paragraphs. Only claim exact lines if every section is accounted for.
      const { starterText, guides } = fill.guides
      const missing = new Set(guides
        .filter((guide) => guide.markers.trim() === "##")
        .map((guide) => lineNumberAt(starterText, guide.from)))
      if (missing.size !== check.min) return null
      for (const heading of fill.headings) {
        if (heading.depth !== 2) continue
        if (!heading.position || !missing.delete(heading.position.start.line)) return null
      }
      if (!missing.size) return null
      for (const line of missing) lines.push({ from: line, to: line })
      continue
    }
    const range = linesOfFailure(problem, failure, checkedSource)
    if (!range) return null
    lines.push(range)
  }
  return lines
}

export type SheetResult = {
  problemId: string
  passed: boolean
  previewLimit?: PreviewLimit
  /** The draft that was checked. */
  source: string
  /** Failed checks on this document before this one. */
  retriesBefore: number
}

export type PracticeSheet = {
  item: PracticeItem
  draft: string
  verdict: SheetVerdict | null
  retries: number
  hintStep: HintStep
  answerShown: boolean
  canShowAnswer: boolean
  blankPage: boolean
  showInvisibles: boolean
  /**
   * Fill mode: the mark positions that take input while the prose stays
   * fixed. Null on a blank page, which is a free text editor.
   */
  markSlots: MarkdownBlankGuideSource | null
  /** Present only on the second hint step in fill mode. */
  blankGuides: MarkdownBlankGuideSource | null
  changeDraft: (value: string) => void
  clearRetryPreview: () => void
  check: () => void
  advanceHint: () => void
  showAnswer: () => void
  setBlankPage: (blank: boolean) => void
  toggleInvisibles: () => void
}

function startingDraft(fill: MarkdownBlankGuideSource, blankPage: boolean): string {
  return blankPage ? "" : fill.starterText
}

/**
 * One document: the learner's draft and the real engine's verdict on it.
 * Nothing advances by itself; the learner reads the verdict and moves on
 * (plan §4.1, no auto-advance).
 */
export function usePracticeSheet(
  item: PracticeItem,
  options: {
    blankPage: boolean
    initialRetries?: number
    onBlankPageChange: (blank: boolean) => void
    onChecked: (result: SheetResult) => void
  },
): PracticeSheet {
  const { problem } = item
  // Fill mode leaves blank only the marks this document practises; the
  // others are already written, so the first check is about this mark.
  const guides = useMemo(() => blankSourceForItem(item), [item])
  const [draft, setDraft] = useState(() =>
    item.openingKey
      ? item.openingKey + guides.starterText
      : startingDraft(guides, options.blankPage),
  )
  const [verdict, setVerdict] = useState<SheetVerdict | null>(null)
  const [retries, setRetries] = useState(options.initialRetries ?? 0)
  const [hintStep, setHintStep] = useState<HintStep>(0)
  const [answerShown, setAnswerShown] = useState(false)
  const [showInvisibles, setShowInvisibles] = useState(false)
  // The mode this document started in; switching modes only resets a draft
  // nobody has touched, so typed work is never thrown away.
  const [startedBlank, setStartedBlank] = useState(!item.openingKey && options.blankPage)
  const verdictCount = useRef(0)
  // The editor can report a change and run the check shortcut inside the
  // same key event, before React re-renders; the check reads this ref so it
  // always grades what is on screen.
  const draftRef = useRef(draft)
  const onCheckedRef = useRef(options.onChecked)
  onCheckedRef.current = options.onChecked

  const check = useCallback(() => {
    const draft = draftRef.current
    const context = createEvaluationContext(draft)
    const evaluation = evaluateProblem(problem, context)
    verdictCount.current += 1
    const id = verdictCount.current
    setHintStep(0)
    const passed = evaluation.status === "matched"
    const limit = previewLimit(context.root)
    onCheckedRef.current({
      problemId: problem.id,
      passed,
      source: draft,
      previewLimit: limit,
      retriesBefore: retries,
    })
    if (evaluation.status === "matched") {
      setAnswerShown(false)
      setVerdict({
        kind: "pass",
        id,
        source: draft,
        previewLimit: limit,
        nonDefaultStart: item.marks.includes("ordered-list") &&
          context.blocks.some(
            (node) => node.type === "list" && node.ordered && node.start !== 1,
          ),
        reviews: evaluation.reviewItems.slice(0, REVIEWS_SHOWN).map((review) => review.message),
      })
      return
    }
    const closing = startedBlank ? null : missingClosingFence(problem, evaluation, draft, guides)
    const feedback = closing?.failure ?? evaluation
    setRetries((count) => count + 1)
    setVerdict({
      kind: "retry",
      id,
      source: draft.trim() ? draft : null,
      previewLimit: limit,
      message: feedback.message,
      messageKey: closing?.marker === "~~~" ? "close-tilde-fence" : feedback.messageKey,
      lines: closing?.line ?? failureLines(problem, evaluation, draft),
      failedLines: closing ? [closing.line] : allFailureLines(
        problem, evaluation, draft, startedBlank ? undefined : { guides, headings: context.headings },
      ),
    })
  }, [problem, retries, item.marks, startedBlank, guides])

  const changeDraft = useCallback((value: string) => {
    draftRef.current = value
    setDraft(value)
    // A failed verdict stays while the learner fixes the draft in place; a
    // passed one is about the exact text that passed, so editing withdraws it.
    setVerdict((current) => (current?.kind === "pass" ? null : current))
  }, [])

  const clearRetryPreview = useCallback(() => {
    setVerdict((current) =>
      current?.kind === "retry" && current.source !== null ? { ...current, source: null } : current,
    )
  }, [])

  const setBlankPage = useCallback(
    (blank: boolean) => {
      options.onBlankPageChange(blank)
      if (draftRef.current !== startingDraft(guides, startedBlank)) return
      setStartedBlank(blank)
      draftRef.current = startingDraft(guides, blank)
      setDraft(draftRef.current)
      clearRetryPreview()
    },
    [options, guides, startedBlank, clearRetryPreview],
  )

  return {
    item,
    draft,
    verdict,
    retries,
    hintStep,
    answerShown,
    canShowAnswer: retries >= ANSWER_AFTER_RETRIES && !answerShown,
    blankPage: options.blankPage,
    showInvisibles,
    markSlots: startedBlank ? null : guides,
    blankGuides: hintStep === 2 && !startedBlank ? guides : null,
    changeDraft,
    clearRetryPreview,
    check,
    advanceHint: useCallback(() => setHintStep((step) => ((step + 1) % 3) as HintStep), []),
    showAnswer: useCallback(() => setAnswerShown(true), []),
    setBlankPage,
    toggleInvisibles: useCallback(() => setShowInvisibles((shown) => !shown), []),
  }
}
