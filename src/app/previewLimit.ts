import type { Nodes, Root } from "mdast"

export const TABLE_CELL_LIMIT = 10_000
// Published answers reach depth 6. Leave ample room below browser stack limits.
const DEPTH_LIMIT = 128

export type PreviewLimit = "practice.previewTooLarge" | "practice.previewTooDeep"

export function previewLimit(root: Root, tableMode: "padded" | "actual" = "padded"): PreviewLimit | undefined {
  let cells = 0
  const stack: { node: Nodes; depth: number }[] = [{ node: root, depth: 0 }]
  while (stack.length) {
    const { node, depth } = stack.pop()!
    if (depth > DEPTH_LIMIT) return "practice.previewTooDeep"
    // React Markdown pads rows to header width. The converter emits the actual cells.
    if (tableMode === "padded" && node.type === "table") {
      cells += node.children[0]!.children.length * node.children.length
    } else if (tableMode === "actual" && node.type === "tableRow") {
      cells += node.children.length
    }
    if (cells > TABLE_CELL_LIMIT) return "practice.previewTooLarge"
    if ("children" in node) {
      for (const child of node.children) stack.push({ node: child, depth: depth + 1 })
    }
  }
}
