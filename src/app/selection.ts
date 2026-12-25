import { markState, type LangProgress, type MarkState } from "../progress/learning"
import type { MarkId } from "./marks"
import type { PracticeItem } from "./practiceItem"

/** "오늘의 다섯 장" — a bundle, not a turn: no score, no rail (plan §2). */
export const RUN_SIZE = 5

export type Random = () => number

const STATE_ORDER: Readonly<Record<MarkState, number>> = {
  new: 0,
  tried: 1,
  familiar: 2,
}

/**
 * The order new marks are introduced in: the ones a stranger to Markdown can
 * read at a glance first, the developer-flavoured ones (code, tables) last.
 * A first visit's five open with 제목 → 굵게 → 목록 → 기울임 instead of a
 * random draw that could start on a README code block.
 */
export const INTRO_ORDER: readonly MarkId[] = [
  "heading",
  "bold",
  "unordered-list",
  "italic",
  "ordered-list",
  "blockquote",
  "link",
  "task-list",
  "inline-code",
  "image",
  "table",
  "code-block",
]

function pickRandom<T>(values: readonly T[], random: Random): T | undefined {
  if (values.length === 0) return undefined
  return values[Math.min(values.length - 1, Math.floor(random() * values.length))]
}

type SelectionProgress = LangProgress & { passedDocs?: readonly string[] }

/** Avoid recent sheets when possible, then prefer unpassed sheets or the oldest pass. */
function pickPreferringFresh(
  candidates: readonly PracticeItem[],
  progress: SelectionProgress,
  random: Random,
): PracticeItem | undefined {
  const fresh = candidates.filter(({ problem }) => !progress.recentIds.includes(problem.id))
  const pool = fresh.length ? fresh : candidates
  const docs = progress.passedDocs ?? []
  const order = pool.map(({ problem }) => docs.indexOf(`${problem.locale ?? "en"}:${problem.id}`))
  // Unpassed sheets rank first (-1). Keep one draw per choice even for a single oldest sheet.
  const earliest = Math.min(...order)
  return pickRandom(pool.filter((_, i) => order[i] === earliest), random)
}

function sharesMark(item: PracticeItem, marks: readonly MarkId[]): boolean {
  return item.marks.some((mark) => marks.includes(mark))
}

type SheetHistory = { avoidIds: readonly string[]; skippedIds?: readonly string[] }

/** Prefer unseen sheets within the best eligible group, then the oldest skip. */
export function pickMixed(
  items: readonly PracticeItem[],
  preceding: readonly PracticeItem[],
  progress: SelectionProgress,
  { avoidIds, skippedIds }: SheetHistory,
  random: Random = Math.random,
): PracticeItem | undefined {
  const mixed = items.filter((item) => item.mixed && !avoidIds.includes(item.problem.id))
  const last = preceding.at(-1)
  const apart = last ? mixed.filter((item) => !sharesMark(item, last.marks)) : mixed
  const met = new Set(preceding.flatMap((entry) => entry.marks))
  const known = apart.filter((item) =>
    item.marks.every((mark) => met.has(mark) || markState(progress, mark) !== "new"),
  )
  const candidates = known.length > 0 ? known : apart.length > 0 ? apart : mixed
  return pickUnskipped(candidates, progress, random, skippedIds)
}

function pickUnskipped(
  candidates: readonly PracticeItem[],
  progress: SelectionProgress,
  random: Random,
  skippedIds: readonly string[] = [],
): PracticeItem | undefined {
  const unseen = candidates.filter((item) => !skippedIds.includes(item.problem.id))
  if (unseen.length) return pickPreferringFresh(unseen, progress, random)
  for (const id of skippedIds) {
    const skipped = candidates.find((item) => item.problem.id === id)
    if (skipped) return skipped
  }
}

/**
 * Today's five. Marks the learner has not tried come first, in
 * `INTRO_ORDER`, then the ones with the fewest passes; neighbouring
 * documents never practise the same mark; at most one mixed document, and it
 * closes the bundle, preferring one whose marks the learner has met. The old turn
 * rules (repair inserts, weights) are not used.
 *
 * With fewer documents than slots (the three Korean samples), documents
 * repeat, still never next to themselves.
 */
export function pickTodayFive(
  items: readonly PracticeItem[],
  progress: SelectionProgress,
  random: Random = Math.random,
): PracticeItem[] {
  const singles = items.filter((item) => !item.mixed)
  const hasMixed = items.some((item) => item.mixed)

  const ranked = [...new Set(singles.map((item) => item.marks[0]))]
    .map((mark) => {
      const state = markState(progress, mark)
      return {
        mark,
        state: STATE_ORDER[state],
        passes: progress.marks[mark]?.passes ?? 0,
        // Untried marks come in a fixed order; the rest are shuffled.
        tiebreak: state === "new" ? INTRO_ORDER.indexOf(mark) : random(),
      }
    })
    .sort(
      (left, right) =>
        left.state - right.state || left.passes - right.passes || left.tiebreak - right.tiebreak,
    )
    .map(({ mark }) => mark)

  const singleSlots = hasMixed && singles.length > 0 ? RUN_SIZE - 1 : RUN_SIZE
  const run: PracticeItem[] = []
  const used = new Set<string>()
  const queue = [...ranked]

  for (let slot = 0; slot < singleSlots && queue.length > 0; slot += 1) {
    const previous = run.at(-1)
    const queueIndex = queue.findIndex((mark) => !previous || !previous.marks.includes(mark))
    if (queueIndex < 0) break
    const [mark] = queue.splice(queueIndex, 1) as [MarkId]
    queue.push(mark)

    const ofMark = singles.filter((item) => item.marks[0] === mark)
    const unused = ofMark.filter((item) => !used.has(item.problem.id))
    const choice =
      pickPreferringFresh(unused, progress, random) ??
      pickPreferringFresh(
        ofMark.filter((item) => item.problem.id !== previous?.problem.id),
        progress,
        random,
      )
    if (!choice) continue
    used.add(choice.problem.id)
    run.push(choice)
  }

  if (hasMixed && run.length < RUN_SIZE) {
    const choice = pickMixed(items, run, progress, { avoidIds: [] }, random)
    if (choice) run.push(choice)
  }

  if (
    run[0]?.marks[0] === "heading" &&
    !progress.recentIds.length &&
    !Object.keys(progress.marks).length
  ) {
    const first = singles.find(
      (item) =>
        item.problem.id === "ko-heading-moa-memo-readme" || item.problem.id === "l1-heading-apple",
    )
    if (first && !run.slice(1).includes(first)) run[0] = first
  }
  return run
}

/**
 * The document a map cell (or 다음 장 in mark practice) opens: a
 * single-mark document of that mark, avoiding the given ids and preferring
 * ones not written recently. A mark with no document of its own opens
 * nothing; borrowing a document written for another mark would teach that
 * other mark's lesson under this one's name.
 */
export function pickForMark(
  items: readonly PracticeItem[],
  mark: MarkId,
  progress: SelectionProgress,
  avoidIds: readonly string[] = [],
  random: Random = Math.random,
): PracticeItem | null {
  return pickAnotherForMark(items, mark, progress, { avoidIds }, random) ??
    pickAnotherForMark(items, mark, progress, { avoidIds: [] }, random) ?? null
}

/** A replacement must never take a sheet already in the bundle. */
export function pickAnotherForMark(
  items: readonly PracticeItem[],
  mark: MarkId,
  progress: SelectionProgress,
  { avoidIds, skippedIds }: SheetHistory,
  random: Random = Math.random,
): PracticeItem | undefined {
  const candidates = items.filter(
    (item) => !item.mixed && item.marks[0] === mark && !avoidIds.includes(item.problem.id),
  )
  return pickUnskipped(candidates, progress, random, skippedIds)
}

export function hasDocumentForMark(items: readonly PracticeItem[], mark: MarkId): boolean {
  return items.some((item) => !item.mixed && item.marks[0] === mark)
}
