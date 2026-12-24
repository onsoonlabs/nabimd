import { afterEach, describe, expect, it, vi } from "vitest"
import worker from "../worker/index"
import { HEALTH_CHECK_AGENT_MARK } from "../worker/usage"
import type { WorkerEnv } from "../worker/index"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function createEnv(
  options: {
    limited?: boolean
    databaseError?: Error
    changes?: number
    rows?: unknown[]
    modelAnswer?: string | Error
  } = {},
) {
  const run = options.databaseError
    ? vi.fn().mockRejectedValue(options.databaseError)
    : vi.fn().mockResolvedValue({ success: true })
  const bind = vi.fn()
  const statement = new TestD1PreparedStatement(bind, run, options.changes ?? 0, options.rows ?? [])
  const modelAnswer = options.modelAnswer ?? "ALLOW"
  const aiRun = vi.fn(async () => {
    if (modelAnswer instanceof Error) throw modelAnswer
    return { response: modelAnswer }
  })
  const database = new TestD1Database(statement)

  return {
    env: {
      ASSETS: {
        fetch: async () =>
          new Response("app", {
            headers: { "Content-Type": "text/html" },
          }),
        connect: () => {
          throw new Error("Not used in worker tests")
        },
      } satisfies Fetcher,
      NABI_BUILD_SHA: "a".repeat(40),
      NABIMD_ASSETS: {},
      NABIMD_DB: database,
      FEEDBACK_RATE_LIMITER: {
        limit: vi.fn().mockResolvedValue({ success: !options.limited }),
      } satisfies RateLimit,
      USAGE_RATE_LIMITER: {
        limit: vi.fn().mockResolvedValue({ success: !options.limited }),
      } satisfies RateLimit,
      AI: { run: aiRun as unknown as Ai["run"] },
    } satisfies WorkerEnv,
    aiRun,
    bind,
    prepare: database.prepareSpy,
    run,
  }
}

function d1Result<T>(changes = 0, rows: unknown[] = []): D1Result<T> {
  return {
    success: true,
    results: rows as T[],
    meta: {
      duration: 0,
      size_after: 0,
      rows_read: 0,
      rows_written: 0,
      last_row_id: 0,
      changed_db: false,
      changes,
    },
  }
}

class TestD1PreparedStatement implements D1PreparedStatement {
  constructor(
    private readonly bindSpy: (...values: unknown[]) => unknown,
    private readonly runSpy: () => Promise<unknown>,
    private readonly changes = 0,
    private readonly rows: unknown[] = [],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    this.bindSpy(...values)
    return this
  }

  async first<T = unknown>(_colName?: string): Promise<T | null> {
    return null
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    await this.runSpy()
    return d1Result<T>(this.changes)
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    await this.runSpy()
    return d1Result<T>(0, this.rows)
  }

  async raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>
  async raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>
  async raw<T = unknown[]>(
    _options?: { columnNames?: boolean },
  ): Promise<T[] | [string[], ...T[]]> {
    return []
  }
}

class TestD1Database implements D1Database {
  readonly prepareSpy = vi.fn<(query: string) => D1PreparedStatement>()

  constructor(private readonly statement: D1PreparedStatement) {
    this.prepareSpy.mockReturnValue(statement)
  }

  prepare(query: string): D1PreparedStatement {
    return this.prepareSpy(query)
  }

  async batch<T = unknown>(
    _statements: D1PreparedStatement[],
  ): Promise<D1Result<T>[]> {
    return []
  }

  async exec(_query: string): Promise<D1ExecResult> {
    return { count: 0, duration: 0 }
  }

  withSession(
    _constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint,
  ): D1DatabaseSession {
    throw new Error("Not used in worker tests")
  }

  async dump(): Promise<ArrayBuffer> {
    return new ArrayBuffer(0)
  }
}

function feedbackRequest(payload: Record<string, unknown>) {
  return new Request("https://onsoonlabs.com/nabimd/api/feedback", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Origin": "https://onsoonlabs.com",
      "CF-Connecting-IP": "203.0.113.1",
    },
    body: JSON.stringify(payload),
  })
}

function signatureRequest(payload: Record<string, unknown>) {
  return new Request("https://onsoonlabs.com/nabimd/api/signatures", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Origin": "https://onsoonlabs.com",
      "CF-Connecting-IP": "203.0.113.1",
    },
    body: JSON.stringify(payload),
  })
}

describe("Cloudflare worker", () => {
  it("publishes the deployed commit on application asset responses", async () => {
    const { env } = createEnv()
    const response = await worker.fetch(
      new Request("https://onsoonlabs.com/nabimd/"),
      env,
    )

    expect(response.status).toBe(200)
    expect(response.headers.get("X-Nabi-Build-Sha")).toBe(env.NABI_BUILD_SHA)
    await expect(response.text()).resolves.toBe("app")
  })

  it("answers 404 when the page stands in for a missing build file", async () => {
    const { env } = createEnv()
    const response = await worker.fetch(
      new Request("https://onsoonlabs.com/nabimd/assets/index-missing.js"),
      env,
    )

    expect(response.status).toBe(404)
    expect(response.headers.get("Cache-Control")).toBe("no-store")
    expect(response.headers.get("X-Nabi-Build-Sha")).toBe(env.NABI_BUILD_SHA)
  })

  it("expires feedback after 89 days so daily cleanup stays under 90 days", async () => {
    const { env, bind, prepare } = createEnv()
    const daySeconds = 24 * 60 * 60
    const createdAt = Date.UTC(2030, 0, 1, 3, 0, 1) / 1_000
    const expiresAt = createdAt + 89 * daySeconds
    const nextCleanupAt = Date.UTC(2030, 3, 1, 3, 0, 0) / 1_000
    vi.spyOn(Date, "now").mockReturnValue(createdAt * 1_000)
    vi.stubGlobal("crypto", { randomUUID: () => "feedback-id" })

    const response = await worker.fetch(
      feedbackRequest({
        message: "  The last card felt clear.  ",
        level: 3,
        score: 5,
        total: 6,
        appRevision: "b".repeat(40),
        website: "",
        answer: "private learner Markdown",
        account: "private-account",
      }),
      env,
    )

    expect(response.status).toBe(201)
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO learner_feedback"))
    expect(bind).toHaveBeenCalledWith(
      "feedback-id",
      "The last card felt clear.",
      3,
      5,
      6,
      "b".repeat(40),
      createdAt,
      expiresAt,
    )
    expect(expiresAt).toBeLessThan(nextCleanupAt)
    expect(nextCleanupAt - createdAt).toBeLessThan(90 * daySeconds)
  })

  it("returns 503 when the feedback table is unavailable", async () => {
    const { env } = createEnv({
      databaseError: new Error("no such table: learner_feedback"),
    })

    const response = await worker.fetch(
      feedbackRequest({
        message: "The last card felt clear.",
        level: 3,
        score: 5,
        total: 6,
        appRevision: "b".repeat(40),
        website: "",
      }),
      env,
    )

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: "feedback-unavailable",
    })
  })

  it("rejects cross-origin and rate-limited submissions before D1", async () => {
    const crossOrigin = createEnv()
    const request = feedbackRequest({ message: "Hello" })
    request.headers.set("Origin", "https://example.com")
    expect((await worker.fetch(request, crossOrigin.env)).status).toBe(403)
    expect(crossOrigin.prepare).not.toHaveBeenCalled()

    const limited = createEnv({ limited: true })
    expect(
      (
        await worker.fetch(
          feedbackRequest({
            message: "Hello",
            level: 1,
            score: 6,
            total: 6,
            appRevision: "dev",
            website: "",
          }),
          limited.env,
        )
      ).status,
    ).toBe(429)
    expect(limited.prepare).not.toHaveBeenCalled()
  })

  it("counts a person opening a page and skips monitors and the health check", async () => {
    const browser = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
    const pageRequest = (headers: Record<string, string>) =>
      new Request("https://onsoonlabs.com/nabimd/", { headers })
    // 2030-01-01 16:00 UTC is already 2030-01-02 in Korea.
    vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2030, 0, 1, 16, 0, 0))

    const person = createEnv()
    const waitUntil = vi.fn()
    await worker.fetch(
      pageRequest({ "Sec-Fetch-Dest": "document", "User-Agent": browser }),
      person.env,
      { waitUntil },
    )
    await waitUntil.mock.calls[0]?.[0]
    expect(person.prepare).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO usage_daily"))
    expect(person.bind).toHaveBeenCalledWith("2030-01-02", "page_view")

    const machines: Record<string, string>[] = [
      { "User-Agent": "Uptime-Kuma/1.23" },
      { "Sec-Fetch-Dest": "document", "User-Agent": browser.replace("Chrome", "HeadlessChrome") },
      { "Sec-Fetch-Dest": "script", "User-Agent": browser },
      { "Sec-Fetch-Dest": "document", "User-Agent": `${browser} ${HEALTH_CHECK_AGENT_MARK}` },
    ]
    for (const headers of machines) {
      const machine = createEnv()
      await worker.fetch(pageRequest(headers), machine.env)
      expect(machine.prepare).not.toHaveBeenCalled()
    }
  })

  it("counts started and finished runs reported by the page, and nothing else", async () => {
    const eventRequest = (body: unknown, origin = "https://onsoonlabs.com") =>
      new Request("https://onsoonlabs.com/nabimd/api/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Origin": origin,
          "User-Agent": "Mozilla/5.0 Chrome/131.0",
          "CF-Connecting-IP": "203.0.113.1",
        },
        body: JSON.stringify(body),
      })

    const finished = createEnv()
    const response = await worker.fetch(eventRequest({ event: "run_complete" }), finished.env)
    expect(response.status).toBe(204)
    expect(finished.bind).toHaveBeenCalledWith(expect.any(String), "run_complete")
    expect(finished.env.USAGE_RATE_LIMITER.limit).toHaveBeenCalledWith({
      key: "usage-event:203.0.113.1",
    })
    expect(finished.env.FEEDBACK_RATE_LIMITER.limit).not.toHaveBeenCalled()

    const unknown = createEnv()
    expect((await worker.fetch(eventRequest({ event: "page_view" }), unknown.env)).status).toBe(400)
    const crossOrigin = createEnv()
    expect(
      (await worker.fetch(eventRequest({ event: "run_start" }, "https://example.com"), crossOrigin.env)).status,
    ).toBe(403)
    const limited = createEnv({ limited: true })
    expect((await worker.fetch(eventRequest({ event: "run_start" }), limited.env)).status).toBe(204)
    for (const env of [unknown, crossOrigin, limited]) {
      expect(env.prepare).not.toHaveBeenCalled()
    }
  })

  it("keeps serving the page when the usage table is unavailable", async () => {
    const { env } = createEnv({ databaseError: new Error("no such table: usage_daily") })
    vi.spyOn(console, "error").mockImplementation(() => {})
    const response = await worker.fetch(
      new Request("https://onsoonlabs.com/nabimd/", {
        headers: { "Sec-Fetch-Dest": "document", "User-Agent": "Mozilla/5.0 Chrome/131.0" },
      }),
      env,
    )
    expect(response.status).toBe(200)
  })

  it("stores a carved line as pending and lets the model approve it", async () => {
    const { env, bind, prepare, aiRun } = createEnv({ changes: 1, modelAnswer: "**Allow.**" })
    const id = "3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b"
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000)

    const response = await worker.fetch(
      signatureRequest({ id, initials: "jw", message: "  nailed   it! ", website: "" }),
      env,
    )

    expect(response.status).toBe(201)
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO signatures"))
    expect(bind).toHaveBeenCalledWith(id, "JW", "nailed it!", 1_800_000_000)
    expect(aiRun).toHaveBeenCalledTimes(1)
    expect(bind).toHaveBeenCalledWith("approved", 1_800_000_000, id)
  })

  it.each([
    ["  aLLoW\n", "approved"],
    ["**ALLOW**", "approved"],
    ["**ALLOW.**", "approved"],
    ['"ALLOW"', "approved"],
    ["`ALLOW`", "approved"],
    ["ALLOW.", "approved"],
    ["ALLOW!", "approved"],
    ["*block*!", "rejected"],
    ["'BLOCK'", "rejected"],
    ["`BLOCK`", "rejected"],
  ])("accepts a decorated verdict %s", async (modelAnswer, status) => {
    const id = "3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b"
    const { env, bind } = createEnv({ changes: 1, modelAnswer })
    await worker.fetch(signatureRequest({ id, initials: "", message: "hello", website: "" }), env)
    expect(bind).toHaveBeenCalledWith(status, expect.any(Number), id)
  })

  it("keeps a line hidden when the model refuses or gives no clear answer", async () => {
    const id = "3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b"
    const refused = createEnv({ changes: 1, modelAnswer: "BLOCK" })
    await worker.fetch(signatureRequest({ id, initials: "", message: "어쩌고", website: "" }), refused.env)
    expect(refused.bind).toHaveBeenCalledWith("rejected", expect.any(Number), id)

    for (const modelAnswer of [
      "Sure! Here is", "ALLOW or BLOCK", "ALLOW? No, BLOCK.",
      "ALLOW 아님", "차단: ALLOW 금지", "ALLOW 0", "A L L O W", "ALLOW?",
      "ALLOW🙂", "**ALLOW*", "BLOCK?", "BLOCK 아님", "BLOCK 0", "B L O C K",
      new Error("model down"),
    ]) {
      const unclear = createEnv({ changes: 1, modelAnswer })
      vi.spyOn(console, "error").mockImplementation(() => {})
      const response = await worker.fetch(
        signatureRequest({ id, initials: "", message: "hello", website: "" }),
        unclear.env,
      )
      expect(response.status).toBe(201)
      // COALESCE(null, status) leaves it pending for the daily retry.
      expect(unclear.bind).toHaveBeenCalledWith(null, expect.any(Number), id)
    }
  })

  it("refuses links, contact details and over-long lines before storing or asking the model", async () => {
    const id = "3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b"
    for (const [body, reason] of [
      [{ id, initials: "", message: "visit nabi.com", website: "" }, "contact"],
      [{ id, initials: "", message: "010 1234 5678", website: "" }, "contact"],
      [{ id, initials: "ABCD", message: "hi", website: "" }, "initials"],
      [{ id, initials: "", message: "가".repeat(21), website: "" }, "message"],
    ] as const) {
      const { env, prepare, aiRun } = createEnv({ changes: 1 })
      const response = await worker.fetch(signatureRequest(body), env)
      expect(response.status).toBe(400)
      await expect(response.json()).resolves.toEqual({ error: "invalid-signature", reason })
      expect(prepare).not.toHaveBeenCalled()
      expect(aiRun).not.toHaveBeenCalled()
    }

    const bot = createEnv({ changes: 1 })
    const trap = await worker.fetch(
      signatureRequest({ id, initials: "", message: "hi", website: "spam" }),
      bot.env,
    )
    expect(trap.status).toBe(201)
    expect(bot.prepare).not.toHaveBeenCalled()
  })

  it("lists only approved lines, newest first", async () => {
    const lines = [{ id: "a", initials: "JW", message: "nailed it!", createdAt: 2 }]
    const { env, prepare } = createEnv({ rows: lines })
    const response = await worker.fetch(
      new Request("https://onsoonlabs.com/nabimd/api/signatures"),
      env,
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ lines })
    expect(prepare).toHaveBeenCalledWith(
      expect.stringMatching(/status = 'approved' ORDER BY created_at DESC/),
    )
  })

  it("asks the model again about unsettled lines and forgets refused ones in the daily run", async () => {
    const pending = [{ id: "3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b", initials: "", message: "hi" }]
    const { env, bind, aiRun } = createEnv({ rows: pending, modelAnswer: "ALLOW" })
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000)

    await worker.scheduled({} as ScheduledController, env)

    expect(aiRun).toHaveBeenCalledTimes(1)
    expect(bind).toHaveBeenCalledWith("approved", 1_800_000_000, pending[0]?.id)
    expect(bind).toHaveBeenCalledWith(1_800_000_000 - 30 * 24 * 60 * 60)
  })

  it("deletes feedback whose 90-day retention window ended", async () => {
    const { env, bind, prepare } = createEnv()
    vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000)

    await worker.scheduled({} as ScheduledController, env)

    expect(prepare).toHaveBeenCalledWith(
      "DELETE FROM learner_feedback WHERE expires_at <= ?",
    )
    expect(bind).toHaveBeenCalledWith(1_800_000_000)
  })

  it.each([
    ["feedback deletion", 0, "feedback_cleanup_failed", 2],
    ["pending list", 1, "signature_retry_list_failed", 0],
    ["first update", 2, "signature_retry_update_failed", 2],
    ["rejected deletion", 4, "signature_cleanup_failed", 2],
  ] as const)("continues daily work after a failed %s", async (_, before, event, checks) => {
    const rows = [
      { id: "first-id", initials: "XYZ", message: "private line" },
      { id: "second-id", initials: "ABC", message: "another line" },
    ]
    const { env, run, prepare, bind, aiRun } = createEnv({ rows })
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    for (let i = 0; i < before; i++) run.mockResolvedValueOnce({})
    run.mockRejectedValueOnce(new Error("database unavailable"))

    await expect(worker.scheduled({} as ScheduledController, env)).rejects.toThrow("database unavailable")

    expect(aiRun).toHaveBeenCalledTimes(checks)
    if (checks) expect(bind).toHaveBeenCalledWith("approved", expect.any(Number), "second-id")
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining("DELETE FROM signatures"))
    expect(run).toHaveBeenCalledTimes(3 + checks)
    expect(log.mock.calls).toEqual([[JSON.stringify({ event, error: "database unavailable" })]])
  })

  it("reports daily model failures without logging the line and still counts the attempt", async () => {
    const { env, bind } = createEnv({
      rows: [{ id: "first-id", initials: "XYZ", message: "private line" }],
      modelAnswer: new Error("AI unavailable: XYZ private line first-id"),
    })
    const log = vi.spyOn(console, "error").mockImplementation(() => {})

    await expect(worker.scheduled({} as ScheduledController, env)).rejects.toThrow("AI unavailable")

    expect(bind).toHaveBeenCalledWith(null, expect.any(Number), "first-id")
    expect(log.mock.calls).toEqual([[JSON.stringify({
      event: "signature_moderation_failed",
      error: "AI unavailable: [redacted] [redacted] [redacted]",
    })]])
  })

  it("fails scheduled retention when the feedback table is unavailable", async () => {
    const { env } = createEnv({
      databaseError: new Error("no such table: learner_feedback"),
    })

    await expect(
      worker.scheduled({} as ScheduledController, env),
    ).rejects.toThrow("no such table: learner_feedback")
  })
})
