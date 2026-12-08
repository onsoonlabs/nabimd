import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { GFM_OPTIONS } from "../markdown/parser"

/** The words a rendered document needs, in the caller's language. */
export type RenderLabels = {
  /** An image renders as this placeholder text. */
  image: (alt: string) => string
  /** The accessible name of a task-list checkbox. */
  task: (checked: boolean) => string
}

type RenderedDocumentBodyProps = {
  source: string
  emptyMessage?: string
  labels: RenderLabels
  /** Tag each block with the source line it starts on (`data-line`). */
  lineAnchors?: boolean
}

type HastNode = {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
  position?: { start: { line: number } }
}

/** Blocks that stand on a source line of their own. */
const LINE_BLOCKS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "li",
  "tr",
  "pre",
  "blockquote",
  "hr",
])

/**
 * Marks each block with its first source line, so the review sheet can set
 * it beside that line of the editor. A code block's first line is its
 * opening fence, which renders nothing; it is tagged with the line after.
 */
function rehypeLineAnchors() {
  return (tree: HastNode) => {
    const visit = (node: HastNode) => {
      if (
        node.type === "element" &&
        node.tagName &&
        LINE_BLOCKS.has(node.tagName) &&
        node.position
      ) {
        const line = node.position.start.line + (node.tagName === "pre" ? 1 : 0)
        node.properties = { ...node.properties, dataLine: line }
      }
      node.children?.forEach(visit)
    }
    visit(tree)
  }
}

/**
 * Renders a learner's or a goal's Markdown. Links are inert text and images
 * are placeholders, so a document never loads anything remote.
 */
export function RenderedDocumentBody({
  source,
  emptyMessage,
  labels,
  lineAnchors = false,
}: RenderedDocumentBodyProps) {
  return (
    <div className="rendered-document__body">
      {source ? (
        <Markdown
          rehypePlugins={lineAnchors ? [rehypeLineAnchors] : []}
          remarkPlugins={[[remarkGfm, GFM_OPTIONS]]}
          components={{
            a: ({ children }) => (
              <span className="rendered-document__link">{children}</span>
            ),
            blockquote: ({ children }) => (
              <blockquote className="rendered-document__quote">
                {children}
              </blockquote>
            ),
            img: ({ alt }) => (
              <span className="rendered-document__media-placeholder">
                {labels.image(alt ?? "")}
              </span>
            ),
            // GFM task items render a read-only checkbox; it needs a name.
            input: ({ type, checked }) =>
              type === "checkbox" ? (
                <input
                  aria-label={labels.task(checked === true)}
                  checked={checked === true}
                  disabled
                  readOnly
                  type="checkbox"
                />
              ) : null,
          }}
        >
          {source}
        </Markdown>
      ) : emptyMessage ? (
        <span className="rendered-document__empty">{emptyMessage}</span>
      ) : null}
    </div>
  )
}
