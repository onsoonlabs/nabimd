import { expect, it } from "vitest"
import { koreanItems } from "./bankKo"
import { englishItems } from "./bankEn"
import { questions, remaining } from "./quiz"

it("has three verified short variants per mark in each language", () => {
  for (const bank of [koreanItems(), englishItems()]) {
    const set = questions(bank)
    expect(set).toHaveLength(5)
    for (const group of set) {
      expect(new Set(group.map((q) => q.id)).size).toBe(3)
      for (const q of group) {
        expect(q.grade("")).toBe(false)
        expect(q.grade(q.line.slice(q.prefix.length, q.prefix.length + q.size))).toBe(true)
      }
    }
  }
})

it("measures wall time, including the last millisecond", () => {
  expect([0, 1000, 59000, 59999, 60000, 62000].map((now) => remaining(60000, now))).toEqual([
    60, 59, 1, 1, 0, 0,
  ])
})
