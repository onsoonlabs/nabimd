import type { Nodes } from "mdast"
import { parseConversionSource } from "../markdown/parser"
import type { Translate } from "../i18n/text"
import { previewLimit, TABLE_CELL_LIMIT } from "./previewLimit"

class ConversionError extends Error {}

function tableCell(cell: string) {
  const escapeText = (text: string) => text.replace(/[\\|`*_[\]~<>&!]/g, "\\$&")
  // Angle brackets preserve URLs even for IPv6 hosts. An explicit destination decodes the
  // escaped table separator while keeping a literal pipe in the URL.
  const escaped = cell
    .replace(/https?:\/\/[^\s<>"\\]+|[\\|`*_[\]~<>&!]/gi, (part) => {
      if (part.length === 1) return escapeText(part)
      // Keep sentence punctuation outside the link, but retain parentheses in the URL.
      let depth = 0
      let end = 0
      for (let i = 0; i < part.length; i++) {
        const char = part[i]!
        if (char === "(") depth++
        if (char === ")") {
          if (!depth) continue
          depth--
        }
        if (!/[.,!?:;*_~']/.test(char)) end = i + 1
      }
      const url = part.slice(0, end)
      const suffix = escapeText(part.slice(end))
      if (!url.includes("|")) return `<${url}>${suffix}`
      const destination = url.replace(/[|&]/g, "\\$&")
      return `[${escapeText(url)}](<${destination}>)${suffix}`
    })

  let start = 0
  let end = escaped.length
  while (escaped[start] === " ") start++
  while (end > start && escaped[end - 1] === " ") end--
  return "&#32;".repeat(start) + escaped.slice(start, end) + "&#32;".repeat(escaped.length - end)
}

const numberCell = /^-?(?![₩$].*%)[₩$]?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?%?$/

export function tableSource(input: string, header: boolean, t: Translate, alignNumbers = false) {
  // Unset until the first nonempty data cell. A nonnumber rules out the column.
  const numeric: boolean[] = []
  const lines = input.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n")
  const rows: string[][] = []
  let width = 0
  for (const line of lines) {
    const row: string[] = []
    for (const raw of line.split("\t")) {
      const quoted = /^"(?:[^"]|"")*"(?!")/.exec(raw)?.[0]
      if (raw.startsWith('"') && !quoted) {
        throw new ConversionError(t("convert.cell", { row: rows.length + 1, col: row.length + 1 }))
      }
      const cell = quoted === raw ? raw.slice(1, -1).replaceAll('""', '"') : raw
      if (alignNumbers && (!header || rows.length > 0) && cell && numeric[row.length] !== false) {
        numeric[row.length] = numberCell.test(cell)
      }
      row.push(tableCell(cell))
    }
    rows.push(row)
    width = Math.max(width, row.length)
    if (width * (rows.length + (header ? 0 : 1)) > TABLE_CELL_LIMIT)
      throw new ConversionError(t("convert.limit"))
  }
  const padded = rows.some((row) => row.length !== width)
  const cols = Array.from({ length: width }, (_, i) => i)
  if (!header) rows.unshift(cols.map((i) => t("convert.col", { n: i + 1 })))
  rows.splice(
    1,
    0,
    cols.map((i) => (numeric[i] ? "---:" : "---")),
  )
  const source = rows
    .map((row) => "| " + cols.map((i) => row[i] ?? "").join(" | ") + " |")
    .join("\n")
  return { source, padded }
}

// Only tags from this renderer reach the clipboard. URLs are shown as text,
// so copying and previewing never loads an image or opens a link.
function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

const lineBreak = /^<br( ?\/)?>$/i

export function formatted(source: string, t: Translate) {
  const root = parseConversionSource(source)
  const limit = previewLimit(root, "actual")
  if (limit) throw new ConversionError(t(limit === "practice.previewTooDeep" ? "convert.tooDeep" : "convert.limit"))
  // References are document-wide, even inside a list or quote. The first definition wins.
  const refs = new Map<string, string>()
  // Remove empty blocks before numbering either output.
  function keepContent(node: Nodes): boolean {
    if (node.type === "paragraph" && node.children.length === 1) {
      const only = node.children[0]!
      if (only.type === "html" && lineBreak.test(only.value)) return false
    }
    if (node.type === "definition") {
      if (!refs.has(node.identifier)) refs.set(node.identifier, node.url)
      return false
    }
    if (!("children" in node)) return true
    if (node.children.length === 0 && node.type !== "footnoteDefinition") return true
    node.children = node.children.filter(keepContent)
    if (node.type === "footnoteDefinition") {
      const label = "[" + (node.label ?? node.identifier) + "]"
      const first = node.children[0]
      if (first?.type === "paragraph") {
        first.children.unshift({ type: "text", value: label + " " })
      } else {
        node.children.unshift({ type: "paragraph", children: [{ type: "text", value: label }] })
      }
    }
    return node.children.length > 0
  }
  root.children = root.children.filter(keepContent)

  function render(node: Nodes, rich: boolean, index = 0, start?: number, inCell = false): string {
    const text = (s: string) => (rich ? escape(s) : s)
    const tag = (name: string, value: string) =>
      rich ? "<" + name + ">" + value + "</" + name + ">" : value
    const children = (sep = "") =>
      "children" in node
        ? node.children
            .map((n, i) =>
              render(
                n,
                rich,
                i,
                node.type === "list" && node.ordered ? (node.start ?? 1) : undefined,
                inCell || node.type === "tableCell",
              ),
            )
            .join(rich ? "" : sep)
        : ""
    switch (node.type) {
      case "html":
        if (lineBreak.test(node.value)) return rich ? "<br>" : inCell ? " " : "\n"
        return text(node.value)
      case "text":
        return text(node.value)
      case "heading":
        return tag("h" + node.depth, children())
      case "paragraph":
        return tag("p", children())
      case "footnoteReference":
        return tag("sup", text("[" + (node.label ?? node.identifier) + "]"))
      case "footnoteDefinition":
        return children("\n\n")
      case "strong":
        return tag("strong", children())
      case "emphasis":
        return tag("em", children())
      case "delete":
        return tag("del", children())
      case "blockquote":
        return tag("blockquote", children("\n"))
      case "code":
        return tag("pre", tag("code", text(node.value)))
      case "inlineCode":
        return tag("code", text(node.value))
      case "break":
        return rich ? "<br>" : "\n"
      case "thematicBreak":
        return rich ? "<hr>" : "———"
      case "image":
      case "imageReference":
        return text(node.alt ?? "")
      case "link":
      case "linkReference": {
        const url = node.type === "link" ? node.url : refs.get(node.identifier)
        const label = children()
        return !url || label === text(url) ? label : label + " (" + text(url) + ")"
      }
      case "list":
        if (rich && node.ordered && node.start != null && node.start !== 1) {
          return `<ol start="${node.start}">${children()}</ol>`
        }
        return tag(node.ordered ? "ol" : "ul", children("\n"))
      case "listItem": {
        const tick = node.checked == null ? "" : node.checked ? "☑ " : "☐ "
        if (rich) {
          const body = children()
          if (tick && body.startsWith("<p>")) return tag("li", body.replace("<p>", "<p>" + tick))
          return tag("li", tick + body)
        }
        const bullet = start != null ? start + index + ". " : "• "
        return bullet + tick + children("\n").replace(/\n(?=.)/g, "\n    ")
      }
      case "table":
        return tag("table", children("\n"))
      case "tableRow": {
        return tag(
          "tr",
          node.children
            .map((n) => tag(index ? "td" : "th", render(n, rich)))
            .join(rich ? "" : "\t"),
        )
      }
      default:
        return children(node.type === "root" ? "\n\n" : "")
    }
  }
  return { plain: render(root, false), html: render(root, true) }
}

export function convert(input: string, table: boolean, header: boolean, t: Translate, alignNumbers = false) {
  if (input.length > 100000) return { error: t("convert.limit") }
  if (!input) return { source: "", plain: "", html: "", padded: false }
  try {
    if (table) return { ...tableSource(input, header, t, alignNumbers), plain: "", html: "" }
    return { ...formatted(input, t), source: input, padded: false }
  } catch (error) {
    return { error: error instanceof ConversionError ? error.message : t("convert.invalid") }
  }
}
