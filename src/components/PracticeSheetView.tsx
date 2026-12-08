import {
  Fragment,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import { setCurrentProblemId } from "../app/currentProblem"
import { MARK_EXAMPLES, MARKS, markNameKey, type MarkId } from "../app/marks"
import type { PracticeItem } from "../app/practiceItem"
import {
  type PracticeSheet,
  type SheetResult,
  type SheetVerdict,
  usePracticeSheet,
} from "../app/practiceSheet"
import type { FlaggedLineRange } from "../editor/flaggedLine"
import type { MarkdownBlankGuideSource } from "../editor/markdownBlankGuides"
import type { RowMark } from "../editor/reviewRows"
import type { TextKey } from "../i18n/ko"
import type { Translate } from "../i18n/text"
import { useText } from "../i18n/useText"
import { type LangProgress, markState } from "../progress/learning"
import { InlineCode } from "./InlineCode"
import {
  type FlaggedSourceLines,
  MarkdownSourceEditor,
} from "./MarkdownSourceEditor"
import { getPlatformFamily, resolveActionShortcut } from "./keyboardShortcut"
import { RenderedDocumentBody } from "./RenderedDocument"
import { useRenderLabels } from "./useRenderLabels"
import { useRowAlignment } from "./useRowAlignment"

const navigatorLike = typeof navigator === "undefined" ? {} : navigator

function markNames(marks: readonly MarkId[], t: Translate): string {
  return marks.map((mark) => t(markNameKey(mark))).join(t("mark.separator"))
}

function markSyntax(mark: MarkId, t: Translate): string {
  const example = MARK_EXAMPLES[mark]
  return example.startsWith("markExample.") ? t(example as TextKey) : example
}

function Chevron() {
  return (
    <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 14 14" width="14">
      <path
        d="M5.5 3 9.5 7l-4 4"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  )
}

function Instruction({
  sheet,
  showTeaching,
  showSlotHelp,
  onAnother,
}: {
  sheet: PracticeSheet
  showTeaching: boolean
  showSlotHelp: boolean
  onAnother: () => void
}) {
  const { t } = useText()
  const { problem, marks } = sheet.item
  return (
    <div className="rd-instruction-block">
      <div className="rd-instruction-block__text">
        <p className="rd-instruction" data-testid="instruction">
          {problem.prompt} {t("practice.instructionMarks")}{" "}
          <strong>{markNames(marks, t)}</strong>
        </p>
        {showTeaching ? (
          <p className="rd-teaching" data-testid="teaching">
            <InlineCode text={problem.teaching.howTo} />
          </p>
        ) : null}
        {showSlotHelp && sheet.markSlots ? (
          <p className="rd-teaching" data-testid="slot-help">
            {t("practice.slotHelp")}
          </p>
        ) : null}
      </div>
      <button
        className="rd-btn rd-btn--ghost rd-btn--quiet"
        data-testid="another"
        onClick={onAnother}
        type="button"
      >
        {t("practice.another")}
        <Chevron />
      </button>
    </div>
  )
}

function MyRenderPanel({ source }: { source: string }) {
  const { t } = useText()
  const headingId = useId()
  const labels = useRenderLabels()
  return (
    <section
      aria-labelledby={headingId}
      className="rd-panel rd-mine"
      data-testid="rd-mine"
    >
      <h2 className="rd-panel__title" id={headingId}>
        {t("practice.mine")}
      </h2>
      <div className="rd-doc">
        <RenderedDocumentBody labels={labels} source={source} />
      </div>
    </section>
  )
}

function flaggedLinesOf(
  verdict: SheetVerdict | null,
): FlaggedSourceLines | null {
  return verdict?.kind === "retry"
    ? { lines: verdict.lines, failedLines: verdict.failedLines, key: verdict.id }
    : null
}

/**
 * Focus policy: on a desktop (fine pointer, a wide screen) the editor takes
 * focus when a document opens, so the learner can type at once. On a phone
 * it does not: the keyboard would rise and cover the goal on the first view.
 */
function shouldFocusEditor(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(pointer: fine) and (min-width: 768px)").matches === true
  )
}

/** How many mark slots sit on each line of the fill-mode draft. */
function slotsByLine(fill: MarkdownBlankGuideSource): Map<number, number> {
  const counts = new Map<number, number>()
  const text = fill.starterText
  let line = 1
  let offset = 0
  const guides = [...fill.guides].sort((a, b) => a.from - b.from)
  for (const guide of guides) {
    for (; offset < guide.from && offset < text.length; offset += 1) {
      if (text.charCodeAt(offset) === 10) line += 1
    }
    counts.set(line, (counts.get(line) ?? 0) + 1)
  }
  return counts
}

function linesOf(ranges: readonly FlaggedLineRange[]): Set<number> {
  const lines = new Set<number>()
  for (const range of ranges) {
    for (let line = range.from; line <= range.to; line += 1) lines.add(line)
  }
  return lines
}

type CheckMarks = {
  marks: ReadonlyMap<number, RowMark>
  /** Slot counts, when every failure has a place to count from. */
  counts: { right: number; redo: number } | null
}

/**
 * What the last check says about each line. In fill mode the lines are the
 * ones with slots: a slot on a failed line is to redo, the rest are right
 * (the editor already sends the cursor to every failed slot, so this says
 * nothing new). On a blank page only the failed lines are marked.
 */
function checkMarks(
  verdict: SheetVerdict | null,
  markSlots: MarkdownBlankGuideSource | null,
): CheckMarks {
  if (!verdict) return { marks: new Map(), counts: null }
  const slots = markSlots ? slotsByLine(markSlots) : null
  const marks = new Map<number, RowMark>()
  if (verdict.kind === "pass") {
    if (!slots) return { marks, counts: null }
    let right = 0
    for (const [line, count] of slots) {
      marks.set(line, "right")
      right += count
    }
    return { marks, counts: { right, redo: 0 } }
  }
  const failed = linesOf(
    verdict.failedLines ?? (verdict.lines ? [verdict.lines] : []),
  )
  const failedSlotLines = slots ? [...failed].filter((line) => slots.has(line)) : []
  if (!slots || failedSlotLines.length === 0) {
    for (const line of failed) marks.set(line, "redo")
    return { marks, counts: null }
  }
  let right = 0
  let redo = 0
  for (const [line, count] of slots) {
    if (failed.has(line)) {
      marks.set(line, "redo")
      redo += count
    } else if (verdict.failedLines) {
      marks.set(line, "right")
      right += count
    }
  }
  return { marks, counts: verdict.failedLines ? { right, redo } : null }
}

/**
 * The review sheet (variant 1, Jiwon 2026-12-08): the goal and the source on
 * one sheet, a shared line gutter between them, each source line beside the
 * goal line it writes. The line a failed check names gets a band across the
 * whole sheet.
 */
function ReviewSheet({
  sheet,
  onNext,
  focusOnOpen,
}: {
  sheet: PracticeSheet
  onNext: (fromKeyboard: boolean) => void
  focusOnOpen: boolean
}) {
  // Desktop policy, or the learner arrived here by keyboard from the last
  // document's editor. Read once, when the document opens.
  const [takeFocus] = useState(() => focusOnOpen || shouldFocusEditor())
  const { t } = useText()
  const labels = useRenderLabels()
  const targetHeadingId = useId()
  const editorHeadingId = useId()
  const sheetRef = useRef<HTMLDivElement>(null)
  const targetRef = useRef<HTMLDivElement>(null)
  const bandRef = useRef<HTMLDivElement>(null)
  const { extension, setMarks } = useRowAlignment({ sheetRef, targetRef, bandRef })
  const { target } = sheet.item.problem

  const { verdict, markSlots } = sheet
  const check = useMemo(() => checkMarks(verdict, markSlots), [verdict, markSlots])
  useEffect(() => {
    setMarks(check.marks)
  }, [check])

  const goal = useMemo(
    () => <RenderedDocumentBody labels={labels} lineAnchors source={target} />,
    [labels, target],
  )

  return (
    <div className="rd-review" data-testid="rd-review" ref={sheetRef}>
      <div aria-hidden="true" className="rd-review__band" hidden ref={bandRef} />
      <div className="rd-review__head rd-review__head--target">
        <h2 className="rd-review__label" id={targetHeadingId}>
          {t("practice.target")}
        </h2>
        <span className="rd-review__note">{t("practice.targetNote")}</span>
      </div>
      <div aria-hidden="true" className="rd-review__head rd-review__head--gutter">
        <span className="rd-review__note">{t("practice.gutter")}</span>
      </div>
      <div className="rd-review__head rd-review__head--editor">
        <h2 className="rd-review__label" id={editorHeadingId}>
          {t("practice.editor")}
        </h2>
        {sheet.markSlots ? (
          <span className="rd-review__note rd-review__note--wide">
            {t("practice.editorNote")}
          </span>
        ) : null}
        <div aria-label={t("editor.options")} className="rd-editor__options" role="group">
          <button
            aria-label={t("editor.blankPage")}
            aria-pressed={sheet.blankPage}
            className="rd-mode"
            data-testid="blank-page-toggle"
            onClick={() => sheet.setBlankPage(!sheet.blankPage)}
            type="button"
          >
            <span aria-hidden="true" className="rd-mode__part" data-on={!sheet.blankPage}>
              {t("editor.fill")}
            </span>
            <span aria-hidden="true" className="rd-mode__part" data-on={sheet.blankPage}>
              {t("editor.blankPage")}
            </span>
          </button>
          <button
            aria-pressed={sheet.showInvisibles}
            className="rd-check"
            data-testid="invisibles-toggle"
            onClick={sheet.toggleInvisibles}
            type="button"
          >
            <span aria-hidden="true" className="rd-check__box" />
            {t("editor.invisibles")}
          </button>
        </div>
      </div>
      <section
        aria-labelledby={targetHeadingId}
        className="rd-review__target"
        data-testid="rd-target"
      >
        <div className="rd-doc" ref={targetRef}>
          {goal}
        </div>
        {sheet.answerShown ? (
          <pre
            aria-label={t("practice.answer")}
            className="rd-answer"
            data-testid="rd-answer"
          >
            <code>{target}</code>
          </pre>
        ) : null}
      </section>
      <section
        aria-labelledby={editorHeadingId}
        className="rd-review__editor rd-editor"
        data-testid="rd-editor"
      >
        <MarkdownSourceEditor
          active={takeFocus}
          blankGuides={sheet.blankGuides}
          escapeHint={t("editor.escapeHint")}
          extensions={extension}
          flaggedLines={flaggedLinesOf(sheet.verdict)}
          label={t("practice.editor")}
          markSlots={sheet.markSlots}
          onChange={sheet.changeDraft}
          // 통과한 뒤에는 같은 단축키가 판정 바의 "다음 장"과 같은 일을 한다.
          onCheck={sheet.verdict?.kind === "pass" ? () => onNext(true) : sheet.check}
          placeholder={t("editor.placeholder")}
          showInvisibles={sheet.showInvisibles}
          value={sheet.draft}
        />
      </section>
      <div className="rd-review__foot rd-review__foot--target">{t("practice.docEnd")}</div>
      <div className="rd-review__foot rd-review__foot--editor">
        {check.counts ? (
          <>
            <span className="rd-review__count" data-mark="right">
              {t("practice.slotsRight", { count: check.counts.right })}
            </span>
            {check.counts.redo > 0 ? (
              <span className="rd-review__count" data-mark="redo">
                {t("practice.slotsRedo", { count: check.counts.redo })}
              </span>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  )
}

/** The first hint names the marks; they render as code, not as backticks. */
function markHint(sheet: PracticeSheet, t: Translate): ReactNode {
  const [before = "", after = ""] = t("hint.marks", { marks: "\u0000" }).split("\u0000")
  return (
    <>
      {before}
      {sheet.item.marks.map((mark, index) => (
        <Fragment key={mark}>
          {index > 0 ? " " : null}
          <code>{markSyntax(mark, t)}</code>
        </Fragment>
      ))}
      {after}
    </>
  )
}

type Status = {
  /** The lines a failed check names, shown as a tag before the sentence. */
  where?: string
  text: string
}

function statusOf(sheet: PracticeSheet, t: Translate): Status {
  const { problem, marks } = sheet.item
  if (sheet.hintStep === 2) {
    return { text: problem.hints[2] ?? problem.hints[0] }
  }
  const { verdict } = sheet
  if (!verdict) return { text: "" }
  if (verdict.kind === "retry") {
    const message = verdict.messageKey
      ? t(`engine.${verdict.messageKey}`)
      : verdict.message
    if (!verdict.lines) return { text: message }
    const where =
      verdict.lines.from === verdict.lines.to
        ? t("verdict.lineOne", { line: verdict.lines.from })
        : t("verdict.lineRange", {
            from: verdict.lines.from,
            to: verdict.lines.to,
          })
    return { where, text: message }
  }
  const passed = t("verdict.pass", { marks: markNames(marks, t) })
  const review = verdict.reviews[0]
  return { text: review ? `${passed} ${review}` : passed }
}

/**
 * The status line. A named line reads as a tag; screen readers and copied
 * text still get "3번째 줄: …" from the hidden separator.
 */
function StatusText({ status, t }: { status: Status; t: Translate }) {
  if (!status.where) return <InlineCode text={status.text} />
  // "{where}: {message}" in the reader's language, cut around the two parts.
  const pattern = t("verdict.withLines", { where: "\u0000", message: "\u0001" })
  const [before = "", rest = ""] = pattern.split("\u0000")
  const [between = "", after = ""] = rest.split("\u0001")
  return (
    <>
      {before ? <span className="visually-hidden">{before}</span> : null}
      <span className="rd-bar__where">
        <svg aria-hidden="true" fill="none" height="12" viewBox="0 0 12 12" width="12">
          <path
            d="M3 3l6 6M9 3 3 9"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.6"
          />
        </svg>
        {status.where}
      </span>
      <span className="visually-hidden">{between}</span>
      <InlineCode text={status.text} />
      {after ? <span className="visually-hidden">{after}</span> : null}
    </>
  )
}

function hintLabel(sheet: PracticeSheet, t: Translate): string {
  if (sheet.hintStep === 0) return t("bar.hint")
  if (sheet.hintStep === 1) return t("bar.hintMore")
  return t("bar.hintClose")
}

function VerdictBar({
  sheet,
  nextLabel,
  onNext,
}: {
  sheet: PracticeSheet
  nextLabel: string
  onNext: (fromKeyboard: boolean) => void
}) {
  const { t } = useText()
  const passed = sheet.verdict?.kind === "pass"
  const tone = sheet.hintStep > 0 ? "hint" : (sheet.verdict?.kind ?? "idle")
  const shortcut = resolveActionShortcut(navigatorLike)
  const keyLabel = getPlatformFamily(navigatorLike) === "apple" ? "⌘↩" : "Ctrl+↩"

  return (
    <div
      className={`rd-bar rd-bar--${tone} rd-bar--mobile-fixed`}
      data-testid="rd-bar"
      data-tone={tone}
    >
      <div className="rd-bar__inner">
        <p
          aria-atomic="true"
          aria-live="polite"
          className="rd-bar__status"
          data-testid="rd-status"
          role="status"
        >
          {sheet.hintStep === 1 ? (
            markHint(sheet, t)
          ) : (
            <StatusText status={statusOf(sheet, t)} t={t} />
          )}
          {sheet.hintStep === 0 &&
          sheet.verdict?.kind === "retry" &&
          sheet.markSlots ? (
            <span className="rd-bar__keys" data-testid="tab-hint">
              {" "}
              {t("verdict.tabHint")}
            </span>
          ) : null}
        </p>
        <div className="rd-bar__left">
          <button
            aria-pressed={sheet.hintStep > 0}
            className="rd-btn rd-btn--ghost"
            data-testid="hint"
            onClick={sheet.advanceHint}
            type="button"
          >
            {hintLabel(sheet, t)}
          </button>
          {sheet.canShowAnswer ? (
            <button
              className="rd-btn rd-btn--ghost"
              data-testid="show-answer"
              onClick={sheet.showAnswer}
              type="button"
            >
              {t("bar.showAnswer")}
            </button>
          ) : null}
        </div>
        {passed ? (
          <button
            aria-keyshortcuts={shortcut.ariaKeyShortcuts}
            className="rd-btn rd-btn--primary"
            data-testid="next"
            // A keyboard press reports no clicks (detail 0); only then does
            // the next editor take focus, so a tap does not raise a phone
            // keyboard.
            onClick={(event) => onNext(event.detail === 0)}
            type="button"
          >
            {nextLabel} <kbd aria-hidden="true">{keyLabel}</kbd>
          </button>
        ) : (
          <button
            aria-keyshortcuts={shortcut.ariaKeyShortcuts}
            className="rd-btn rd-btn--primary"
            data-testid="check"
            onClick={sheet.check}
            type="button"
          >
            {t("bar.check")} <kbd aria-hidden="true">{keyLabel}</kbd>
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * One document on the review sheet (variant 1, Jiwon 2026-12-08), the
 * verdict bar under the whole sheet; on a phone the goal and the editor
 * stack and the bar sticks to the bottom. A pass adds "what you wrote" under
 * the bar.
 */
export function PracticeSheetView({
  item,
  progress,
  blankPage,
  onBlankPageChange,
  onChecked,
  onNext,
  nextLabel,
  focusOnOpen,
  onAnother,
}: {
  item: PracticeItem
  progress: LangProgress
  blankPage: boolean
  onBlankPageChange: (blank: boolean) => void
  onChecked: (result: SheetResult) => void
  /** `fromKeyboard` asks the next document's editor to take focus. */
  onNext: (fromKeyboard: boolean) => void
  nextLabel: string
  /** Set when the learner moved here from the previous editor by keyboard. */
  focusOnOpen: boolean
  onAnother: () => void
}) {
  const sheet = usePracticeSheet(item, {
    blankPage,
    onBlankPageChange,
    onChecked,
  })
  // The teaching line belongs to marks the learner has not tried yet (plan
  // §4.1, removing the scaffold). Read once per document so it does not
  // vanish under the learner after their first check.
  const [showTeaching] = useState(() =>
    item.marks.some((mark) => markState(progress, mark) === "new"),
  )
  // The grey boxes are explained once, on a learner's first document: before
  // any mark has been tried, nothing else says what they are for.
  const [showSlotHelp] = useState(() =>
    MARKS.every((mark) => markState(progress, mark) === "new"),
  )

  useEffect(() => {
    setCurrentProblemId(item.problem.id)
    return () => setCurrentProblemId(undefined)
  }, [item.problem.id])

  const passedSource = sheet.verdict?.kind === "pass" ? sheet.verdict.source : null
  const myRender = useMemo(
    () => (passedSource === null ? null : <MyRenderPanel source={passedSource} />),
    [passedSource],
  )

  return (
    <>
      <Instruction
        onAnother={onAnother}
        sheet={sheet}
        showSlotHelp={showSlotHelp}
        showTeaching={showTeaching}
      />
      <ReviewSheet focusOnOpen={focusOnOpen} onNext={onNext} sheet={sheet} />
      <VerdictBar nextLabel={nextLabel} onNext={onNext} sheet={sheet} />
      {myRender}
    </>
  )
}
