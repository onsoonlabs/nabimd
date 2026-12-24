/**
 * Visitor statistics, only after consent (plan §4.6).
 *
 * The token is the hub's (onsoonlabs `site/consent.js`), so one Cloudflare
 * Web Analytics dashboard splits the site by path. The consent key is
 * nabimd's own: the hub's /privacy/ page declares nabimd out of its scope, so
 * sharing `onsoon-consent` would contradict that notice.
 */
export const CONSENT_STORAGE_KEY = "nabimd.consent.v1"
export const ANALYTICS_TOKEN = "3ad1db46caf044ec95b4bfc8814f0947"
export const BEACON_URL = "https://static.cloudflareinsights.com/beacon.min.js"

export type Consent = { v: 1; analytics: boolean }

export function readConsent(): Consent | null {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(CONSENT_STORAGE_KEY) ?? "null",
    )
    if (
      typeof value === "object" &&
      value !== null &&
      (value as Consent).v === 1 &&
      typeof (value as Consent).analytics === "boolean"
    ) {
      return value as Consent
    }
  } catch {
    // An unreadable choice is asked again.
  }
  return null
}

export function storeConsent(analytics: boolean): boolean {
  try {
    window.localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ v: 1, analytics } satisfies Consent),
    )
  } catch {
    // Check the effective choice even when storage rejects the write.
  }
  if (readConsent()?.analytics === analytics) return true
  if (analytics) return false

  // A missing choice keeps the beacon off and prompts again next visit.
  try {
    window.localStorage.removeItem(CONSENT_STORAGE_KEY)
  } catch {
    // Removal can be blocked even when there was no prior consent.
  }
  return readConsent()?.analytics !== true
}

type BeaconWindow = Window & { __cfBeacon?: unknown }

let loaded = false
let pendingScript: HTMLScriptElement | undefined
let pausedConfig: unknown

/** Whether analytics is enabled on this page, including while loading. */
export function analyticsLoaded(): boolean {
  return loaded
}

/**
 * Starts or resumes the beacon. `spa: true` lets it count each address the
 * router pushes (/, /practice, /done); the beacon wraps history.pushState
 * itself, so there is no manual pageview call.
 */
export function loadAnalytics() {
  if (loaded) return
  loaded = true
  const beacon = window as BeaconWindow
  if (pausedConfig !== undefined) {
    beacon.__cfBeacon = pausedConfig
    pausedConfig = undefined
    return
  }
  // index.html sets this marker before consent so an edge-injected beacon
  // stays silent; the real beacon must not see it.
  delete beacon.__cfBeacon
  const script = document.createElement("script")
  pendingScript = script
  script.addEventListener("load", () => {
    if (pendingScript === script) pendingScript = undefined
  }, { once: true })
  script.defer = true
  script.src = BEACON_URL
  script.dataset.cfBeacon = JSON.stringify({ token: ANALYTICS_TOKEN, spa: true })
  document.head.appendChild(script)
}

export function startAnalyticsIfConsented() {
  if (readConsent()?.analytics === true) loadAnalytics()
}

function checkWithdrawal() {
  if (!loaded || readConsent()?.analytics === true) return
  loaded = false
  const beacon = window as BeaconWindow
  if (pendingScript) {
    beacon.__cfBeacon = { load: "single" }
    pendingScript.remove()
    pendingScript = undefined
    return
  }

  // The beacon checks __cfBeacon before every send. Restoring the same
  // config later reuses its navigation listeners without reloading the page.
  pausedConfig = beacon.__cfBeacon
  delete beacon.__cfBeacon
}

export function watchConsentChanges() {
  const controller = new AbortController()
  const options = { signal: controller.signal }
  window.addEventListener("storage", (event) => {
    if (event.key === CONSENT_STORAGE_KEY || event.key === null) checkWithdrawal()
  }, options)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkWithdrawal()
  }, options)
  window.addEventListener("pageshow", checkWithdrawal, options)
  return () => controller.abort()
}
