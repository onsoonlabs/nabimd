import { deleteCharBackward } from "@codemirror/commands"
import type { EditorView } from "@codemirror/view"
import { ArrowRight, Delete } from "lucide-react"
import { useState, type RefObject } from "react"
import type { MarkId } from "../app/marks"
import { applyPuzzleRepair, nextMarkSlot } from "../editor/markSlots"
import { puzzleKeys } from "../editor/puzzle"
import type { TextKey } from "../i18n/text"
import { useText } from "../i18n/useText"

const keyNames: Partial<Record<string, TextKey>> = {
  "#": "key.hash",
  "*": "key.star",
  "-": "key.hyphen",
  ">": "key.greater",
  "!": "key.exclamation",
  "[": "key.openBracket",
  "]": "key.closeBracket",
  "(": "key.openParen",
  ")": "key.closeParen",
  "~": "key.tilde",
  "`": "key.backtick",
  "|": "key.pipe",
  ".": "key.period",
  " ": "editor.space",
  delete: "editor.delete",
  numbers: "puzzle.toNumbers",
  symbols: "puzzle.toSymbols",
}

type KeyProps = {
  highlight?: string
  onKey?: (key: string) => void
  fill: boolean
  marks: readonly MarkId[]
  viewRef?: RefObject<EditorView | null>
}

export function MarkdownKeys(props: KeyProps) {
  return useMarkdownKeys(props).keypad
}

// The visible key and its spoken cue must change in the same render.
export function useMarkdownKeys(props: KeyProps | null) {
  const { t } = useText()
  const [numbers, setNumbers] = useState(false)
  if (!props) {
    // Passing unmounts the keypad. Editing again opens it on the symbols page.
    if (numbers) setNumbers(false)
    return { keypad: null, announcement: undefined }
  }
  const { fill, marks, viewRef, highlight, onKey } = props
  const keys = puzzleKeys(marks, highlight)
  const numeric = (key: string) => /[0-9.]/.test(key)
  const split = keys.length > 8 && keys.some(numeric)
  const visible = !split ? keys : keys.filter((key) => numeric(key) === numbers)
  // Nine symbols leave one cell for Next in the two-row mobile grid.
  const compactNext = visible.length > 8
  const toggle = numbers ? "symbols" : "numbers"
  let needed: string | undefined
  if (highlight === " " || highlight === "delete" || (highlight && visible.includes(highlight))) {
    needed = highlight
  } else if (split && highlight && keys.includes(highlight)) {
    needed = toggle
  }
  const name = needed && keyNames[needed]
  const announcement = needed && `${t("puzzle.needed")} ${name ? t(name) : needed}`
  function cue(key: string) {
    if (key !== needed) return
    return {
      "data-needed": true,
      "aria-description": !name || key === " " || key === "delete" ? t("puzzle.needed") : announcement,
    }
  }

  function press(key: string) {
    if (onKey) return onKey(key)
    const view = viewRef?.current
    if (!view || view.composing) return
    if (key === "next") nextMarkSlot(view)
    else if (key === highlight) applyPuzzleRepair(view, key)
    else if (key === "delete") deleteCharBackward(view)
    else {
      view.dispatch({
        ...view.state.replaceSelection(key),
        userEvent: "input.type",
        scrollIntoView: true,
      })
    }
    // Tapping shortcuts alone must not raise a phone's software keyboard.
    if (window.matchMedia?.("(pointer: fine)").matches) view.focus()
  }

  const keypad = (
    <div
      aria-label={t("editor.keys")}
      className="rd-keys"
      onMouseDown={(event) => event.preventDefault()}
      role="group"
    >
      {visible.map((key) => (
        <button
          className="rd-key"
          {...cue(key)}
          key={key}
          onClick={() => press(key)}
          type="button"
        >
          {key}
        </button>
      ))}
      {split ? (
        <button
          className="rd-key rd-key--text"
          {...cue(toggle)}
          onClick={() => setNumbers(!numbers)}
          type="button"
        >
          {t(numbers ? "puzzle.sym" : "puzzle.num")}
        </button>
      ) : null}
      <button
        className="rd-key rd-key--text"
        {...cue(" ")}
        onClick={() => press(" ")}
        type="button"
      >
        {t("editor.space")}
      </button>
      <button
        aria-label={t("editor.delete")}
        {...cue("delete")}
        className="rd-key"
        onClick={() => press("delete")}
        type="button"
      >
        <Delete aria-hidden="true" size={22} />
      </button>
      {fill ? (
        <button
          aria-label={t("editor.nextSlot")}
          className={compactNext ? "rd-key" : "rd-key rd-key--text"}
          onClick={() => press("next")}
          type="button"
        >
          {!compactNext && t("editor.nextSlot")} <ArrowRight aria-hidden="true" size={18} />
        </button>
      ) : null}
    </div>
  )
  return { keypad, announcement }
}
