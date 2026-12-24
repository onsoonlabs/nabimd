/**
 * Daily totals of how far people get, kept without consent because they
 * hold no visitor id, IP, cookie or text: one row per Korean calendar day and
 * event, with a count. Cloudflare Web Analytics requires consent.
 */
export const usageEvents = ["page_view", "run_start", "run_complete"] as const
export type UsageEvent = (typeof usageEvents)[number]

/** Events the page may report; page views are counted by the worker itself. */
const clientEvents: readonly UsageEvent[] = ["run_start", "run_complete"]

const koreaOffsetMs = 9 * 60 * 60 * 1_000

export function koreanDay(now: number): string {
  return new Date(now + koreaOffsetMs).toISOString().slice(0, 10)
}

/**
 * Appended to the user agent by the hourly production-health run
 * (`tests/e2e/production-health.spec.ts`). Playwright's "Desktop Chrome"
 * preset otherwise presents an ordinary Chrome, so the check names itself.
 */
export const HEALTH_CHECK_AGENT_MARK = "nabimd-production-health"

// Uptime monitors, crawlers, headless browsers and the production check are
// machines, and so is anything without a user agent.
const machineAgent = new RegExp(
  `bot|crawl|spider|slurp|headless|monitor|uptime|curl|wget|python|go-http|node-fetch|axios|lighthouse|preview|${HEALTH_CHECK_AGENT_MARK}`,
  "i",
)

export function looksHuman(request: Request): boolean {
  const agent = request.headers.get("User-Agent") ?? ""
  return agent.length > 0 && !machineAgent.test(agent)
}

/**
 * A person opening a page: a browser asks for a document, a monitor or
 * crawler does not send `Sec-Fetch-Dest` at all.
 */
export function isHumanPageView(request: Request, response: Response): boolean {
  return (
    request.method === "GET" &&
    request.headers.get("Sec-Fetch-Dest") === "document" &&
    response.status === 200 &&
    (response.headers.get("Content-Type")?.startsWith("text/html") ?? false) &&
    looksHuman(request)
  )
}

export async function countUsage(
  database: D1Database,
  event: UsageEvent,
  now = Date.now(),
): Promise<void> {
  try {
    await database
      .prepare(
        `INSERT INTO usage_daily (day, event, count) VALUES (?, ?, 1)
         ON CONFLICT(day, event) DO UPDATE SET count = count + 1`,
      )
      .bind(koreanDay(now), event)
      .run()
  } catch {
    // A lost count must never break the page it was counting.
    console.error(JSON.stringify({ event: "usage_count_failed", usage: event }))
  }
}

export function parseClientEvent(value: unknown): UsageEvent | null {
  if (typeof value !== "object" || value === null) return null
  const event = (value as { event?: unknown }).event
  return clientEvents.find((known) => known === event) ?? null
}
