import { vi } from "vitest"
import worker, { type WorkerEnv } from "../../worker/index"

export function createEnv(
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

export function stubWorker(options?: Parameters<typeof createEnv>[0]) {
  vi.stubEnv("PROD", true)
  vi.stubEnv("BASE_URL", "/nabimd/")
  const { env, bind } = createEnv(options)
  const origin = "https://onsoonlabs.com"
  const fetch = vi.fn(async (path: string, init: RequestInit) => {
    const request = new Request(new URL(path, origin), init)
    request.headers.set("Origin", origin)
    request.headers.set("User-Agent", "Mozilla/5.0 Chrome/131.0")
    return worker.fetch(request, env)
  })
  vi.stubGlobal("fetch", fetch)
  return { fetch, bind }
}
