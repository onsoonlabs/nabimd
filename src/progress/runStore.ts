import type { PracticeItem } from "../app/practiceItem"
import { RUN_SIZE } from "../app/selection"
import type { Lang } from "../i18n/text"
import { localDay } from "./collection"
import type { resolveLearningStorage } from "./learningStore"

type Store = ReturnType<typeof resolveLearningStorage>
const key = "nabimd.run.v1"

export function clearRun(storage: Store) {
  try {
    storage.removeItem(key)
  } catch {
    // Storage can become unavailable while practising.
  }
}

export function resumeRun(storage: Store, lang: Lang, bank: readonly PracticeItem[]) {
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const { day, lang: savedLang, ids, index, passed } = JSON.parse(raw)
    if (
      lang !== savedLang || day !== localDay(new Date()) ||
      !Array.isArray(ids) || ids.length !== RUN_SIZE || new Set(ids).size !== RUN_SIZE ||
      !Number.isInteger(index) || index < 0 || index >= RUN_SIZE ||
      !Array.isArray(passed) || passed.length !== RUN_SIZE ||
      !passed.every((flag, i) => typeof flag === "boolean" && (i === index || flag === (i < index)))
    ) return null
    const items: PracticeItem[] = []
    for (const id of ids) {
      const item = bank.find((candidate) => candidate.problem.id === id)
      if (!item) return null
      items.push(item)
    }
    return { day: day as string, items, index: index as number,
      results: passed.map((flag) => flag ? { passed: true as const } : undefined) }
  } catch {
    return null
  }
}

export function saveRun(storage: Store, run: {
  day: string
  lang: Lang
  items: PracticeItem[]
  index: number
  results: ({ passed: boolean } | undefined)[]
}) {
  const { day, lang, index } = run
  if (run.items.length !== RUN_SIZE || index >= RUN_SIZE) return clearRun(storage)
  try {
    // Project explicitly. Neither answers nor attempts belong in storage.
    const ids = run.items.map((item) => item.problem.id)
    const passed = run.results.map((result) => result?.passed === true)
    storage.setItem(key, JSON.stringify({ day, lang, ids, index, passed }))
  } catch {
    // The in-memory run is still usable.
  }
}
