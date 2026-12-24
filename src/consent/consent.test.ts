import { afterEach, expect, it, vi } from "vitest"
import { CONSENT_STORAGE_KEY, readConsent, storeConsent } from "./consent"

function blocked() {
  throw new Error("Storage blocked")
}

afterEach(() => {
  vi.restoreAllMocks()
})

it("persists a normal withdrawal", () => {
  storeConsent(true)
  expect(storeConsent(false)).toBe(true)
  expect(readConsent()?.analytics).toBe(false)
})

it("removes the old consent when writing fails", () => {
  storeConsent(true)
  vi.spyOn(localStorage, "setItem").mockImplementation(blocked)
  const result = storeConsent(false)
  expect(localStorage.getItem(CONSENT_STORAGE_KEY)).toBeNull()
  expect(result).toBe(true)
})

it("reports a failed withdrawal when the old consent remains", () => {
  storeConsent(true)
  vi.spyOn(localStorage, "setItem").mockImplementation(blocked)
  vi.spyOn(localStorage, "removeItem").mockImplementation(blocked)
  expect(storeConsent(false)).toBe(false)
  expect(readConsent()?.analytics).toBe(true)
})

it("reports an unsaved opt-in without removing a previous refusal", () => {
  storeConsent(false)
  vi.spyOn(localStorage, "setItem").mockImplementation(blocked)
  expect(storeConsent(true)).toBe(false)
  expect(readConsent()?.analytics).toBe(false)
})
