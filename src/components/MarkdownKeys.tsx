import { deleteCharBackward } from "@codemirror/commands"
import type { EditorView } from "@codemirror/view"
import { ArrowRight, Delete } from "lucide-react"
import { useState, type RefObject } from "react"
import type { MarkId } from "../app/marks"
import { applyPuzzleRepair, nextMarkSlot } from "../editor/markSlots"
import { useText } from "../i18n/useText"

import { puzzleKeys } from "../editor/puzzle"

export function MarkdownKeys({
  fill,
  marks,
  viewRef,
  highlight,
  onKey,
}: {
  highlight?: string
  onKey?: (key: string) => void
  fill: boolean
  marks: readonly MarkId[]
  viewRef?: RefObject<EditorView | null>
}) {
  const { t } = useText()
  const [numbers, setNumbers] = useState(false)
  const keys = puzzleKeys(marks, highlight)
  const numeric = (key: string) => /[0-9.]/.test(key)
  const split = keys.length > 8 && keys.some(numeric)
  const visible = !split ? keys : keys.filter((key) => numeric(key) === numbers)
  // Nine symbols leave one cell for Next in the two-row mobile grid.
  const compactNext = visible.length > 8
  const alternate = split && highlight && keys.includes(highlight) && !visible.includes(highlight)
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

  return (
    <div
      aria-label={t("editor.keys")}
      className="rd-keys"
      onMouseDown={(event) => event.preventDefault()}
      role="group"
    >
      {visible.map((key) => (
        <button
          className="rd-key"
          data-needed={key === highlight || undefined}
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
          data-needed={alternate || undefined}
          onClick={() => setNumbers(!numbers)}
          type="button"
        >
          {t(numbers ? "puzzle.sym" : "puzzle.num")}
        </button>
      ) : null}
      <button
        className="rd-key rd-key--text"
        data-needed={highlight === " " || undefined}
        onClick={() => press(" ")}
        type="button"
      >
        {t("editor.space")}
      </button>
      <button
        aria-label={t("editor.delete")}
        data-needed={highlight === "delete" || undefined}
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
}
