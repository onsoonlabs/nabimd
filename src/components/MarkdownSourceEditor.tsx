import {
  defaultKeymap,
  history,
  historyKeymap,
  insertTab,
} from "@codemirror/commands"
import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
  type Transaction,
} from "@codemirror/state"
import { search, searchKeymap } from "@codemirror/search"
import {
  EditorView,
  keymap,
  placeholder,
} from "@codemirror/view"
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from "react"
import {
  enterFirstMarkSlot,
  markSlots,
  nextMarkSlot,
  previousMarkSlot,
  showFailedMarkSlots,
} from "../editor/markSlots"
import {
  type FlaggedLineRange,
  flaggedLines,
  setFlaggedLines,
} from "../editor/flaggedLine"
import { invisibleCharacters } from "../editor/invisibleCharacters"
import { wonSignToBacktick } from "../editor/koreanInput"
import {
  markdownBlankGuides,
  type MarkdownBlankGuideSource,
} from "../editor/markdownBlankGuides"
import { resolveReadlineNavigationKeymap } from "./editorKeyboard"
import { canTakeScreenFocus } from "./focusOnMount"
import { createActionKeyBindings } from "./keyboardShortcut"

const externalChange = Annotation.define<boolean>()
const isExternalChange = (transaction: Transaction) =>
  transaction.annotation(externalChange) === true
const e2eDocumentReaderKey = "__nabimdReadDocumentForE2E"
// Remote deployment E2E runs the production bundle. The webdriver gate keeps
// this same-page read-only bridge unavailable to ordinary browsing while
// avoiding CodeMirror private DOM fields in supported browser automation.
const exposeE2eDocument =
  typeof navigator !== "undefined" &&
  navigator.webdriver === true

type E2eDocumentMount = HTMLDivElement & {
  [e2eDocumentReaderKey]?: () => string
}

function removeOneIndent(view: EditorView): boolean {
  const changes: { from: number; to: number }[] = []
  const seenLines = new Set<number>()

  for (const range of view.state.selection.ranges) {
    const firstLine = view.state.doc.lineAt(range.from).number
    const rangeEndLine = view.state.doc.lineAt(range.to)
    const lastPosition =
      range.from !== range.to && rangeEndLine.from === range.to
        ? range.to - 1
        : range.to
    const lastLine = view.state.doc.lineAt(lastPosition).number
    for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber += 1) {
      if (seenLines.has(lineNumber)) continue
      seenLines.add(lineNumber)
      const line = view.state.doc.line(lineNumber)
      const prefix = view.state.doc.sliceString(line.from, Math.min(line.to, line.from + 2))
      if (prefix.startsWith("\t")) {
        changes.push({ from: line.from, to: line.from + 1 })
      } else {
        const spaces = prefix.match(/^ {1,2}/)?.[0].length ?? 0
        if (spaces > 0) changes.push({ from: line.from, to: line.from + spaces })
      }
    }
  }

  if (changes.length > 0) view.dispatch({ changes })
  return true
}

type MarkdownSourceEditorProps = {
  active?: boolean
  blankGuides?: MarkdownBlankGuideSource | null
  /** Screen-reader note on leaving the editor; the caller supplies the words. */
  escapeHint: string
  /** More editor behaviour, read once when the editor mounts. */
  extensions?: Extension
  flaggedLines?: FlaggedSourceLines | null
  label: string
  /** Fill mode: only these mark positions take input. */
  markSlots?: MarkdownBlankGuideSource | null
  placeholder: string
  showInvisibles?: boolean
  value: string
  onChange: (value: string) => void
  onCheck: () => void
}

/**
 * The source lines a failed check points at, plus a key that changes with
 * every check so the same lines can be flagged again after the learner's
 * edits cleared the previous underline. `failedLines` are the lines of every
 * failed check, which pick the mark slots the cursor is sent to.
 */
export type FlaggedSourceLines = {
  lines: FlaggedLineRange | null
  failedLines?: readonly FlaggedLineRange[] | null
  key: number
}

export function MarkdownSourceEditor(props: MarkdownSourceEditorProps) {
  const {
    active = true,
    blankGuides = null,
    escapeHint,
    extensions = [],
    flaggedLines: flaggedSourceLines = null,
    label,
    markSlots: markSlotSource = null,
    placeholder: placeholderText,
    showInvisibles = false,
    value,
    onChange,
    onCheck,
  } = props
  const mountRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const pendingLocalValuesRef = useRef<string[]>([])
  const tabEscapeHintId = useId()
  const onChangeRef = useRef(onChange)
  const onCheckRef = useRef(onCheck)
  const historyCompartmentRef = useRef(new Compartment())
  const invisibleCompartmentRef = useRef(new Compartment())
  const blankGuideCompartmentRef = useRef(new Compartment())
  const markSlotCompartmentRef = useRef(new Compartment())

  const activeRef = useRef(active)
  activeRef.current = active
  onChangeRef.current = onChange
  onCheckRef.current = onCheck

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return

    const runCheck = () => {
      onCheckRef.current()
      return true
    }
    const navigatorLike = typeof navigator === "undefined" ? {} : navigator
    const view = new EditorView({
      parent: mount,
      doc: value,
      extensions: [
        historyCompartmentRef.current.of(history()),
        placeholder(placeholderText),
        wonSignToBacktick(),
        flaggedLines(),
        search({ top: true }),
        EditorView.lineWrapping,
        EditorState.readOnly.of(false),
        EditorView.editable.of(true),
        EditorView.contentAttributes.of({
          "aria-describedby": tabEscapeHintId,
          "aria-label": label,
          "aria-multiline": "true",
          role: "textbox",
          spellcheck: "false",
        }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          const isExternal = update.transactions.some(
            (transaction) => transaction.annotation(externalChange) === true,
          )
          if (!isExternal) {
            const nextValue = update.state.doc.toString()
            pendingLocalValuesRef.current.push(nextValue)
            onChangeRef.current(nextValue)
          }
        }),
        keymap.of([
          ...createActionKeyBindings(runCheck, navigatorLike),
          ...searchKeymap,
          ...resolveReadlineNavigationKeymap(navigatorLike),
          // In fill mode Tab walks the mark slots; on a blank page it
          // falls through to the indent below.
          { key: "Tab", run: nextMarkSlot, shift: previousMarkSlot },
          {
            key: "Tab",
            run: insertTab,
            shift: removeOneIndent,
            preventDefault: true,
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        invisibleCompartmentRef.current.of([]),
        blankGuideCompartmentRef.current.of(
          blankGuides ? markdownBlankGuides(blankGuides) : [],
        ),
        markSlotCompartmentRef.current.of(
          markSlotSource ? markSlots(markSlotSource, isExternalChange) : [],
        ),
        extensions,
      ],
    })
    enterFirstMarkSlot(view)

    viewRef.current = view
    if (exposeE2eDocument) {
      Object.defineProperty(mount as E2eDocumentMount, e2eDocumentReaderKey, {
        configurable: true,
        enumerable: false,
        value: () => view.state.doc.toString(),
      })
    }
    if (active && canTakeScreenFocus(view.dom)) view.focus()

    return () => {
      if (exposeE2eDocument) {
        delete (mount as E2eDocumentMount)[e2eDocumentReaderKey]
      }
      viewRef.current = null
      view.destroy()
    }
  }, [])

  const markSlotsMounted = useRef(markSlotSource)
  const fill = markSlotSource !== null
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view) return

    // Only a change of the actual slot lock starts a new draft. A preference
    // change can leave an edited draft in place, with its history intact.
    const modeChanged = fill !== (markSlotsMounted.current !== null)
    if (modeChanged) pendingLocalValuesRef.current = []

    const currentValue = view.state.doc.toString()
    const echoedValueIndex = pendingLocalValuesRef.current.lastIndexOf(value)
    if (echoedValueIndex >= 0) {
      pendingLocalValuesRef.current.splice(0, echoedValueIndex + 1)
      if (currentValue !== value) return
    }
    if (currentValue === value && !modeChanged) return

    pendingLocalValuesRef.current = []

    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: externalChange.of(true),
      // Remove both undo and redo while installing the new starter. Same-mode
      // replacements still go through the existing history.
      effects: modeChanged ? historyCompartmentRef.current.reconfigure([]) : undefined,
    })
    if (modeChanged) {
      view.dispatch({ effects: historyCompartmentRef.current.reconfigure(history()) })
    }
  }, [value, fill])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return

    view.dispatch({
      effects: invisibleCompartmentRef.current.reconfigure(
        showInvisibles ? invisibleCharacters() : [],
      ),
    })
  }, [showInvisibles])

  // The second hint step switches the blank guides on mid-sheet, so they sit
  // in a compartment instead of being fixed at mount.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return

    view.dispatch({
      effects: blankGuideCompartmentRef.current.reconfigure(
        blankGuides ? markdownBlankGuides(blankGuides) : [],
      ),
    })
  }, [blankGuides])

  // Switching between fill mode and a blank page swaps the lock in or out.
  // The draft is replaced first (the layout effect above), so the slots are
  // found in the text the learner now sees.
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view || markSlotsMounted.current === markSlotSource) return
    markSlotsMounted.current = markSlotSource
    view.dispatch({
      effects: markSlotCompartmentRef.current.reconfigure(
        markSlotSource ? markSlots(markSlotSource, isExternalChange) : [],
      ),
    })
    enterFirstMarkSlot(view)
  }, [markSlotSource])

  useEffect(() => {
    const view = viewRef.current
    if (active && view && canTakeScreenFocus(view.dom)) view.focus()
  }, [active])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: setFlaggedLines.of(flaggedSourceLines?.lines ?? null),
    })
    if (!flaggedSourceLines) return
    if (!showFailedMarkSlots(view, flaggedSourceLines.failedLines ?? null)) return
    // The learner fixes at once on a desktop or when already typing; a phone
    // tap on "확인" must not raise the keyboard over the verdict.
    if (activeRef.current || view.hasFocus) view.focus()
  }, [
    flaggedSourceLines?.key,
    flaggedSourceLines?.lines?.from,
    flaggedSourceLines?.lines?.to,
  ])

  return (
    <section
      aria-label={label}
      className="markdown-word-processor markdown-source-editor"
      data-presentation="source"
    >
      <p className="visually-hidden" id={tabEscapeHintId}>
        {escapeHint}
      </p>
      <div className="markdown-source-editor__mount" ref={mountRef} />
    </section>
  )
}
