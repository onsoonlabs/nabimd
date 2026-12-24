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

const beacon = window as Window & { __cfBeacon?: unknown }
const scripts = () => document.querySelectorAll<HTMLScriptElement>("script[data-cf-beacon]")
let stopWatching: (() => void) | undefined

afterEach(() => {
  stopWatching?.()
  scripts().forEach((script) => script.remove())
  delete beacon.__cfBeacon
})

async function startTab(executed = true) {
  vi.resetModules()
  const consent = await import("./consent")
  storeConsent(true)
  consent.startAnalyticsIfConsented()
  stopWatching = consent.watchConsentChanges()
  const script = scripts()[0]!
  const config = { spa: true, load: "single" }
  if (executed) {
    beacon.__cfBeacon = config
    script.dispatchEvent(new Event("load"))
  }
  return { script, config, ...consent }
}

function storage(key: string | null = CONSENT_STORAGE_KEY) {
  window.dispatchEvent(new StorageEvent("storage", { key }))
}

it.each(["withdraw", "remove", "clear"])("stops a running beacon on external %s", async (action) => {
  const tab = await startTab()
  if (action === "withdraw") storeConsent(false)
  if (action === "remove") localStorage.removeItem(CONSENT_STORAGE_KEY)
  if (action === "clear") localStorage.clear()
  storage(action === "clear" ? null : CONSENT_STORAGE_KEY)
  expect(beacon.__cfBeacon).toBeUndefined()
  expect(tab.analyticsLoaded()).toBe(false)
})

it("ignores unrelated keys and reads the current choice for a delayed event", async () => {
  const { config } = await startTab()
  storeConsent(false)
  storage("other")
  expect(beacon.__cfBeacon).toBe(config)
  storeConsent(true)
  storage()
  expect(beacon.__cfBeacon).toBe(config)
})

it("restores the same beacon only on local opt-in after repeated withdrawals", async () => {
  const tab = await startTab()
  storeConsent(false)
  storage()
  storage()
  storeConsent(true)
  storage()
  expect(beacon.__cfBeacon).toBeUndefined()
  tab.loadAnalytics()
  expect(beacon.__cfBeacon).toBe(tab.config)
  expect(scripts()).toHaveLength(1)
  expect(scripts()[0]).toBe(tab.script)
})

it("blocks a pending beacon and starts a fresh script on local opt-in", async () => {
  const tab = await startTab(false)
  storeConsent(false)
  storage()
  expect(beacon.__cfBeacon).toEqual({ load: "single" })
  expect(tab.script.isConnected).toBe(false)
  storeConsent(true)
  tab.loadAnalytics()
  expect(beacon.__cfBeacon).toBeUndefined()
  expect(scripts()).toHaveLength(1)
  expect(scripts()[0]).not.toBe(tab.script)
})

it.each(["visibilitychange", "pageshow"])("checks for missed withdrawals on %s", async (event) => {
  const { config } = await startTab()
  storeConsent(false)
  if (event === "visibilitychange") {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    document.dispatchEvent(new Event(event))
    expect(beacon.__cfBeacon).toBe(config)
    visibility.mockReturnValue("visible")
    document.dispatchEvent(new Event(event))
  } else {
    window.dispatchEvent(new Event(event))
  }
  expect(beacon.__cfBeacon).toBeUndefined()
})
