import type { MarkId } from "../app/marks"

const extraKeys: Partial<Record<MarkId, string>> = {
  "ordered-list": "1234.",
  "task-list": "-[]x",
  "inline-code": "`",
  "code-block": "`",
  table: "|-",
  link: "[]()",
  image: "![]()",
  heading: "#",
  bold: "*",
  italic: "*",
  blockquote: ">",
  "unordered-list": "-",
}

export function puzzleKeys(marks: readonly MarkId[], highlight?: string) {
  const keys = new Set([...marks.map((mark) => extraKeys[mark]).join("")])
  if (highlight === "~") keys.add("~")
  for (const key of "#*->[]()") {
    if (keys.size >= 8) break
    keys.add(key)
  }
  return [..."#*->![]()~`|x1234."].filter((key) => keys.has(key))
}

export type Cell = { offset: number; value: string; need?: string; extra?: boolean }

// Keep matching characters in place when a middle character is missing.
// A slot is at most a short string of punctuation. Never pad the actual draft.
export function tiles(expected: string, typed: string, correcting: boolean): Cell[] {
  const cells: Cell[] = []
  let offset = 0
  // Keep CodeMirror's UTF-16 offsets, but put a whole code point in each tile.
  const current = () => String.fromCodePoint(typed.codePointAt(offset)!)
  function addExtra() {
    const value = current()
    cells.push({ offset, value, extra: true })
    offset += value.length
  }
  for (let i = 0; i < expected.length; i++) {
    const need = expected[i]!
    if (correcting) {
      while (offset < typed.length && !expected.includes(current(), i)) addExtra()
    }
    const value = offset < typed.length ? current() : ""
    if (!value || (correcting && value !== need)) {
      cells.push({ offset, value: "", need })
    } else {
      cells.push({ offset, value })
      offset += value.length
    }
  }
  while (offset < typed.length) addExtra()
  return cells
}

export function repair(expected: string, typed: string) {
  const cells = tiles(expected, typed, true)
  const extra = cells.find((cell) => cell.extra)
  const missing = cells.filter((cell) => cell.need)
  return {
    offset: extra ? extra.offset + extra.value.length : (missing[0]?.offset ?? typed.length),
    deleteLength: extra?.value.length ?? 0,
    key: extra ? "delete" : missing[0]?.need,
    count: extra ? cells.filter((cell) => cell.extra).length : missing.length,
  }
}
