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

export function puzzleKeys(marks: readonly MarkId[]) {
  const keys = new Set([...marks.map((mark) => extraKeys[mark]).join("")])
  for (const key of "#*->[]()") {
    if (keys.size >= 8) break
    keys.add(key)
  }
  return [..."#*->![]()`|x1234."].filter((key) => keys.has(key))
}

export type Cell = { offset: number; value: string; need?: string; extra?: boolean }

// Keep matching characters in place when a middle character is missing.
// A slot is at most a short string of punctuation. Never pad the actual draft.
export function tiles(expected: string, typed: string, correcting: boolean): Cell[] {
  const cells: Cell[] = []
  let offset = 0
  for (let i = 0; i < expected.length; i++) {
    const need = expected[i]!
    if (correcting) {
      while (typed[offset] && !expected.includes(typed[offset]!, i)) {
        cells.push({ offset, value: typed[offset++]!, extra: true })
      }
    }
    const value = typed[offset] ?? ""
    if (!value || (correcting && value !== need)) {
      cells.push({ offset, value: "", need })
    } else {
      cells.push({ offset, value })
      offset++
    }
  }
  while (offset < typed.length) cells.push({ offset, value: typed[offset++]!, extra: true })
  return cells
}

export function repair(expected: string, typed: string) {
  const cells = tiles(expected, typed, true)
  const extra = cells.find((cell) => cell.extra)
  const missing = cells.filter((cell) => cell.need)
  return {
    offset: extra ? extra.offset + 1 : (missing[0]?.offset ?? typed.length),
    key: extra ? "delete" : missing[0]?.need,
    count: extra ? cells.filter((cell) => cell.extra).length : missing.length,
  }
}
