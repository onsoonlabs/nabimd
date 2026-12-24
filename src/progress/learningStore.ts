import { award, readCollection } from "./collection"
import { isMark } from "../app/marks"
import {
  FAMILIAR_PASSES,
  emptyLangProgress,
  emptyProgress,
  type LangProgress,
  type LearningProgress,
  type MarkRecord,
  RECENT_LIMIT,
} from "./learning"

/** localStorage key of the learner's progress (plan §4.5). No account. */
export const LEARNING_STORAGE_KEY = "nabimd.learning.v1"
export const RUN_STORAGE_KEY = "nabimd.run.v1"

/**
 * The retired drill kept its progress in sessionStorage under these keys.
 * They are removed unread on the first visit (plan §4.5).
 */
export const RETIRED_SESSION_KEYS = ["nabimd.progress.v5", "nabimd.session-seed.v1"] as const

export type StoredLearning = LearningProgress & {
  /** The editor's "start from a blank page" choice, remembered per browser. */
  blankPage?: boolean
}

function createMemoryStorage(): KeyValueStorage {
  const values = new Map<string, string>()
  return {
    temporary: true,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  }
}

type KeyValueStorage = { temporary?: boolean } & Pick<Storage, "getItem" | "setItem" | "removeItem">

/**
 * localStorage when it works; otherwise (Safari private windows, blocked
 * site data) a store that lasts for this page only, so the app still runs.
 */
export function resolveLearningStorage(): KeyValueStorage {
  try {
    const storage = window.localStorage
    const probe = "__nabimd_learning_probe__"
    try {
      storage.setItem(probe, "1")
      storage.removeItem(probe)
    } catch {
      // A full store may still have readable progress and allow deletion.
      if (
        storage.getItem(LEARNING_STORAGE_KEY) === null &&
        storage.getItem(RUN_STORAGE_KEY) === null
      ) return createMemoryStorage()
      return {
        temporary: true,
        getItem: (key) => storage.getItem(key),
        setItem(key, value) {
          storage.setItem(key, value)
          if (key === LEARNING_STORAGE_KEY) this.temporary = false
        },
        removeItem: (key) => storage.removeItem(key),
      }
    }
    return storage
  } catch {
    return createMemoryStorage()
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null
}

/** Keeps the readable parts of one language; anything malformed is dropped. */
function readLang(value: unknown): LangProgress {
  if (!isRecord(value)) return emptyLangProgress()
  const marks: LangProgress["marks"] = {}
  if (isRecord(value.marks)) {
    for (const [mark, record] of Object.entries(value.marks)) {
      if (!isMark(mark) || !isRecord(record)) continue
      const tries = count(record.tries)
      const passes = count(record.passes)
      const lastAt = count(record.lastAt)
      if (tries === null || passes === null || lastAt === null || passes > tries) {
        continue
      }
      marks[mark] = { tries, passes, lastAt } satisfies MarkRecord
    }
  }
  const recentIds = Array.isArray(value.recentIds)
    ? value.recentIds.filter((id): id is string => typeof id === "string").slice(0, RECENT_LIMIT)
    : []
  return { marks, recentIds }
}

export function parseLearning(raw: string | null): StoredLearning {
  if (raw === null) return emptyProgress()
  try {
    const value: unknown = JSON.parse(raw)
    if (!isRecord(value) || value.v !== 1) return emptyProgress()
    const progress: StoredLearning = {
      v: 1,
      ko: readLang(value.ko),
      en: readLang(value.en),
      ...(typeof value.blankPage === "boolean" ? { blankPage: value.blankPage } : {}),
    }
    if (value.collection) progress.collection = readCollection(value.collection)
    const earned = award(progress, FAMILIAR_PASSES)
    if (earned.ids.length || progress.collection) progress.collection = earned
    return progress
  } catch {
    return emptyProgress()
  }
}

export type LearningChange = (current: StoredLearning) => StoredLearning

/** One per tab. Only changes missing from the last stored snapshot need replay. */
export function createLearningStore(storage: KeyValueStorage) {
  function read() {
    try {
      return storage.getItem(LEARNING_STORAGE_KEY)
    } catch {
      return undefined // Unreadable, distinct from a verified deletion.
    }
  }

  let base = read() ?? null
  let current = parseLearning(base)
  // Each unsaved change keeps the snapshot it was made on, so a deletion
  // drops the ones it invalidated and not those earned afterwards.
  let pending: { change: LearningChange; on: string | null; setting: boolean }[] = []
  /** This tab's changes, saved or not, that no deletion has undone. */
  let standing = new WeakSet<LearningChange>()
  // Reads can jump ahead of queued events. Follow the snapshots in event
  // order too, so a deletion still matches the work it invalidated.
  let eventBase = base
  let observedDeletion: string | null = null

  function dropSetting() {
    pending = pending.filter(({ setting }) => !setting)
  }

  function adopt(raw: string | null) {
    if (raw === null) {
      pending = []
      standing = new WeakSet()
      eventBase = null
    }
    base = raw
    const stored = parseLearning(raw)
    if (stored.blankPage === current.blankPage) dropSetting()
    current = pending.reduce((value, { change }) => change(value), stored)
    return current
  }

  function sync(event?: StorageEvent) {
    const raw = read()
    let cleared = raw === null && base !== null
    if (event?.key === null || event?.newValue === null) {
      // clear() gives no oldValue. An empty store already observed by this
      // tab separates new checks from the still queued deletion.
      const delayed = observedDeletion !== null &&
        (event.key === null || event.oldValue === observedDeletion)
      const invalidates = event.key === null
        ? eventBase === null || eventBase !== raw
        : event.oldValue === eventBase
      if (!delayed && invalidates) {
        const last = pending.map(({ on }) => on).lastIndexOf(eventBase)
        pending = pending.slice(last + 1)
        standing = new WeakSet(pending.map(({ change }) => change))
        eventBase = null
        cleared = true
      }
      observedDeletion = null
    } else if (cleared) {
      observedDeletion = base
    } else if (event && event.oldValue === eventBase) {
      const next = event.newValue
      // A queued mode change can already have been reversed in the latest snapshot.
      const modeChanged = pending.some(({ setting, on }) => setting && on === eventBase) &&
        parseLearning(event.oldValue).blankPage !== parseLearning(next).blankPage
      if (modeChanged) dropSetting()
      pending = pending.map((entry) => entry.on === eventBase ? { ...entry, on: next } : entry)
      eventBase = next
      if (modeChanged) return adopt(raw === undefined ? next : raw)
    }
    if (!cleared && (raw === undefined || raw === base)) return null
    // An unreadable store after a deletion: only later checks have a snapshot.
    return adopt(raw === undefined ? pending.at(-1)?.on ?? null : raw)
  }

  function isTemporary() {
    return !!storage.temporary || pending.length > 0
  }

  function update(change: LearningChange) {
    const raw = read()
    if (raw !== undefined && raw !== base) {
      if (raw === null) observedDeletion = base
      adopt(raw)
    }
    const before = current
    current = change(before)
    if (current !== before) {
      const setting = before.blankPage !== current.blankPage
      if (setting) dropSetting()
      if (!pending.length) eventBase = base
      pending.push({ change, on: base, setting })
      standing.add(change)
    }
    // Never overwrite a snapshot we couldn't read.
    if (raw !== undefined) {
      try {
        const next = JSON.stringify(current)
        storage.setItem(LEARNING_STORAGE_KEY, next)
        base = next
        eventBase = next
        pending = []
      } catch {
        // Keep the change in memory until the next update.
      }
    }
    return { before, after: current, saved: !isTemporary() }
  }

  /** Whether a change made here is still part of the learner's progress. */
  function stands(change: LearningChange) {
    return standing.has(change) && !(base !== null && read() === null)
  }

  function clear() {
    if (!removeAndVerify(storage, LEARNING_STORAGE_KEY)) return false
    adopt(null)
    return true
  }

  return {
    get current() { return current },
    update,
    sync,
    clear,
    stands,
    isTemporary,
  }
}

export function removeAndVerify(storage: KeyValueStorage, key: string): boolean {
  try {
    storage.removeItem(key)
  } catch {
    // A retry may target a key that is already gone.
  }
  try {
    return storage.getItem(key) === null
  } catch {
    return false
  }
}

export function removeRetiredProgress() {
  try {
    for (const key of RETIRED_SESSION_KEYS) window.sessionStorage.removeItem(key)
  } catch {
    // Blocked storage held nothing of ours.
  }
}
