import { Fragment } from "react"

// Fences stand alone. A double delimiter can enclose literal single
// backticks. Keep an unmatched double delimiter together as plain text.
const CODE_PART = /(`{3,}[^\s`]*|``(?:[^`]|`(?!`))+``(?!`)|``|`(?:\\`|[^`])+`)/g

/**
 * Shows `backtick` spans of a dictionary or data sentence as code, so a
 * sentence like "예: `- 우유`" reads with the mark in the code font.
 */
export function InlineCode({ text }: { text: string }) {
  const parts = text.split(CODE_PART)
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith("```") ? (
          <code key={index}>{part}</code>
        ) : index % 2 && part.length > 2 ? (
          <code key={index}>
            {part.startsWith("``")
              ? part.slice(2, -2).replace(/^ (.+) $/s, "$1")
              : part.slice(1, -1).replaceAll("\\`", "`")}
          </code>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  )
}
