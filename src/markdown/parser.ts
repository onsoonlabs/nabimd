import { attention, htmlFlow } from "micromark-core-commonmark"
import { classifyCharacter } from "micromark-util-classify-character"
import type { Root } from "mdast"
import { fromMarkdown, type Options } from "mdast-util-from-markdown"
import { gfmFromMarkdown } from "mdast-util-gfm"
import { gfm } from "micromark-extension-gfm"

/**
 * The shared Markdown dialect for practice, grading and the problem bank.
 *
 * Four surfaces used to declare their own dialect: the rendered document, the
 * source-styling projection, grading, and the card's blank derivation. The
 * first two enabled GFM and the last two did not, so the app could *show* a
 * table it could neither grade nor teach. A learner-visible asymmetry like
 * that is invisible in every per-surface test, because each surface is
 * self-consistent — only comparing them catches it. Everything that parses
 * Markdown goes through this module.
 *
 * `singleTilde: false` means `~text~` is literal text and only `~~text~~` is
 * strikethrough, matching GitHub. It is exported so the react-markdown
 * pipeline (which takes a remark plugin rather than these extensions) can
 * spend the same value instead of restating it.
 */
export const GFM_OPTIONS = { singleTilde: false } as const

const MARKDOWN_PARSE_OPTIONS: Options = {
  extensions: [gfm(GFM_OPTIONS)],
  mdastExtensions: [gfmFromMarkdown()],
}

export function parseMarkdownSource(source: string): Root {
  return fromMarkdown(source, MARKDOWN_PARSE_OPTIONS)
}

// Let CommonMark claim its pairs first. Only untouched runs can become
// additional emphasis, so a Korean particle cannot steal an existing opener.
export function parseConversionSource(source: string): Root {
  const conversionAttention: typeof attention = {
    ...attention,
    resolveAll(events, context) {
      const resolved = attention.resolveAll!(events, context)
      const openers = new Map<number, number>()
      const result: typeof events = []
      let cursor = 0
      let depth = 0
      for (const [index, [kind, token]] of resolved.entries()) {
        if (kind === "exit") {
          depth--
          continue
        }
        // Nested spans resolve their own pairs. Never match across their edges.
        if (depth++ !== 0 || token.type !== "data" || token._open === undefined) continue
        const start = token.start.offset
        const end = token.end.offset
        if (source[start] !== "*" || source[start - 1] === "*" || source[end] === "*") continue
        const size = end - start
        const opener = openers.get(size)
        openers.delete(size)
        if (!token._open || token._close) continue
        const before = source[start - 1]
        if (
          opener !== undefined && before && classifyCharacter(before.charCodeAt(0)) === 2 &&
          /[가-힣]/.test(source[end] ?? "")
        ) {
          // Resolve just this pair. Splicing every match into the entire
          // paragraph repeatedly shifts its tail on long, dense input.
          while (cursor < opener) result.push(resolved[cursor++]!)
          resolved[opener]![1].type = token.type = "attentionSequence"
          token._close = true
          cursor = index + 2 // Include the closing run's exit event.
          const pair = resolved.slice(opener, cursor)
          for (const event of attention.resolveAll!(pair, context)) result.push(event)
          // Runs inside this pair cannot open another span outside it.
          openers.clear()
        } else if (!before || /[\s\p{Ps}\p{Pi}"'|>:·/\-]/u.test(before)) {
          openers.set(size, index)
        }
      }
      // micromark also holds a reference to this array while expanding chunks.
      if (cursor) {
        while (cursor < resolved.length) result.push(resolved[cursor++]!)
        resolved.length = 0
        for (const event of result) resolved.push(event)
      }
      return resolved
    },
  }
  // A line starting with a bare <br> would otherwise swallow the following
  // lines as raw HTML until the next blank line. Keep it in paragraph text.
  const conversionHtml: typeof htmlFlow = {
    ...htmlFlow,
    name: "conversionHtml",
    tokenize(effects, ok, nok) {
      const start = this.now().offset
      if (/^<br( ?\/)?>/i.test(source.slice(start, start + 6))) return nok
      return htmlFlow.tokenize.call(this, effects, ok, nok)
    },
  }

  return fromMarkdown(source, {
    ...MARKDOWN_PARSE_OPTIONS,
    extensions: [
      ...MARKDOWN_PARSE_OPTIONS.extensions!,
      {
        // Both markers share one resolver. Underscores retain CommonMark semantics.
        text: { 42: conversionAttention, 95: conversionAttention },
        insideSpan: { null: [conversionAttention] },
        disable: { null: ["htmlFlow"] },
        flow: { 60: conversionHtml },
      },
    ],
  })
}
