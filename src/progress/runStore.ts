import type { PracticeItem } from "../app/practiceItem"
import { RUN_SIZE } from "../app/selection"
import type { Lang } from "../i18n/text"
import { localDay } from "./collection"
import { removeAndVerify, type resolveLearningStorage, RUN_STORAGE_KEY as key } from "./learningStore"

type Store = ReturnType<typeof resolveLearningStorage>

type Run = {
  day: string
  lang: Lang
  items: PracticeItem[]
  index: number
  results: ({ passed: boolean } | undefined)[]
}

function parse(raw: string | null, day: string, lang: Lang) {
  if (!raw) return null
  try {
    const saved = JSON.parse(raw)
    const { ids, index, passed } = saved
    if (
      lang !== saved.lang || day !== saved.day ||
      !Array.isArray(ids) || ids.length !== RUN_SIZE || new Set(ids).size !== RUN_SIZE ||
      !ids.every((id) => typeof id === "string" && id.trim().length > 0) ||
      !Number.isInteger(index) || index < 0 || index >= RUN_SIZE ||
      !Array.isArray(passed) || passed.length !== RUN_SIZE ||
      !passed.every((flag, i) => typeof flag === "boolean" && (i === index || flag === (i < index)))
    ) return null
    return { ids, index: index as number, passed }
  } catch {
    return null
  }
}

/** One per tab. Only opening or successfully saving adopts a snapshot.
 * Merely noticing another tab is ahead must not authorize the next stale check. */
export function createRunStore(storage: Store) {
  // null means we opened an empty store; undefined means we lost this set.
  const unread = Symbol("unread")
  const memoryOnly = Symbol("memoryOnly")
  let base: string | null | undefined | typeof unread | typeof memoryOnly
  // A failed completion must not reopen the same snapshot in this tab.
  let completedRaw: string | null = null

  function readOpening(): string | null | typeof unread {
    try {
      return storage.getItem(key)
    } catch {
      return unread
    }
  }

  function open(lang: Lang, bank: readonly PracticeItem[], fresh = false) {
    // Retry before picking a new set. A later save cannot restore today's sheets.
    base = readOpening()
    if (base === unread) base = readOpening()
    if (base === unread || base === completedRaw) return null
    const day = localDay(new Date())
    const saved = parse(base, day, lang)
    if (!saved) return null
    const items: PracticeItem[] = []
    for (const id of saved.ids) {
      const item = bank.find((candidate) => candidate.problem.id === id)
      if (!item) {
        // Even a fresh start must leave a newer bank's set to its own tab.
        base = memoryOnly
        return null
      }
      items.push(item)
    }
    if (fresh) return null
    return { day, items, index: saved.index,
      results: saved.passed.map((flag) => flag ? { passed: true as const } : undefined) }
  }

  function clear() {
    if (!removeAndVerify(storage, key)) return false
    base = undefined
    completedRaw = null
    return true
  }

  function matchingRun(run: Run, raw: string | null) {
    const saved = parse(raw, run.day, run.lang)
    return saved?.ids.every((id, i) => id === run.items[i]?.problem.id) ? saved : null
  }

  function isCurrent(run: Run, raw: string | null) {
    // Without an opening snapshot only an empty store is safe to claim.
    if (base === unread) return raw === null
    if (raw === base) return true
    const saved = matchingRun(run, raw)
    if (!saved) {
      base = undefined
      return false
    }
    // Valid passes form a prefix. The further index already includes every
    // earlier pass; at a tie keep the copy that passed the current sheet.
    if (saved.index !== run.index) return saved.index < run.index
    return !saved.passed[run.index] || run.results[run.index]?.passed === true
  }

  function canContinue(run: Run) {
    if (base === memoryOnly) return true
    if (base === undefined) return false
    try {
      return isCurrent(run, storage.getItem(key))
    } catch {
      return true // Unreadable storage: keep the in-memory answers.
    }
  }

  function save(run: Run): "saved" | "skipped" | "failed" {
    if (base === undefined || base === memoryOnly) return "skipped"
    try {
      const current = storage.getItem(key)
      if (!isCurrent(run, current)) return base === unread ? "failed" : "skipped"
      const { day, lang, index } = run
      if (run.items.length !== RUN_SIZE || index >= RUN_SIZE) {
        if (clear()) return "saved"
        completedRaw = current
        return "failed"
      }
      // Project explicitly. Neither answers nor attempts belong in storage.
      const ids = run.items.map((item) => item.problem.id)
      const passed = run.results.map((result) => result?.passed === true)
      const raw = JSON.stringify({ day, lang, ids, index, passed })
      storage.setItem(key, raw)
      base = raw
      completedRaw = null
      return "saved"
    } catch {
      // A failed read gives no authority to delete. Exclude only our own completed set.
      if (
        base !== unread && run.index >= RUN_SIZE &&
        run.items.length === RUN_SIZE && matchingRun(run, base)
      ) {
        completedRaw = base
      }
      return "failed"
    }
  }

  return { open, save, clear, canContinue }
}
