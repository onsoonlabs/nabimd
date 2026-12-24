import { describe, expect, it, vi } from "vitest"
import { MemoryStorage } from "../test/MemoryStorage"
import { createLearningStore, LEARNING_STORAGE_KEY as key, type StoredLearning } from "./learningStore"
import {
  emptyProgress,
  FAMILIAR_PASSES,
  markState,
  RECENT_LIMIT,
  recordCheck,
} from "./learning"

describe("learning progress", () => {
  it("moves a mark from not tried to tried to familiar", () => {
    let progress = emptyProgress()
    expect(markState(progress.ko, "blockquote")).toBe("new")

    progress = recordCheck(progress, "ko", {
      problemId: "a",
      marks: ["blockquote"],
      passed: false,
      at: 1,
    })
    expect(markState(progress.ko, "blockquote")).toBe("tried")

    for (let pass = 0; pass < FAMILIAR_PASSES; pass += 1) {
      progress = recordCheck(progress, "ko", {
        problemId: `p${pass}`,
        marks: ["blockquote"],
        passed: true,
        at: 2 + pass,
      })
    }
    expect(markState(progress.ko, "blockquote")).toBe("familiar")
    expect(progress.ko.marks.blockquote).toEqual({
      tries: 1 + FAMILIAR_PASSES,
      passes: FAMILIAR_PASSES,
      lastAt: 1 + FAMILIAR_PASSES,
    })
  })

  it("keeps the two languages apart", () => {
    const progress = recordCheck(emptyProgress(), "en", {
      problemId: "x",
      marks: ["table"],
      passed: true,
      at: 1,
    })
    expect(markState(progress.en, "table")).toBe("tried")
    expect(markState(progress.ko, "table")).toBe("new")
  })

  it("keeps a short newest-first list of written documents", () => {
    let progress = emptyProgress()
    for (let index = 0; index < RECENT_LIMIT + 5; index += 1) {
      progress = recordCheck(progress, "ko", {
        problemId: `doc-${index}`,
        marks: ["heading"],
        passed: true,
        at: index,
      })
    }
    progress = recordCheck(progress, "ko", {
      problemId: "doc-10",
      marks: ["heading"],
      passed: true,
      at: 99,
    })
    expect(progress.ko.recentIds).toHaveLength(RECENT_LIMIT)
    expect(progress.ko.recentIds[0]).toBe("doc-10")
    expect(progress.ko.recentIds.filter((id) => id === "doc-10")).toHaveLength(1)
  })
})

function twoTabs() {
  const storage = new MemoryStorage()
  const first = createLearningStore(storage)
  const second = createLearningStore(storage)
  return { storage, first, second, saved: () => JSON.parse(storage.getItem(key)!) }
}

function pass(problemId: string, lang: "ko" | "en" = "ko") {
  return (progress: StoredLearning) =>
    recordCheck(progress, lang, { problemId, marks: ["heading"], passed: true, at: 1 })
}

function blocked(): never {
  throw new Error("blocked")
}

describe("one learning store per tab", () => {
  it("reads without rewriting and keeps the warning for temporary storage", () => {
    const storage = Object.assign(new MemoryStorage(), { temporary: true })
    storage.setItem(key, '{"v":1,"blankPage":true}')
    const write = vi.spyOn(storage, "setItem")
    const tab = createLearningStore(storage)
    expect(tab.current).toEqual({ ...emptyProgress(), blankPage: true })
    expect(write).not.toHaveBeenCalled()
    expect(tab.update(pass("a")).saved).toBe(false)
    expect(tab.isTemporary()).toBe(true)
    expect(tab.sync()).toBeNull()
  })

  it("keeps both languages and the collection across alternating writes", () => {
    const { first, second, saved } = twoTabs()
    first.update(pass("a"))
    second.update(pass("b", "en"))
    const { before, after, saved: success } = first.update(pass("c"))
    expect(before.collection?.docs).toEqual(["ko:a", "en:b"])
    expect(success).toBe(true)
    expect(saved()).toEqual(after)
    expect(saved()).toMatchObject({
      ko: { recentIds: ["c", "a"] }, en: { recentIds: ["b"] },
      collection: { docs: ["ko:a", "en:b", "ko:c"] },
    })
  })

  it("counts a pass in each tab on the same mark", () => {
    const { first, second, saved } = twoTabs()
    first.update(pass("a"))
    second.update(pass("a"))
    expect(saved().ko.marks.heading).toEqual({ tries: 2, passes: 2, lastAt: 1 })
    expect(saved().collection.docs).toEqual(["ko:a"])
  })

  it("merges the blank page choice with checks in either order", () => {
    const { first, second, saved } = twoTabs()
    first.update(pass("a"))
    second.update((current) => ({ ...current, blankPage: true }))
    first.update(pass("b"))
    expect(saved()).toMatchObject({ blankPage: true, ko: { recentIds: ["b", "a"] } })
  })

  it.each([true, false])("retries a failed pass and only unresolved settings (mode changed: %s)", (changed) => {
    const { storage, first, second, saved } = twoTabs()
    const mode = (blankPage: boolean) => (current: StoredLearning) => ({ ...current, blankPage })
    first.update(mode(false))
    const original = storage.getItem(key)
    vi.spyOn(storage, "setItem").mockImplementationOnce(blocked).mockImplementationOnce(blocked)
    first.update(mode(true))
    first.update(pass("pending"))
    if (changed) {
      second.update(mode(true))
      const intermediate = storage.getItem(key)
      second.update(mode(false))
      // Both events arrive after the stored value has returned to the original.
      first.sync(new StorageEvent("storage", { key, oldValue: original, newValue: intermediate }))
      first.sync(new StorageEvent("storage", { key, oldValue: intermediate, newValue: original }))
    }
    second.update(pass("other", "en"))
    first.sync(new StorageEvent("storage", { key, oldValue: original, newValue: storage.getItem(key) }))
    expect(first.isTemporary()).toBe(true)
    first.update(pass("next"))
    expect(saved()).toMatchObject({
      blankPage: !changed,
      ko: { marks: { heading: { tries: 2, passes: 2 } } },
      collection: { docs: ["en:other", "ko:pending", "ko:next"] },
    })
  })

  it("replays only failed writes in order over another tab's progress until saved", () => {
    const { storage, first, second, saved } = twoTabs()
    first.update(pass("a"))
    vi.spyOn(storage, "setItem").mockImplementationOnce(blocked).mockImplementationOnce(blocked)
    expect(first.update(pass("b")).saved).toBe(false)
    expect(first.update(pass("c")).after.ko.recentIds).toEqual(["c", "b", "a"])
    second.update(pass("d"))
    expect(first.sync()?.ko.recentIds).toEqual(["c", "b", "d", "a"])
    expect(saved().ko.recentIds).toEqual(["d", "a"])
    second.update(pass("e"))
    expect(first.update(pass("f")).saved).toBe(true)
    expect(saved().ko.recentIds).toEqual(["f", "c", "b", "e", "d", "a"])
    second.update(pass("g"))
    expect(first.sync()?.ko.marks.heading?.passes).toBe(7)
  })

  it("starts from empty when the other tab cleared progress before a check", () => {
    const { first, second, saved } = twoTabs()
    first.update(pass("old"))
    expect(second.clear()).toBe(true)
    expect(first.update(pass("new")).before).toEqual(emptyProgress())
    expect(saved()).toEqual(pass("new")(emptyProgress()))
  })

  it.each([true, false])("counts a retried check without moving lastAt back (passed: %s)", (passed) => {
    const { storage, first, second, saved } = twoTabs()
    vi.spyOn(storage, "setItem").mockImplementationOnce(blocked)
    first.update((progress) => recordCheck(progress, "ko", {
      problemId: "older", marks: ["heading", "bold"], passed, at: 1000,
    }))
    second.update((progress) => recordCheck(progress, "ko", {
      problemId: "newer", marks: ["heading"], passed: true, at: 2000,
    }))
    first.update((progress) => ({ ...progress, blankPage: true }))
    expect(saved().ko.marks).toEqual({
      heading: { tries: 2, passes: passed ? 2 : 1, lastAt: 2000 },
      bold: { tries: 1, passes: passed ? 1 : 0, lastAt: 1000 },
    })
    expect(saved().ko.recentIds).toEqual(["older", "newer"])
    expect(saved().collection.docs).toEqual(passed ? ["ko:newer", "ko:older"] : ["ko:newer"])
  })

  it("discards pending checks too when the other tab clears progress", () => {
    const { storage, first, second, saved } = twoTabs()
    first.update(pass("old"))
    vi.spyOn(storage, "setItem").mockImplementationOnce(blocked)
    first.update(pass("pending"))
    second.clear()
    expect(first.sync()).toEqual(emptyProgress())
    first.update(pass("new"))
    expect(saved()).toEqual(pass("new")(emptyProgress()))
  })

  it("discards a failed first check on clear even without a stored learning key", () => {
    const { storage, first, saved } = twoTabs()
    storage.setItem("onsoon-lang", "ko")
    vi.spyOn(storage, "setItem").mockImplementationOnce(blocked)
    first.update(pass("pending"))
    storage.clear()
    first.sync(new StorageEvent("storage"))
    first.update(pass("new"))
    expect(saved()).toEqual(pass("new")(emptyProgress()))
  })

  it.each([key, null])("handles a late deletion after syncing a newer save (%s)", (eventKey) => {
    const { storage, first, second, saved } = twoTabs()
    first.update(pass("old"))
    const original = storage.getItem(key)
    vi.spyOn(storage, "setItem").mockImplementationOnce(blocked)
    first.update(pass("pending"))
    second.update(pass("intermediate"))
    const intermediate = storage.getItem(key)
    if (eventKey === null) storage.clear()
    else second.clear()
    second.update(pass("new", "en"))
    const latest = storage.getItem(key)
    first.sync(new StorageEvent("storage", { key, oldValue: original, newValue: intermediate }))
    first.sync(new StorageEvent("storage", eventKey === null ? {} : { key, oldValue: intermediate }))
    first.sync(new StorageEvent("storage", { key, newValue: latest }))
    first.update((progress) => ({ ...progress, blankPage: true }))
    expect(saved()).toEqual({ ...pass("new", "en")(emptyProgress()), blankPage: true })
  })

  it.each([key, null])("retains a new failed check after observing the reset and a newer save (%s)", (eventKey) => {
    const { storage, first, second, saved } = twoTabs()
    first.update(pass("old"))
    const oldValue = eventKey === null ? null : storage.getItem(key)
    if (eventKey === null) storage.clear()
    else second.clear()
    first.update(pass("new"))
    vi.spyOn(storage, "setItem").mockImplementationOnce(blocked)
    first.update(pass("pending"))
    second.update(pass("other", "en"))
    first.sync(new StorageEvent("storage", { key: eventKey, oldValue }))
    first.update((progress) => ({ ...progress, blankPage: true }))
    expect(saved().collection.docs).toEqual(["ko:new", "en:other", "ko:pending"])
  })

  it.each([key, null])("drops only the checks made before a late deletion (%s)", (eventKey) => {
    const { storage, first, second, saved } = twoTabs()
    first.update(pass("old"))
    const original = storage.getItem(key)
    const write = vi.spyOn(storage, "setItem")
    write.mockImplementationOnce(blocked)
    first.update(pass("before"))
    second.update(pass("intermediate"))
    const intermediate = storage.getItem(key)
    if (eventKey === null) storage.clear()
    else second.clear()
    second.update(pass("other", "en"))
    const latest = storage.getItem(key)
    write.mockImplementationOnce(blocked)
    first.update(pass("after"))
    first.sync(new StorageEvent("storage", { key, oldValue: original, newValue: intermediate }))
    const cleared = first.sync(new StorageEvent("storage", eventKey === null ? {} : { key, oldValue: intermediate }))
    expect(cleared?.collection?.docs).toEqual(["en:other", "ko:after"])
    first.sync(new StorageEvent("storage", { key, newValue: latest }))
    first.update((progress) => ({ ...progress, blankPage: true }))
    expect(saved().collection.docs).toEqual(["en:other", "ko:after"])
  })

  it("ignores a late event after saving over another tab's progress", () => {
    const { first, second, storage } = twoTabs()
    first.update(pass("a"))
    const { after } = second.update(pass("b"))
    const write = vi.spyOn(storage, "setItem")
    expect(second.sync()).toBeNull()
    expect(second.current).toBe(after)
    expect(write).not.toHaveBeenCalled()
  })

  it("keeps memory when reading or clearing fails and recovers without losing unseen work", () => {
    const { first, second, storage, saved } = twoTabs()
    first.update(pass("a"))
    second.update(pass("b"))
    vi.spyOn(storage, "getItem").mockImplementationOnce(blocked)
    const { after } = first.update(pass("c"))
    expect(after.ko.recentIds).toEqual(["c", "a"])
    vi.spyOn(storage, "removeItem").mockImplementationOnce(blocked)
    expect(first.clear()).toBe(false)
    expect(first.current).toBe(after)
    first.update(pass("d"))
    expect(saved().ko.recentIds).toEqual(["d", "c", "b", "a"])
  })
})
