import { describe, expect, it, vi } from "vitest"
import { koreanItems } from "../app/bankKo"
import { MemoryStorage } from "../test/MemoryStorage"
import { localDay } from "./collection"
import { createRunStore } from "./runStore"

const key = "nabimd.run.v1"
const bank = koreanItems()
const items = bank.slice(0, 5)
const ids = items.map((item) => item.problem.id)
const day = localDay(new Date())

function run(index: number, passed = false) {
  return {
    day, lang: "ko" as const, items, index,
    results: items.map((_, i) => i <= index
      ? { passed: i < index || passed, source: "private", retriesBefore: 2 }
      : undefined),
  }
}

function twoTabs() {
  const storage = new MemoryStorage()
  const first = createRunStore(storage)
  const second = createRunStore(storage)
  first.open("ko", bank)
  first.save(run(0))
  second.open("ko", bank)
  return { storage, first, second }
}

describe("one run store per tab", () => {
  it("keeps today's run from a newer bank intact until it expires", () => {
    const { storage, first, second } = twoTabs()
    const olderBank = bank.slice(1)
    const local = (index: number) => ({ ...run(index), items: olderBank.slice(0, 5) })
    const original = storage.getItem(key)!
    expect(second.open("ko", olderBank)).toBeNull()
    second.save(local(0))
    second.save(local(1))
    expect(storage.getItem(key)).toBe(original)
    first.save(run(2))
    const ahead = storage.getItem(key)!
    expect(ahead).not.toBe(original)
    expect(second.canContinue(local(1))).toBe(true)
    expect(second.save(local(2))).toBe("skipped")
    second.save(local(5))
    expect(storage.getItem(key)).toBe(ahead)

    expect(second.open("ko", olderBank, true)).toBeNull()
    second.save(local(0))
    expect(storage.getItem(key)).toBe(ahead)
    storage.setItem(key, JSON.stringify({ ...JSON.parse(ahead), day: "2000-01-01" }))
    expect(second.open("ko", olderBank)).toBeNull()
    expect(second.save(local(1))).toBe("saved")
    expect(second.open("ko", olderBank)?.index).toBe(1)
  })

  it.each(["expired", "today", "empty"])("retries the opening read before choosing a set (%s)", (state) => {
    const storage = new MemoryStorage()
    if (state !== "empty") {
      storage.setItem(key, JSON.stringify({
        day: state === "today" ? day : "2000-01-01", lang: "ko", ids,
        index: 2, passed: [true, true, false, false, false],
      }))
    }
    const read = vi.spyOn(storage, "getItem").mockImplementationOnce(() => { throw new Error("busy") })
    const store = createRunStore(storage)
    const opened = store.open("ko", bank)
    if (state === "today") expect(opened).toMatchObject({ index: 2, items })
    else expect(opened).toBeNull()
    expect(read).toHaveBeenCalledTimes(2)
    const index = state === "today" ? 3 : 2
    expect(store.save(run(opened?.index ?? 0))).toBe("saved")
    expect(store.save(run(index))).toBe("saved")
    expect(createRunStore(storage).open("ko", bank)).toMatchObject({ index, items })
  })

  it("keeps reporting an unread opening until a safe save is possible", () => {
    const storage = new MemoryStorage()
    const store = createRunStore(storage)
    const read = vi.spyOn(storage, "getItem").mockImplementation(() => { throw new Error("blocked") })
    expect(store.open("ko", bank)).toBeNull()
    expect(read).toHaveBeenCalledTimes(2)
    expect(store.save(run(0))).toBe("failed")
    expect(store.canContinue(run(1))).toBe(true)
    expect(store.save(run(1))).toBe("failed")
    read.mockRestore()
    expect(storage.getItem(key)).toBeNull()
    expect(store.save(run(2))).toBe("saved")
    expect(createRunStore(storage).open("ko", bank)?.index).toBe(2)
  })

  it("does not claim a set discovered only after both opening reads failed", () => {
    const { storage, first } = twoTabs()
    first.save(run(2))
    const store = createRunStore(storage)
    const read = vi.spyOn(storage, "getItem").mockImplementation(() => { throw new Error("blocked") })
    expect(store.open("ko", bank)).toBeNull()
    read.mockRestore()
    expect(store.save(run(0))).toBe("failed")
    expect(store.canContinue(run(0))).toBe(false)
    expect(store.open("ko", bank)?.index).toBe(2)
  })

  it("writes only the v1 fields and allows its own sheet replacement", () => {
    const { storage, first } = twoTabs()
    first.save(run(1, true))
    first.save({ ...run(1), items: [items[0]!, bank[5]!, ...items.slice(2)] })
    expect(JSON.parse(storage.getItem(key)!)).toEqual({
      day, lang: "ko", ids: [ids[0], bank[5]!.problem.id, ...ids.slice(2)],
      index: 1, passed: [true, false, false, false, false],
    })
  })

  it("leaves a further save untouched across repeated checks until caught up", () => {
    const { storage, first, second } = twoTabs()
    first.save(run(2, true))
    const ahead = storage.getItem(key)
    const write = vi.spyOn(storage, "setItem")
    expect(second.save(run(0, true))).toBe("skipped")
    expect(second.save(run(1))).toBe("skipped")
    expect(write).not.toHaveBeenCalled()
    expect(storage.getItem(key)).toBe(ahead)
    expect(second.canContinue(run(1))).toBe(false)
    second.save(run(3))
    expect(JSON.parse(storage.getItem(key)!)).toMatchObject({
      index: 3, passed: [true, true, true, false, false],
    })
  })

  it("keeps a pass from either tab at the same position", () => {
    const { storage, first, second } = twoTabs()
    first.save(run(0, true))
    second.save(run(0))
    second.save(run(0))
    expect(second.canContinue(run(0))).toBe(false)
    expect(second.open("ko", bank)?.results[0]).toEqual({ passed: true })
    second.save(run(1))
    first.save(run(1, true))
    expect(JSON.parse(storage.getItem(key)!)).toMatchObject({
      index: 1, passed: [true, true, false, false, false],
    })
  })

  it("stops saving after deletion, even if identical data returns, until a new start", () => {
    const { storage, first, second } = twoTabs()
    const original = storage.getItem(key)!
    first.save(run(5))
    second.save(run(1))
    expect(storage.getItem(key)).toBeNull()
    expect(second.canContinue(run(1))).toBe(false)
    storage.setItem(key, original)
    second.save(run(5))
    expect(storage.getItem(key)).toBe(original)
    second.open("ko", bank, true)
    second.save(run(1))
    expect(JSON.parse(storage.getItem(key)!)).toMatchObject({ index: 1 })
  })

  it.each([
    { day: "2000-01-01" },
    { lang: "en" },
    { ids: [...ids].reverse() },
  ])("protects a different set from writes and completion: %o", (change) => {
    const { storage, first, second } = twoTabs()
    const other = JSON.stringify({ ...JSON.parse(storage.getItem(key)!), ...change })
    storage.setItem(key, other)
    first.save(run(5))
    second.save(run(2))
    second.save(run(5))
    expect(storage.getItem(key)).toBe(other)
    expect(second.canContinue(run(2))).toBe(false)
    second.clear()
    expect(storage.getItem(key)).toBeNull()
  })

  it("keeps the original snapshot after a failed clear without adopting another tab's save", () => {
    const { storage, first, second } = twoTabs()
    vi.spyOn(storage, "removeItem").mockImplementation(() => { throw new Error("blocked") })
    expect(first.clear()).toBe(false)
    first.save(run(2))
    expect(second.clear()).toBe(false)
    second.save(run(1))
    expect(JSON.parse(storage.getItem(key)!)).toMatchObject({ index: 2 })
  })

  it("keeps an unchanged in-memory run across midnight but expires it on reload", () => {
    const { first, storage } = twoTabs()
    const yesterday = { ...run(2), day: "2000-01-01" }
    first.save(yesterday)
    expect(first.canContinue(yesterday)).toBe(true)
    expect(createRunStore(storage).open("ko", bank)).toBeNull()
  })

  it("keeps memory and retries against the last successful write when storage fills", () => {
    const { first, storage } = twoTabs()
    vi.spyOn(storage, "setItem").mockImplementationOnce(() => { throw new Error("full") })
    expect(first.save(run(1))).toBe("failed")
    expect(first.canContinue(run(1))).toBe(true)
    expect(first.save(run(2))).toBe("saved")
    expect(JSON.parse(storage.getItem(key)!)).toMatchObject({ index: 2 })
  })

  it("reports failed completion and recovers when deletion works again", () => {
    const { first, storage } = twoTabs()
    first.save(run(4, true))
    vi.spyOn(storage, "removeItem").mockImplementationOnce(() => { throw new Error("blocked") })
    expect(first.save(run(5))).toBe("failed")
    expect(first.save(run(5))).toBe("saved")
    expect(storage.getItem(key)).toBeNull()
  })

  it.each(["getItem", "removeItem"] as const)("ignores the completed snapshot only in this tab when %s fails", (method) => {
    const { first, second, storage } = twoTabs()
    first.save(run(4, true))
    vi.spyOn(storage, method).mockImplementationOnce(() => { throw new Error("blocked") })
    expect(first.save(run(5))).toBe("failed")
    expect(second.open("ko", bank)?.index).toBe(4)
    expect(first.open("ko", bank)).toBeNull()
    expect(first.save(run(0))).toBe("saved")
    expect(first.open("ko", bank)?.index).toBe(0)
  })

  it("leaves an unread replacement intact and resumes it after completion", () => {
    const { first, second, storage } = twoTabs()
    first.save(run(4, true))
    const replacement = [...items].reverse()
    second.open("ko", bank, true)
    second.save({ ...run(1), items: replacement })
    const other = storage.getItem(key)
    vi.spyOn(storage, "getItem").mockImplementationOnce(() => { throw new Error("blocked") })
    expect(first.save(run(5))).toBe("failed")
    expect(storage.getItem(key)).toBe(other)
    expect(first.open("ko", bank)).toMatchObject({ index: 1, items: replacement })
  })

  it.each([
    { day: "2000-01-01" }, { lang: "en" as const }, { items: [...items].reverse() },
  ])("keeps an adopted snapshot unrelated to the unread completion: %o", (change) => {
    const { first, storage } = twoTabs()
    vi.spyOn(storage, "getItem").mockImplementationOnce(() => { throw new Error("blocked") })
    expect(first.save({ ...run(5), ...change })).toBe("failed")
    expect(first.open("ko", bank)?.index).toBe(0)
  })

  it("resumes a different snapshot written after a failed completion", () => {
    const { first, second, storage } = twoTabs()
    first.save(run(4, true))
    vi.spyOn(storage, "removeItem").mockImplementationOnce(() => { throw new Error("blocked") })
    first.save(run(5))
    second.open("ko", bank, true)
    second.save(run(1))
    expect(first.open("ko", bank)?.index).toBe(1)
  })

  it("resumes from temporary storage and replaces a broken snapshot on start", () => {
    const storage = Object.assign(new MemoryStorage(), { temporary: true })
    storage.setItem(key, "{")
    const tab = createRunStore(storage)
    expect(tab.open("ko", bank)).toBeNull()
    tab.save(run(2))
    expect(tab.open("ko", bank)).toMatchObject({ index: 2, items })
  })
})
