import type {
  Blockquote,
  Code,
  Definition,
  Heading,
  Image,
  ImageReference,
  InlineCode,
  Link,
  LinkReference,
  List,
  ListItem,
  RootContent,
  Table,
} from "mdast"
import type {
  BlockKind,
  BlockSelector,
  CheckScope,
  InlineKind,
  LinkShapeOptions,
  MatchCheck,
  TableShape,
} from "../../content/types"
import {
  descendants,
  nodesInScope,
  type AstNode,
  type EvaluationContext,
} from "../evaluationContext"
import { isClosedFencedCode, isFencedCode } from "../markdownAst"

type StructuralCheck = Exclude<
  MatchCheck,
  { kind: "heading-spacing" | "hash-heading-style" | "has-heading" }
>

type DefinitionIndex = ReadonlyMap<string, Definition>

const nodeTypeByBlock: Readonly<Record<BlockKind, RootContent["type"]>> = {
  heading: "heading",
  paragraph: "paragraph",
  list: "list",
  code: "code",
  blockquote: "blockquote",
  "thematic-break": "thematicBreak",
  // GFM only reads a table when the delimiter row matches the header, so a
  // paragraph that merely carries bars never becomes one. That is what lets a
  // table exercise be graded at all: without this the engine could not tell a
  // real table from piped plain text.
  table: "table",
}

const nodeTypesByInline = {
  emphasis: ["emphasis"],
  strong: ["strong"],
  "inline-code": ["inlineCode"],
  // A reference spelling is the same learner-visible link or image after the
  // parser resolves its definition. Counting only direct nodes let a learner
  // bypass max-inline-count by changing `[label](url)` to `[label][id]`.
  link: ["link", "linkReference"],
  image: ["image", "imageReference"],
} as const satisfies Readonly<Record<InlineKind, readonly AstNode["type"][]>>

function inRange(value: number, min?: number, max?: number): boolean {
  return (min === undefined || value >= min) && (max === undefined || value <= max)
}

function blockMatches(node: AstNode, selector: BlockSelector): boolean {
  if (node.type !== nodeTypeByBlock[selector.block]) return false
  return (
    selector.depth === undefined ||
    (node.type === "heading" && node.depth === selector.depth)
  )
}

function blockCountPasses(
  check: Extract<StructuralCheck, { kind: "block-count" }>,
  context: EvaluationContext,
) {
  if (check.tableShape) {
    const count = countShapedTables(
      context,
      check.scope,
      check.tableShape,
      check.recursive,
    )
    return inRange(count, check.min, check.max)
  }
  // Earlier table exercises specify a block count without a fixed width.
  if (check.block === "table" && check.min) {
    const nodes = nodesInScope(context, check.scope)
    const candidates = check.recursive ? descendants(nodes) : nodes
    const count = candidates.filter((node) =>
      node.type === "table" && completeTable(node as Table),
    ).length
    return inRange(count, check.min, check.max)
  }
  const count = countBlockNodes(
    context,
    check.scope,
    check.block,
    check.depth,
    check.recursive,
  )
  return inRange(count, check.min, check.max)
}

export function countBlockNodes(
  context: EvaluationContext,
  scope: CheckScope,
  block: BlockKind,
  depth?: 1 | 2 | 3 | 4 | 5 | 6,
  recursive = false,
) {
  const scopedNodes = nodesInScope(context, scope)
  const candidateNodes = recursive
    ? descendants(scopedNodes as AstNode[])
    : scopedNodes
  return candidateNodes.filter((node) =>
    blockMatches(node, { block, depth }),
  ).length
}

/**
 * Tables in scope whose header has exactly `shape.headerCells` cells and whose
 * body fits the row range. Reject ragged rows before GFM pads or truncates
 * them for display, and require visible content in each exercise cell.
 */
export function countShapedTables(
  context: EvaluationContext,
  scope: CheckScope,
  shape: TableShape,
  recursive = false,
) {
  const scopedNodes = nodesInScope(context, scope) as AstNode[]
  const candidates = recursive ? descendants(scopedNodes) : scopedNodes
  return candidates
    .filter((node): node is AstNode & Table => node.type === "table")
    .filter((table) => {
      const [header, ...body] = table.children
      if (!header || header.children.length !== shape.headerCells) return false
      return completeTable(table) && inRange(body.length, shape.minBodyRows, shape.maxBodyRows)
    }).length
}

function completeTable(table: Table): boolean {
  const width = table.children[0]?.children.length
  return table.children.every((row) =>
    row.children.length === width &&
    row.children.every((cell) => hasMeaningfulCharacters(visibleText(cell))),
  )
}

function visibleText(node: AstNode): string {
  if (node.type === "image" || node.type === "imageReference") {
    return typeof node.alt === "string" ? node.alt : ""
  }
  if (node.type === "html") return ""
  if (typeof node.value === "string") return node.value
  return node.children?.map(visibleText).join("") ?? ""
}

function inlinePresencePasses(
  check: Extract<StructuralCheck, { kind: "inline-presence" }>,
  context: EvaluationContext,
) {
  // A parsed emphasis node can still have a stray delimiter next to it.
  // Check text siblings so balanced nested emphasis and code stay valid.
  if ((check.inline === "strong" || check.inline === "emphasis") && check.min) {
    for (const parent of descendants(nodesInScope(context, check.scope))) {
      const children = parent.children ?? []
      for (const [index, child] of children.entries()) {
        if (child.type !== check.inline) continue
        const before = children[index - 1]
        const after = children[index + 1]
        if (before?.type === "text" && /(?<!\\)[*_]$/.test(sourceForNode(before, context.source))) return false
        if (after?.type === "text" && /^[*_]/.test(sourceForNode(after, context.source))) return false
      }
    }
  }
  const count = countInlineNodes(
    context,
    check.scope,
    check.inline,
    check.requireNonemptyContent,
    check.requireNonemptyDestination,
  )
  return inRange(count, check.min, check.max)
}

export function countInlineNodes(
  context: EvaluationContext,
  scope: CheckScope,
  inline: InlineKind,
  requireNonemptyContent = false,
  requireNonemptyDestination = false,
) {
  const definitions = requireNonemptyDestination
    ? firstDefinitionsByIdentifier(context)
    : undefined
  return descendants(nodesInScope(context, scope) as AstNode[]).filter(
    (node) =>
      (nodeTypesByInline[inline] as readonly AstNode["type"][]).includes(node.type) &&
      (!requireNonemptyContent ||
        nodeHasMeaningfulInlineContent(node, context.source)) &&
      (!requireNonemptyDestination ||
        nodeHasMeaningfulInlineDestination(
          node,
          context.source,
          definitions,
        )),
  ).length
}

function nodeHasMeaningfulInlineContent(
  node: AstNode,
  source: string,
): boolean {
  if (node.type === "image" || node.type === "imageReference") {
    return hasMeaningfulParsedCharacters(node.alt, rawImageAlt(node, source))
  }
  return nodeHasVisibleLinkLabel(node, source)
}

function nodeHasMeaningfulInlineDestination(
  node: AstNode,
  source: string,
  definitions: DefinitionIndex | undefined,
): boolean {
  if (node.type === "linkReference" || node.type === "imageReference") {
    const definition = definitions?.get(
      (node as LinkReference | ImageReference).identifier,
    )
    return Boolean(
      definition &&
      hasMeaningfulDestination(
        definition.url,
        definitionDestinationSource(definition, source),
      ),
    )
  }
  if (node.type !== "link" && node.type !== "image") return false
  const destination = (node as Link | Image).url
  const rawDestination =
    node.type === "link"
      ? directLinkDestinationSource(node as Link, source)
      : directImageDestinationSource(node, source)
  return hasMeaningfulDestination(destination, rawDestination)
}

function headingDepthOrderPasses(context: EvaluationContext) {
  return context.headings.every((heading, index) => {
    const previous = context.headings[index - 1]
    return !previous || heading.depth <= previous.depth + 1
  })
}

function listShapePasses(
  check: Extract<StructuralCheck, { kind: "list-shape" }>,
  context: EvaluationContext,
) {
  const scopedNodes = nodesInScope(context, check.scope)
  const candidates = check.recursive
    ? collectListCandidates(scopedNodes as AstNode[])
    : scopedNodes
        .filter((node): node is List => node.type === "list")
        .map((list) => ({ list, ancestorListOrders: [] }))
  return candidates
    .filter(
      ({ ancestorListOrders }) =>
        !check.descendantsOnly || ancestorListOrders.length > 0,
    )
    .some(({ list, ancestorListOrders }) => {
      const ordered = Boolean(list.ordered)
      return (
        (check.ordered === "either" || check.ordered === ordered) &&
        (check.ordered === "either" ||
          ancestorListOrders.every(
            (ancestorOrder) => ancestorOrder === ordered,
          )) &&
        inRange(list.children.length, check.minItems, check.maxItems) &&
        // A missing space or a literal bullet folds the next item into prose.
        (ordered || !list.children.some((item) => item.children.some((block) =>
          block.type === "paragraph" && block.children.some((inline) =>
            inline.type === "text" && /\n[ \t]*(?:[-+*]\p{L}|•[ \t])/u.test(sourceForNode(inline, context.source)),
          ),
        ))) &&
        (!check.requireNonemptyItems ||
          list.children.every(listItemHasContent)) &&
        (!check.requireVisibleItems ||
          list.children.every((item) =>
            listItemHasVisibleContent(item, context.source),
          )) &&
        (!check.requireTaskItems || list.children.every(isTaskItem))
      )
    })
}

function isTaskItem(item: ListItem): boolean {
  return item.checked === true || item.checked === false
}

function collectListCandidates(nodes: readonly AstNode[]) {
  const candidates: { list: List; ancestorListOrders: readonly boolean[] }[] = []

  function visit(node: AstNode, ancestorListOrders: readonly boolean[]) {
    const nextAncestorOrders =
      node.type === "list"
        ? [...ancestorListOrders, Boolean((node as List).ordered)]
        : ancestorListOrders

    if (node.type === "list") {
      candidates.push({ list: node as List, ancestorListOrders })
    }
    node.children?.forEach((child) => visit(child, nextAncestorOrders))
  }

  nodes.forEach((node) => visit(node, []))
  return candidates
}

function listItemHasContent(item: ListItem): boolean {
  return (item.children as AstNode[]).some(nodeHasNonListContent)
}

function nodeHasNonListContent(node: AstNode): boolean {
  if (node.type === "list") return false
  if (
    [node.value, node.alt].some(
      (content) => typeof content === "string" && content.trim().length > 0,
    )
  ) {
    return true
  }
  return node.children?.some(nodeHasNonListContent) ?? false
}

function listItemHasVisibleContent(item: ListItem, source: string): boolean {
  return (item.children as AstNode[]).some((node) =>
    nodeHasVisibleNonListContent(node, source),
  )
}

function nodeHasVisibleNonListContent(node: AstNode, source: string): boolean {
  if (node.type === "list") return false
  if (node.type === "text") {
    return hasMeaningfulParsedCharacters(
      node.value,
      sourceForNode(node, source),
    )
  }
  if (node.type === "inlineCode") {
    return hasVisibleInlineCodeContent(node as InlineCode, source)
  }
  if (node.type === "code") {
    return codeBlockHasMeaningfulContent(node as Code, source)
  }
  if (
    ["image", "imageReference"].includes(node.type) &&
    hasMeaningfulParsedCharacters(node.alt, rawImageAlt(node, source))
  ) {
    return true
  }
  if (
    ["html", "definition", "thematicBreak", "break"].includes(node.type)
  ) {
    return false
  }
  return (
    node.children?.some((child) =>
      nodeHasVisibleNonListContent(child, source),
    ) ?? false
  )
}

function rawImageAlt(node: AstNode, source: string): string {
  const raw = sourceForNode(node, source)
  const altEnd = findImageAltEnd(raw)
  return altEnd < 0 ? "" : raw.slice(2, altEnd)
}

function findImageAltEnd(raw: string): number {
  if (!raw.startsWith("![")) return -1
  let depth = 1
  for (let index = 2; index < raw.length; index += 1) {
    if (raw[index] === "\\" && index + 1 < raw.length) {
      index += 1
      continue
    }
    if (raw[index] === "[") depth += 1
    if (raw[index] !== "]") continue
    depth -= 1
    if (depth === 0) return index
  }
  return -1
}

function directImageDestinationSource(node: AstNode, source: string): string {
  const raw = sourceForNode(node, source)
  const altEnd = findImageAltEnd(raw)
  if (altEnd < 0 || !raw.slice(altEnd).startsWith("](")) return ""
  return destinationFromParenthesizedSource(raw.slice(altEnd + 2))
}

function blockquoteShapePasses(
  check: Extract<StructuralCheck, { kind: "blockquote-shape" }>,
  context: EvaluationContext,
) {
  const scopedNodes = nodesInScope(context, check.scope) as AstNode[]
  const candidates = (check.recursive ? descendants(scopedNodes) : scopedNodes)
    .filter((node): node is Blockquote => node.type === "blockquote")
  return candidates.some(
    (blockquote) =>
      !check.requireNonemptyContent || blockquoteHasDirectContent(blockquote),
  )
}

function blockquoteHasDirectContent(blockquote: Blockquote): boolean {
  return (blockquote.children as AstNode[]).some(nodeHasNonBlockquoteContent)
}

function inlineCodeShapePasses(
  check: Extract<StructuralCheck, { kind: "inline-code-shape" }>,
  context: EvaluationContext,
) {
  const candidates = descendants(
    nodesInScope(context, check.scope) as AstNode[],
  ).filter((node): node is InlineCode => node.type === "inlineCode")
  const count = check.requireNonemptyContent
    ? candidates.filter((node) =>
        hasVisibleInlineCodeContent(node, context.source),
      ).length
    : candidates.length
  return inRange(count, check.min, check.max)
}

function hasVisibleInlineCodeContent(node: InlineCode, source: string): boolean {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  const raw =
    typeof start === "number" && typeof end === "number"
      ? source.slice(start, end)
      : ""
  const delimiter = raw.match(/^`+/)?.[0]
  const value =
    delimiter && raw.endsWith(delimiter)
      ? raw.slice(delimiter.length, -delimiter.length)
      : node.value
  return (
    value
      .normalize("NFKC")
      .replace(
        /[\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\u2800]/gu,
        "",
      )
      .length > 0
  )
}

function linkShapePasses(
  check: Extract<StructuralCheck, { kind: "link-shape" }>,
  context: EvaluationContext,
) {
  const count = countQualifyingLinks(context, check.scope, check)
  return inRange(count, check.min, check.max)
}

export function countQualifyingLinks(
  context: EvaluationContext,
  scope: CheckScope,
  options: LinkShapeOptions,
): number {
  const definitions =
    options.allowReferences && options.requireNonemptyDestination
      ? firstDefinitionsByIdentifier(context)
      : undefined

  return descendants(nodesInScope(context, scope) as AstNode[])
    .filter(
      (node): node is Link | LinkReference =>
        node.type === "link" || node.type === "linkReference",
    )
    .filter((node) => linkSyntaxAllowed(node, context, options, definitions))
    .filter(
      (node) =>
        !options.requireNonemptyLabel ||
        linkHasVisibleLabel(node, context.source),
    ).length
}

function linkSyntaxAllowed(
  link: Link | LinkReference,
  context: EvaluationContext,
  options: LinkShapeOptions,
  definitions: DefinitionIndex | undefined,
): boolean {
  if (link.type === "linkReference") {
    if (!options.allowReferences) return false
    if (!options.requireNonemptyDestination) return true
    const definition = definitions?.get(link.identifier)
    return Boolean(
      definition &&
      hasMeaningfulDestination(
        definition.url,
        definitionDestinationSource(definition, context.source),
      ),
    )
  }

  const raw = sourceForNode(link as unknown as AstNode, context.source)
  const isAutolink = raw.startsWith("<")
  if (isAutolink ? !options.allowAutolinks : !raw.startsWith("[")) return false
  if (!options.requireNonemptyDestination) return true
  const rawDestination = isAutolink
    ? raw.slice(1, -1)
    : directLinkDestinationSource(link, context.source)
  return hasMeaningfulDestination(link.url, rawDestination)
}

function firstDefinitionsByIdentifier(
  context: EvaluationContext,
): DefinitionIndex {
  const definitions = new Map<string, Definition>()
  descendants(context.blocks as AstNode[])
    .filter((node): node is Definition => node.type === "definition")
    .sort(
      (left, right) =>
        (left.position?.start.offset ?? 0) -
        (right.position?.start.offset ?? 0),
    )
    .forEach((definition) => {
      if (!definitions.has(definition.identifier)) {
        definitions.set(definition.identifier, definition)
      }
    })
  return definitions
}

function directLinkDestinationSource(link: Link, source: string): string {
  const lastChild = link.children.at(-1)
  const labelEnd = lastChild?.position?.end.offset
  const linkEnd = link.position?.end.offset
  if (typeof labelEnd === "number" && typeof linkEnd === "number") {
    const suffix = source.slice(labelEnd, linkEnd)
    if (suffix.startsWith("](")) {
      return destinationFromParenthesizedSource(suffix.slice(2))
    }
  }

  const raw = sourceForNode(link as unknown as AstNode, source)
  const separator = raw.lastIndexOf("](")
  return separator < 0
    ? ""
    : destinationFromParenthesizedSource(raw.slice(separator + 2))
}

function definitionDestinationSource(
  definition: Definition,
  source: string,
): string {
  const raw = sourceForNode(definition as unknown as AstNode, source)
  const markerEnd = findDefinitionMarkerEnd(raw)
  return markerEnd < 0
    ? ""
    : destinationFromDefinitionSource(raw.slice(markerEnd))
}

function findDefinitionMarkerEnd(raw: string): number {
  for (let index = 0; index < raw.length - 1; index += 1) {
    if (raw[index] === "\\") {
      index += 1
      continue
    }
    if (raw[index] === "]" && raw[index + 1] === ":") return index + 2
  }
  return -1
}

function destinationFromDefinitionSource(source: string): string {
  let start = 0
  while (start < source.length && /[ \t\r\n]/.test(source[start]!)) {
    start += 1
  }
  return destinationToken(source, start, false)
}

function destinationFromParenthesizedSource(source: string): string {
  let start = 0
  while (start < source.length && /[ \t\r\n]/.test(source[start]!)) {
    start += 1
  }
  return destinationToken(source, start, true)
}

function destinationToken(
  source: string,
  start: number,
  stopAtOuterParenthesis: boolean,
): string {
  if (source[start] === "<") {
    let value = ""
    for (let index = start + 1; index < source.length; index += 1) {
      if (source[index] === "\\" && index + 1 < source.length) {
        value += source[index]! + source[index + 1]!
        index += 1
        continue
      }
      if (source[index] === ">") return value
      value += source[index]
    }
    return ""
  }

  let parenthesisDepth = 0
  let end = start
  for (; end < source.length; end += 1) {
    const character = source[end]!
    if (character === "\\" && end + 1 < source.length) {
      end += 1
      continue
    }
    if (/[ \t\r\n]/.test(character) && parenthesisDepth === 0) break
    if (character === "(") {
      parenthesisDepth += 1
      continue
    }
    if (character === ")") {
      if (parenthesisDepth === 0 && stopAtOuterParenthesis) break
      if (parenthesisDepth > 0) parenthesisDepth -= 1
    }
  }
  return source.slice(start, end)
}

function hasMeaningfulDestination(parsed: string, raw: string): boolean {
  return (
    hasMeaningfulCharacters(decodePercentEncoding(parsed)) &&
    hasMeaningfulCharacters(raw)
  )
}

function decodePercentEncoding(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function linkHasVisibleLabel(
  link: Link | LinkReference,
  source: string,
): boolean {
  return (link.children as AstNode[]).some((node) =>
    nodeHasVisibleLinkLabel(node, source),
  )
}

function nodeHasVisibleLinkLabel(node: AstNode, source: string): boolean {
  if (node.type === "inlineCode") {
    return hasVisibleInlineCodeContent(node as InlineCode, source)
  }
  if (node.type === "text") {
    return (
      hasMeaningfulCharacters(node.value) &&
      hasMeaningfulCharacters(sourceForNode(node, source))
    )
  }
  if (
    node.type === "html" ||
    node.type === "break" ||
    node.type === "image" ||
    node.type === "imageReference"
  ) return false
  return node.children?.some((child) => nodeHasVisibleLinkLabel(child, source)) ?? false
}

function sourceForNode(node: AstNode, source: string): string {
  const positionedNode = node as AstNode & {
    position?: { start?: { offset?: number }; end?: { offset?: number } }
  }
  const start = positionedNode.position?.start?.offset
  const end = positionedNode.position?.end?.offset
  return typeof start === "number" && typeof end === "number"
    ? source.slice(start, end)
    : ""
}

function hasMeaningfulCharacters(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value
      .normalize("NFKC")
      .replace(
        /[\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\u2800]/gu,
        "",
      )
      .length > 0
  )
}

function nodeHasNonBlockquoteContent(node: AstNode): boolean {
  if (node.type === "blockquote") return false
  if (
    ["text", "inlineCode", "code"].includes(node.type) &&
    hasVisibleCharacters(node.value)
  ) {
    return true
  }
  if (
    ["image", "imageReference"].includes(node.type) &&
    hasVisibleCharacters(node.alt)
  ) {
    return true
  }
  if (
    ["html", "definition", "thematicBreak", "break"].includes(node.type)
  ) {
    return false
  }
  return node.children?.some(nodeHasNonBlockquoteContent) ?? false
}

function hasVisibleCharacters(value: unknown): boolean {
  return (
    typeof value === "string" &&
    value
      .normalize("NFKC")
      .replace(/[\p{White_Space}\p{Default_Ignorable_Code_Point}]/gu, "")
      .length > 0
  )
}

function codeBlockPasses(
  check: Extract<StructuralCheck, { kind: "code-block" }>,
  context: EvaluationContext,
) {
  const blocks = descendants(nodesInScope(context, check.scope) as AstNode[])
    .filter((node): node is Code => node.type === "code")
    .filter((node) => !check.requireLanguageTag || Boolean(node.lang?.trim()))
    .filter((node) => !check.requireFenced || isFencedCode(context.source, node))
    .filter(
      (node) =>
        !check.requireClosedFence || isClosedFencedCode(context.source, node),
    )
    .filter(
      (node) =>
        !check.requireNonemptyContent ||
        codeBlockHasMeaningfulContent(node, context.source),
    )
  return inRange(blocks.length, check.min, check.max)
}

function codeBlockHasMeaningfulContent(node: Code, source: string): boolean {
  let rawContent = sourceForNode(node, source)
  if (isFencedCode(source, node)) {
    const lines = rawContent.split(/\r\n?|\n/)
    lines.shift()
    if (isClosedFencedCode(source, node)) lines.pop()
    rawContent = lines.join("\n")
  }
  return hasMeaningfulParsedCharacters(node.value, rawContent)
}

function hasMeaningfulParsedCharacters(
  parsedValue: unknown,
  rawSource: string,
): boolean {
  if (typeof parsedValue !== "string") return false
  const rawNullCount = [...rawSource].filter(
    (character) => character === "\u0000",
  ).length
  let remainingNullReplacements = rawNullCount
  const valueWithoutParserNullReplacements = parsedValue.replace(
    /\uFFFD/g,
    (character) => {
      if (remainingNullReplacements === 0) return character
      remainingNullReplacements -= 1
      return ""
    },
  )
  return hasMeaningfulCharacters(valueWithoutParserNullReplacements)
}

function blockSequencePasses(
  check: Extract<StructuralCheck, { kind: "block-sequence" }>,
  context: EvaluationContext,
) {
  const nodes = nodesInScope(context, check.scope)
  if (check.exact) {
    return (
      nodes.length === check.sequence.length &&
      nodes.every((node, index) => blockMatches(node, check.sequence[index]!))
    )
  }

  let sequenceIndex = 0
  for (const node of nodes) {
    const selector = check.sequence[sequenceIndex]
    if (selector && blockMatches(node, selector)) sequenceIndex += 1
  }
  return sequenceIndex === check.sequence.length
}

function documentLimitsPasses(
  check: Extract<StructuralCheck, { kind: "document-limits" }>,
  context: EvaluationContext,
) {
  return (
    inRange(context.blocks.length, check.minBlocks, check.maxBlocks) &&
    inRange(context.lineCount, check.minLines, check.maxLines) &&
    inRange(
      context.sourceCharacterCount,
      check.minSourceCharacters,
      check.maxSourceCharacters,
    )
  )
}

export function structuralCheckPasses(
  check: StructuralCheck,
  context: EvaluationContext,
): boolean {
  switch (check.kind) {
    case "block-count":
      return blockCountPasses(check, context)
    case "inline-presence":
      return inlinePresencePasses(check, context)
    case "heading-depth-order":
      return headingDepthOrderPasses(context)
    case "list-shape":
      return listShapePasses(check, context)
    case "blockquote-shape":
      return blockquoteShapePasses(check, context)
    case "inline-code-shape":
      return inlineCodeShapePasses(check, context)
    case "link-shape":
      return linkShapePasses(check, context)
    case "code-block":
      return codeBlockPasses(check, context)
    case "block-sequence":
      return blockSequencePasses(check, context)
    case "document-limits":
      return documentLimitsPasses(check, context)
  }
}
