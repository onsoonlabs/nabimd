import { EditorView } from "@codemirror/view"
import { Check, Shuffle } from "lucide-react"
import {
  Fragment,
  type RefObject,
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
import { describePuzzleGroup, describePuzzlePlace, type Translate } from "../i18n/text"
import { useText } from "../i18n/useText"
import { type LangProgress, markState } from "../progress/learning"
import { jumpSlotsOf, markSlotsOf, puzzleCursor, type JumpSlot } from "../editor/markSlots"
import { InlineCode } from "./InlineCode"
import { focusOnMount } from "./focusOnMount"
import { useMarkdownKeys } from "./MarkdownKeys"
import { type FlaggedSourceLines, MarkdownSourceEditor } from "./MarkdownSourceEditor"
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

// Tab, on-screen keys and failed checks all scroll through CodeMirror.
// Leave room for the sticky controls even when feedback wraps.
const practiceScrollMargins = EditorView.scrollMargins.of((view) => {
  const feedback = pinnedFeedback()
  if (!feedback && window.matchMedia?.("(max-height: 500px)").matches) return null
  const app = view.dom.closest(".rd")
  const height = (selector: string) => app?.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0
  const bottom = feedback ? innerHeight - feedback.getBoundingClientRect().top : height(".rd-bar")
  return { top: height(".rd-header") + 8, bottom: bottom + 8 }
})

function pinnedFeedback() {
  const feedback = document.querySelector<HTMLElement>(".puzzle-feedback")
  return feedback?.style.position === "sticky" ? feedback : null
}

// React runs the ref cleanup when retry ends or the status element is replaced.
function pinRetryFeedback(message: HTMLParagraphElement | null) {
  const feedback = message?.closest<HTMLElement>(".puzzle-feedback")
  const review = feedback?.closest<HTMLElement>(".rd-review")
  const bar = review?.nextElementSibling
  const editor = review?.querySelector(".rd-review__editor")
  if (!message?.textContent || !feedback || !review || !(bar instanceof HTMLElement) || !editor) return

  const viewport = window.visualViewport
  const paint = () => {
    const stuck = feedback.getBoundingClientRect().top < editor.getBoundingClientRect().bottom - 1
    feedback.style.backgroundColor = stuck ? "var(--card)" : ""
  }
  const update = () => {
    const keyboard = viewport ? innerHeight - viewport.height - viewport.offsetTop : 0
    const keypad = getComputedStyle(bar).position === "relative" ? 0 : bar.offsetHeight
    feedback.style.bottom = `${Math.max(keyboard, keypad)}px`
    const compact = keyboard > 0 || innerHeight <= 500
    message.style.maxHeight = compact ? "min(3lh, 20dvh)" : ""
    message.style.overflow = compact ? "auto" : ""
    // Let the sticky item travel across the editor while reserving its own row.
    const grid = getComputedStyle(review).display === "grid"
    feedback.style.gridRow = grid ? "2 / 4" : ""
    feedback.style.alignSelf = grid ? "end" : ""
    review.style.gridTemplateRows = grid ? `auto auto ${feedback.offsetHeight}px` : ""
    paint()
  }
  feedback.style.position = "sticky"
  feedback.style.zIndex = "3"
  update()
  // Added lines move the editor under the message without a scroll or a resize.
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((entries) =>
    entries.every((entry) => entry.target === editor) ? paint() : update(),
  )
  observer?.observe(bar)
  observer?.observe(feedback)
  observer?.observe(editor)
  window.addEventListener("scroll", paint)
  window.addEventListener("resize", update)
  viewport?.addEventListener("resize", update)
  viewport?.addEventListener("scroll", update)
  return () => {
    observer?.disconnect()
    window.removeEventListener("scroll", paint)
    window.removeEventListener("resize", update)
    viewport?.removeEventListener("resize", update)
    viewport?.removeEventListener("scroll", update)
    message.style.maxHeight = ""
    message.style.overflow = ""
    feedback.removeAttribute("style")
    review.style.gridTemplateRows = ""
  }
}

function practiceBounds() {
  const top = document.querySelector(".rd-header")?.getBoundingClientRect().bottom ?? 0
  const bottom = Math.min(
    innerHeight,
    pinnedFeedback()?.getBoundingClientRect().top ?? innerHeight,
    document.querySelector(".rd-bar")?.getBoundingClientRect().top ?? innerHeight,
  )
  return { top, bottom }
}

type Cursor = ReturnType<typeof puzzleCursor>

function jumpLabel({ slot, filled }: JumpSlot, passed: boolean, t: Translate) {
  const count = (slot.expected ?? slot.markers).length
  return t("puzzle.jump", {
    number: slot.id + 1,
    where: describePuzzleGroup(slot, t),
    // A pass can use another marker, such as __ for **, that leaves the tiles unmatched.
    state: t(
      passed || filled >= count ? "puzzle.filled" : filled === 0 ? "puzzle.empty" : "puzzle.partial",
    ),
  })
}

function Instruction({
  cursor,
  sheet,
  showTeaching,
  showSlotHelp,
  onAnother,
}: {
  cursor: Cursor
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
        <h1 className="puzzle-title">
          {t(sheet.markSlots ? "puzzle.title" : "puzzle.write", { marks: markNames(marks, t) })}
        </h1>
        <p className="puzzle-lead">
          {sheet.markSlots && problem.id === "ko-heading-moa-memo-readme"
            ? t(cursor?.line === 3 ? "puzzle.install" : "puzzle.initial")
            : problem.prompt}
        </p>
        <details className="puzzle-tips">
          <summary>{t("puzzle.tips")}</summary>
          <p className="rd-instruction" data-testid="instruction">
            {problem.prompt} {t("practice.instructionMarks")} <strong>{markNames(marks, t)}</strong>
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
        </details>
      </div>
      <button
        aria-label={t("practice.another")}
        className="rd-btn rd-btn--ghost rd-btn--quiet"
        data-testid="another"
        onClick={onAnother}
        type="button"
      >
        <span>{t("practice.another")}</span>
        <Shuffle aria-hidden="true" size={18} />
      </button>
    </div>
  )
}

function MyRenderPanel({
  source,
  retry,
  previewLimit,
}: {
  source: string
  retry: boolean
  previewLimit: SheetVerdict["previewLimit"]
}) {
  const { t } = useText()
  const headingId = useId()
  const labels = useRenderLabels()
  return (
    <section aria-labelledby={headingId} className="rd-panel rd-mine" data-testid="rd-mine">
      <h2 className="rd-panel__title" id={headingId}>
        {t("practice.mine")}
      </h2>
      {retry && !previewLimit && (
        <p className="rd-note">
          {t("practice.lastCheck")}
          <span className="rd-mine__expand">
            {" "}
            {t("practice.expandGoal", { button: t("puzzle.all") })}
          </span>
        </p>
      )}
      <div className="rd-doc">
        {previewLimit ? (
          <p>{t(previewLimit)}</p>
        ) : (
          <RenderedDocumentBody labels={labels} source={source} />
        )}
      </div>
    </section>
  )
}

function flaggedLinesOf(verdict: SheetVerdict | null): FlaggedSourceLines | null {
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
    window.matchMedia?.("(pointer: fine) and (min-width: 1024px)").matches === true
  )
}

/** Lines containing at least one mark slot. */
function slotLines(fill: MarkdownBlankGuideSource): Set<number> {
  const lines = new Set<number>()
  const text = fill.starterText
  let line = 1
  let offset = 0
  const guides = [...fill.guides].sort((a, b) => a.from - b.from)
  for (const guide of guides) {
    for (; offset < guide.from && offset < text.length; offset += 1) {
      if (text.charCodeAt(offset) === 10) line += 1
    }
    lines.add(line)
  }
  return lines
}

function linesOf(ranges: readonly FlaggedLineRange[]): Set<number> {
  const lines = new Set<number>()
  for (const range of ranges) {
    for (let line = range.from; line <= range.to; line += 1) lines.add(line)
  }
  return lines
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
): ReadonlyMap<number, RowMark> {
  const marks = new Map<number, RowMark>()
  if (!verdict) return marks
  const slots = markSlots ? slotLines(markSlots) : null
  if (verdict.kind === "pass") {
    for (const line of slots ?? []) marks.set(line, "right")
    return marks
  }
  const failed = linesOf(verdict.failedLines ?? (verdict.lines ? [verdict.lines] : []))
  if (!slots || ![...failed].some((line) => slots.has(line))) {
    for (const line of failed) marks.set(line, "redo")
  } else {
    for (const line of slots) {
      if (failed.has(line)) marks.set(line, "redo")
      else if (verdict.failedLines) marks.set(line, "right")
    }
  }
  return marks
}

/**
 * The review sheet (variant 1, Jiwon 2026-12-08): the goal and the source on
 * one sheet, a shared line gutter between them, each source line beside the
 * goal line it writes. The line a failed check names gets a band across the
 * whole sheet.
 */
function ReviewSheet({
  cursor,
  onCursor,
  neededKey,
  status,
  viewRef,
  sheet,
  onNext,
  focusOnOpen,
}: {
  sheet: PracticeSheet
  onNext: (fromKeyboard: boolean) => void
  cursor: Cursor
  onCursor: (cursor: Cursor) => void
  neededKey?: string
  status: ReactNode
  focusOnOpen: boolean
  viewRef: RefObject<EditorView | null>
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
  const { extension, setMarks } = useRowAlignment({ viewRef, sheetRef, targetRef, bandRef })
  const { target } = sheet.item.problem
  const { clearRetryPreview } = sheet
  const [expanded, setExpanded] = useState(false)
  const [jumpSlots, setJumpSlots] = useState<readonly JumpSlot[]>()
  const [follow] = useState(() =>
    EditorView.updateListener.of((update) => {
      const slots = jumpSlotsOf(update.state)
      if (slots !== jumpSlotsOf(update.startState)) setJumpSlots(slots)
      if (update.docChanged && update.transactions.some((tr) => tr.isUserEvent("undo"))) {
        clearRetryPreview()
      }
      if (
        update.selectionSet ||
        update.docChanged ||
        update.transactions.some((tr) => tr.reconfigured)
      ) {
        onCursor(puzzleCursor(update.view))
      }
    }),
  )
  const fill = sheet.markSlots !== null
  const passed = sheet.verdict?.kind === "pass"
  const folded = fill && !expanded && !sheet.answerShown && !passed
  useEffect(() => {
    const view = viewRef.current
    if (!view || !fill) return
    const line = cursor?.line ?? 1
    const anchors = [...(targetRef.current?.querySelectorAll<HTMLElement>("[data-line]") ?? [])]
    const fence = anchors.find((el) => el.tagName === "PRE" && Number(el.dataset.line) === line + 1)
    const nearest =
      fence ?? anchors.filter((el) => Number(el.dataset.line) <= line).at(-1) ?? anchors[0]
    for (const el of anchors) el.classList.toggle("goal-line", el === nearest)
    if (!cursor || sheet.verdict?.kind === "pass" || sheet.answerShown) return
    const frame = requestAnimationFrame(() => {
      const active = view.dom.querySelector(".cm-mark-slot--active")
      if (!active) return
      const r = active.getBoundingClientRect()
      const { top, bottom } = practiceBounds()
      if (r.bottom > bottom - 6 || r.top < top + 4) {
        const distance = r.bottom > bottom - 6 ? r.bottom - bottom + 26 : r.top - top - 26
        if (bottom - top >= r.height && typeof active.scrollIntoView === "function")
          window.scrollBy(0, distance)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [cursor, fill, expanded, sheet.verdict, sheet.answerShown, sheet.draft, viewRef])

  const { verdict, markSlots } = sheet
  const check = useMemo(() => checkMarks(verdict, markSlots), [verdict, markSlots])
  useEffect(() => {
    setMarks(check)
  }, [check])

  const goal = useMemo(
    () => <RenderedDocumentBody labels={labels} lineAnchors source={target} />,
    [labels, target],
  )

  return (
    <div
      className="rd-review"
      data-passed={passed}
      data-fill={fill}
      data-folded={folded}
      data-headings={sheet.item.marks.length === 1 && sheet.item.marks[0] === "heading"}
      data-testid="rd-review"
      ref={sheetRef}
    >
      <div aria-hidden="true" className="rd-review__band" hidden ref={bandRef} />
      <div className="rd-review__head rd-review__head--target">
        <h2 className="rd-review__label" id={targetHeadingId}>
          {t("practice.target")}
        </h2>
        {fill && !passed && !sheet.answerShown && (
          <button
            className="rd-link puzzle-expand"
            type="button"
            aria-expanded={!folded}
            onClick={() => {
              setExpanded(!expanded)
              viewRef.current?.requestMeasure()
            }}
          >
            {t(folded ? "puzzle.all" : "puzzle.one")}
          </button>
        )}
      </div>
      <div aria-hidden="true" className="rd-review__head rd-review__head--gutter">
        <span className="rd-review__note">{t("practice.gutter")}</span>
      </div>
      <div className="rd-review__head rd-review__head--editor">
        <h2 className="rd-review__label" id={editorHeadingId}>
          {t("practice.editor")}
        </h2>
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
            ref={focusOnMount}
            role="region"
            tabIndex={-1}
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
          extensions={[extension, practiceScrollMargins, follow]}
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
      <div className="puzzle-feedback">
        {status}
        {cursor && (
          <span className="visually-hidden" aria-live="polite" aria-atomic="true">
            {describePuzzlePlace(cursor, t) + (neededKey ? `. ${neededKey}` : "")}
          </span>
        )}
      </div>
      {expanded && markSlots && (
        <div className="puzzle-jump">
          {jumpSlots?.map((jump) => (
            <button
              key={jump.slot.id}
              type="button"
              aria-label={jumpLabel(jump, verdict?.kind === "pass", t)}
              aria-pressed={cursor?.index === jump.slot.id}
              onClick={() => {
                const view = viewRef.current
                const current = view && markSlotsOf(view)[jump.slot.id]
                if (view && current) view.dispatch({ selection: { anchor: current.to } })
                setExpanded(false)
              }}
            >
              {jump.slot.id + 1}
            </button>
          ))}
        </div>
      )}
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
    const message = verdict.messageKey ? t(`engine.${verdict.messageKey}`) : verdict.message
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
  const review = verdict.nonDefaultStart ? t("verdict.listStart") : verdict.reviews[0]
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
  reward,
  keypad,
  sheet,
  nextLabel,
  onNext,
}: {
  reward?: ReactNode
  keypad: ReactNode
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
    <div className={`rd-bar rd-bar--${tone}`} data-testid="rd-bar" data-tone={tone}>
      <div className="rd-bar__inner">
        {keypad}
        {passed && reward}
        {!passed && (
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
        )}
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
            <Check aria-hidden="true" /> {t("bar.check")} <kbd aria-hidden="true">{keyLabel}</kbd>
          </button>
        )}
      </div>
    </div>
  )
}

/**
 * One document on the open workbook, the
 * verdict bar under the whole sheet; on a phone the goal and the editor
 * stack and the bar sticks to the bottom. A check adds "what you wrote" under
 * the bar.
 */
export function PracticeSheetView({
  reward,
  item,
  initialRetries,
  progress,
  blankPage,
  onBlankPageChange,
  onChecked,
  onNext,
  nextLabel,
  focusOnOpen,
  onAnother,
}: {
  reward?: ReactNode
  item: PracticeItem
  initialRetries?: number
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
  const [cursor, setCursor] = useState<Cursor>(null)
  const { t } = useText()
  const viewRef = useRef<EditorView | null>(null)
  const sheet = usePracticeSheet(item, {
    blankPage,
    initialRetries,
    onBlankPageChange,
    onChecked,
  })
  // The teaching line belongs to marks the learner has not tried yet (plan
  // §4.1, removing the scaffold). Read once per document so it does not
  // vanish under the learner after their first check.
  const [showTeaching] = useState(() =>
    item.marks.some((mark) => markState(progress, mark) === "new"),
  )
  // The slots are explained once, on a learner's first document: before
  // any mark has been tried, nothing else says what they are for.
  const [showSlotHelp] = useState(() => MARKS.every((mark) => markState(progress, mark) === "new"))

  useEffect(() => {
    setCurrentProblemId(item.problem.id)
    return () => setCurrentProblemId(undefined)
  }, [item.problem.id])

  const { verdict } = sheet
  const checkedSource = verdict?.source
  const retry = verdict?.kind === "retry"
  const previewLimit = verdict?.previewLimit
  const myRender = useMemo(
    () => checkedSource ? (
      <MyRenderPanel source={checkedSource} retry={retry} previewLimit={previewLimit} />
    ) : null,
    [checkedSource, retry, previewLimit],
  )

  const helping = retry && sheet.hintStep === 0
  const help = helping ? cursor?.help : undefined
  const { keypad, announcement } = useMarkdownKeys(verdict?.kind === "pass" ? null : {
    highlight: help?.key,
    fill: Boolean(sheet.markSlots),
    marks: sheet.item.marks,
    viewRef,
  })
  const message =
    help?.key === "delete"
      ? t("puzzle.extra")
      : help?.key === "#" && help.count === 1
        ? t("puzzle.correct")
        : help?.key === " " && help.count === 1
          ? t("puzzle.space")
          : null
  const status = (
    <p
      aria-atomic="true"
      aria-live="polite"
      className="rd-bar__status"
      data-testid="rd-status"
      ref={retry ? pinRetryFeedback : null}
      role="status"
    >
      {sheet.hintStep === 1 ? (
        markHint(sheet, t)
      ) : helping && cursor?.resolved ? (
        t("puzzle.fixed")
      ) : message && sheet.item.marks[0] === "heading" ? (
        message
      ) : (
        <StatusText status={statusOf(sheet, t)} t={t} />
      )}
      {help && help.count > 0 && sheet.retries >= 2 && help.key !== "delete" && (
        <span> · {t("puzzle.amount", { count: help.count })}</span>
      )}
    </p>
  )

  return (
    <>
      <Instruction
        cursor={cursor}
        onAnother={onAnother}
        sheet={sheet}
        showSlotHelp={showSlotHelp}
        showTeaching={showTeaching}
      />
      <ReviewSheet
        cursor={cursor}
        onCursor={setCursor}
        neededKey={announcement}
        status={status}
        focusOnOpen={focusOnOpen}
        onNext={onNext}
        sheet={sheet}
        viewRef={viewRef}
      />
      <VerdictBar
        reward={reward}
        keypad={keypad}
        nextLabel={nextLabel}
        onNext={onNext}
        sheet={sheet}
      />
      {myRender}
    </>
  )
}
