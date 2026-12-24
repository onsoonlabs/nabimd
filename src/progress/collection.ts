import { MARKS } from "../app/marks"
import type { LearningProgress } from "./learning"

export const BUTTERFLIES = ["sprout", "yellow", "tiger", "morpho", "black"] as const
export type Butterfly = (typeof BUTTERFLIES)[number]
export type Collection = { ids: Butterfly[]; docs: string[]; days: string[] }

export function localDay(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-")
}

export function streak(days: string[], today = new Date()) {
  const seen = new Set(days)
  const cursor = new Date(today)
  cursor.setHours(12, 0, 0, 0)
  if (!seen.has(localDay(cursor))) cursor.setDate(cursor.getDate() - 1)
  let count = 0
  while (seen.has(localDay(cursor))) {
    count++
    cursor.setDate(cursor.getDate() - 1)
  }
  return count
}

function strings(input: unknown) {
  return Array.isArray(input)
    ? [...new Set(input.filter((v): v is string => typeof v === "string"))]
    : []
}

export function readCollection(value: unknown): Collection {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {}
  // The original 100-document reward was saved as "gold".
  const ids = strings(raw.ids)
    .map((id) => (id === "gold" ? "black" : id))
    .filter((id): id is Butterfly => BUTTERFLIES.some((key) => key === id))
  return {
    ids: [...new Set(ids)],
    docs: strings(raw.docs)
      .filter((id) => /^(ko|en):[a-zA-Z0-9_-]+$/.test(id))
      .slice(0, 100),
    days: strings(raw.days).filter(
      (day) =>
        /^\d{4}-\d\d-\d\d$/.test(day) &&
        Number.isFinite(Date.parse(day)) &&
        new Date(day).toISOString().startsWith(day),
    ),
  }
}

export function award(
  progress: LearningProgress,
  threshold: number,
  pass?: { doc: string; at: number },
): Collection {
  const { ids, docs, days } = progress.collection ?? readCollection(null)
  const learned = pass ? [...new Set([...days, localDay(new Date(pass.at))])] : days
  const unique = pass ? [...docs.filter((doc) => doc !== pass.doc), pass.doc].slice(-100) : docs
  const counts = (["ko", "en"] as const).map(
    (lang) =>
      MARKS.filter(
        (mark) =>
          (lang === "ko" || mark !== "task-list") &&
          (progress[lang].marks[mark]?.passes ?? 0) >= threshold,
      ).length,
  )
  const conditions = {
    sprout:
      !!pass ||
      [progress.ko, progress.en].some((p) => Object.values(p.marks).some((r) => r.passes > 0)),
    yellow: Math.max(...counts) >= 3,
    tiger: learned.length >= 7,
    morpho: counts[0] === MARKS.length || counts[1] === MARKS.length - 1,
    black: unique.length >= 100,
  }
  return {
    ids: [...new Set([...ids, ...BUTTERFLIES.filter((id) => conditions[id])])],
    docs: unique,
    days: learned,
  }
}
