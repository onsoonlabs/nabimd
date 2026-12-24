import {
  listApproved,
  logFailure,
  moderate,
  parseSignaturePayload,
  storeSignature,
  tidyBoard,
} from "./signatures"
import { countUsage, isHumanPageView, looksHuman, parseClientEvent } from "./usage"

const basePath = "/nabimd"

export type WorkerEnv = Pick<
  Env,
  "ASSETS" | "NABIMD_DB" | "FEEDBACK_RATE_LIMITER" | "USAGE_RATE_LIMITER"
> & {
  AI: Pick<Ai, "run">
  NABI_BUILD_SHA: string
  NABIMD_ASSETS: unknown
}

const feedbackPath = `${basePath}/api/feedback`
const eventPath = `${basePath}/api/event`
const signaturesPath = `${basePath}/api/signatures`
const maxFeedbackBytes = 4_096
const maxFeedbackLength = 500
const feedbackExpirySeconds = 89 * 24 * 60 * 60

type FeedbackPayload = {
  submissionId?: string
  message: string
  level: number
  score: number
  total: number
  appRevision: string
  website: string
}

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseFeedbackPayload(value: unknown): FeedbackPayload | null {
  if (!isRecord(value)) return null
  const { submissionId, message, level, score, total, appRevision, website } = value
  if (
    (submissionId !== undefined &&
      (typeof submissionId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId))) ||
    typeof message !== "string" ||
    message.trim().length === 0 ||
    message.trim().length > maxFeedbackLength ||
    !Number.isInteger(level) ||
    Number(level) < 1 ||
    Number(level) > 5 ||
    !Number.isInteger(score) ||
    Number(score) < 0 ||
    !Number.isInteger(total) ||
    Number(total) < 1 ||
    Number(total) > 100 ||
    Number(score) > Number(total) ||
    typeof appRevision !== "string" ||
    !/^[\w.-]{1,64}$/.test(appRevision) ||
    website !== ""
  ) {
    return null
  }

  return {
    submissionId: typeof submissionId === "string" ? submissionId.toLowerCase() : undefined,
    message: message.trim(),
    level: Number(level),
    score: Number(score),
    total: Number(total),
    appRevision,
    website,
  }
}

async function readJsonWithinLimit(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get("Content-Length"))
  if (Number.isFinite(declaredLength) && declaredLength > maxFeedbackBytes) {
    throw new Error("payload-too-large")
  }
  if (!request.body) return null

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    if (received > maxFeedbackBytes) {
      await reader.cancel()
      throw new Error("payload-too-large")
    }
    chunks.push(value)
  }

  const bytes = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown
}

async function handleFeedback(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "POST", "Cache-Control": "no-store" },
    })
  }
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) {
    return jsonResponse({ error: "invalid-content-type" }, 415)
  }

  const url = new URL(request.url)
  if (request.headers.get("Origin") !== url.origin) {
    return jsonResponse({ error: "invalid-origin" }, 403)
  }

  const clientAddress = request.headers.get("CF-Connecting-IP") ?? "unknown"
  let rateLimit: RateLimitOutcome
  try {
    rateLimit = await env.FEEDBACK_RATE_LIMITER.limit({
      key: `summary-feedback:${clientAddress}`,
    })
  } catch {
    console.error(JSON.stringify({ event: "feedback_rate_limit_failed" }))
    return jsonResponse({ error: "feedback-unavailable" }, 503)
  }
  if (!rateLimit.success) {
    return jsonResponse({ error: "rate-limited" }, 429)
  }

  let rawPayload: unknown
  try {
    rawPayload = await readJsonWithinLimit(request)
  } catch (error) {
    return jsonResponse(
      {
        error:
          error instanceof Error && error.message === "payload-too-large"
            ? "payload-too-large"
            : "invalid-json",
      },
      error instanceof Error && error.message === "payload-too-large"
        ? 413
        : 400,
    )
  }

  const payload = parseFeedbackPayload(rawPayload)
  if (!payload) return jsonResponse({ error: "invalid-feedback" }, 400)

  const createdAt = Math.floor(Date.now() / 1_000)
  try {
    const result = await env.NABIMD_DB.prepare(
      `INSERT INTO learner_feedback
        (id, message, level, score, total, app_revision, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET id = excluded.id
       WHERE learner_feedback.message = excluded.message
         AND learner_feedback.level = excluded.level
         AND learner_feedback.score = excluded.score
         AND learner_feedback.total = excluded.total
         AND learner_feedback.app_revision = excluded.app_revision`,
    )
      .bind(
        payload.submissionId ?? crypto.randomUUID(),
        payload.message,
        payload.level,
        payload.score,
        payload.total,
        payload.appRevision,
        createdAt,
        createdAt + feedbackExpirySeconds,
      )
      .run()
    // A matching replay only touches the ID, preserving the original expiry.
    // A conflicting payload cannot overwrite an existing note or claim success.
    if (payload.submissionId && result.meta.changes === 0) {
      return jsonResponse({ error: "feedback-id-conflict" }, 409)
    }
  } catch {
    console.error(
      JSON.stringify({ event: "feedback_insert_failed", createdAt }),
    )
    return jsonResponse({ error: "feedback-unavailable" }, 503)
  }

  return jsonResponse({ accepted: true }, 201)
}

/**
 * The page reports a started or finished run of five. Same-origin only and
 * rate limited per address with its own allowance (30 a minute, so learners
 * behind one shared address are not cut off the way the 3-a-minute note
 * limit would); the address is the limiter's key and is not stored. Machines
 * get the same 204 so the answer reveals nothing.
 */
async function handleEvent(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "POST", "Cache-Control": "no-store" },
    })
  }
  if (request.headers.get("Origin") !== new URL(request.url).origin) {
    return jsonResponse({ error: "invalid-origin" }, 403)
  }

  let event: ReturnType<typeof parseClientEvent>
  try {
    event = parseClientEvent(await readJsonWithinLimit(request))
  } catch {
    return jsonResponse({ error: "invalid-event" }, 400)
  }
  if (!event) return jsonResponse({ error: "invalid-event" }, 400)

  const noContent = new Response(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  })
  if (!looksHuman(request)) return noContent

  const clientAddress = request.headers.get("CF-Connecting-IP") ?? "unknown"
  try {
    const { success } = await env.USAGE_RATE_LIMITER.limit({
      key: `usage-event:${clientAddress}`,
    })
    if (!success) return noContent
  } catch {
    console.error(JSON.stringify({ event: "usage_rate_limit_failed", usage: event }))
    return noContent
  }

  await countUsage(env.NABIMD_DB, event)
  return noContent
}

type WaitUntil = Pick<ExecutionContext, "waitUntil">

/**
 * GET lists the approved board; POST carves a line. The line is stored as
 * pending and checked by the model after the answer is sent, so carving
 * never waits on the model (plan: worker/signatures.ts).
 */
async function handleSignatures(
  request: Request,
  env: WorkerEnv,
  ctx: WaitUntil | undefined,
): Promise<Response> {
  if (request.method === "GET") {
    try {
      const lines = await listApproved(env.NABIMD_DB)
      return Response.json(
        { lines },
        { headers: { "Cache-Control": "public, max-age=60" } },
      )
    } catch {
      console.error(JSON.stringify({ event: "signature_list_failed" }))
      return jsonResponse({ error: "board-unavailable" }, 503)
    }
  }
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, POST", "Cache-Control": "no-store" },
    })
  }
  if (!request.headers.get("Content-Type")?.startsWith("application/json")) {
    return jsonResponse({ error: "invalid-content-type" }, 415)
  }
  if (request.headers.get("Origin") !== new URL(request.url).origin) {
    return jsonResponse({ error: "invalid-origin" }, 403)
  }

  const clientAddress = request.headers.get("CF-Connecting-IP") ?? "unknown"
  try {
    const { success } = await env.FEEDBACK_RATE_LIMITER.limit({
      key: `signature:${clientAddress}`,
    })
    if (!success) return jsonResponse({ error: "rate-limited" }, 429)
  } catch {
    return jsonResponse({ error: "board-unavailable" }, 503)
  }

  let parsed: ReturnType<typeof parseSignaturePayload>
  try {
    parsed = parseSignaturePayload(await readJsonWithinLimit(request))
  } catch {
    return jsonResponse({ error: "invalid-signature", reason: "shape" }, 400)
  }
  if (parsed.kind === "bot") return jsonResponse({ accepted: true }, 201)
  if (parsed.kind === "invalid") {
    return jsonResponse({ error: "invalid-signature", reason: parsed.reason }, 400)
  }

  const now = Math.floor(Date.now() / 1_000)
  try {
    const stored = await storeSignature(env.NABIMD_DB, parsed.payload, now)
    if (stored) {
      const checking = moderate(env, parsed.payload, now).catch(() => {
        logFailure("signature_update_failed", "signature_write_failed")
      })
      if (ctx) ctx.waitUntil(checking)
      else await checking
    }
  } catch {
    logFailure("signature_insert_failed", "signature_write_failed")
    return jsonResponse({ error: "board-unavailable" }, 503)
  }
  return jsonResponse({ accepted: true }, 201)
}

function applicationAssetRequest(request: Request): Request | Response {
  const url = new URL(request.url)

  if (url.pathname === basePath) {
    url.pathname = `${basePath}/`
    return Response.redirect(url.toString(), 308)
  }

  if (!url.pathname.startsWith(`${basePath}/`)) {
    return new Response("Not Found", { status: 404 })
  }

  // Static Assets are stored with paths rooted at /, while the public app is
  // mounted below /nabimd. Preserve the request method and headers, but ask
  // the asset service for the prefix-free asset path.
  url.pathname = url.pathname.slice(basePath.length) || "/"
  return new Request(url, request)
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: WaitUntil,
  ): Promise<Response> {
    const pathname = new URL(request.url).pathname
    if (pathname === feedbackPath) return handleFeedback(request, env)
    if (pathname === eventPath) return handleEvent(request, env)
    if (pathname === signaturesPath) return handleSignatures(request, env, ctx)

    const assetRequest = applicationAssetRequest(request)
    if (assetRequest instanceof Response) return assetRequest

    const response = await env.ASSETS.fetch(assetRequest)

    // The build puts only scripts, styles and fonts under /assets/. An HTML
    // answer there is the single-page fallback standing in for a file this
    // version does not have, which happens while a deployment is still
    // spreading: the page comes from the new version and its script request
    // lands on the old one. A browser cannot run that page as a script, so
    // say the file is missing instead of answering 200.
    if (
      new URL(request.url).pathname.startsWith(`${basePath}/assets/`) &&
      response.headers.get("Content-Type")?.startsWith("text/html")
    ) {
      return new Response("Not Found", {
        status: 404,
        headers: {
          "Cache-Control": "no-store",
          "X-Nabi-Build-Sha": env.NABI_BUILD_SHA,
        },
      })
    }

    const location = response.headers.get("Location")

    // Static Assets can canonicalize an .html request to its extensionless
    // form. Its Location is root-relative, so reapply our mount path before
    // the browser follows it.
    if (
      location?.startsWith("/") &&
      !location.startsWith(`${basePath}/`) &&
      response.status >= 300 &&
      response.status < 400
    ) {
      const headers = new Headers(response.headers)
      headers.set("Location", `${basePath}${location}`)
      return new Response(response.body, { headers, status: response.status })
    }

    if (isHumanPageView(request, response)) {
      const counting = countUsage(env.NABIMD_DB, "page_view")
      if (ctx) ctx.waitUntil(counting)
      else await counting
    }

    const headers = new Headers(response.headers)
    headers.set("X-Nabi-Build-Sha", env.NABI_BUILD_SHA)
    return new Response(response.body, {
      headers,
      status: response.status,
      statusText: response.statusText,
    })
  },

  async scheduled(
    _controller: ScheduledController,
    env: WorkerEnv,
  ): Promise<void> {
    const now = Math.floor(Date.now() / 1_000)
    let firstFailure: Error | undefined
    function report(event: string, error: unknown) {
      const message = logFailure(event, error)
      firstFailure ??= new Error(message)
    }

    try {
      await env.NABIMD_DB.prepare(
        "DELETE FROM learner_feedback WHERE expires_at <= ?",
      )
        .bind(now)
        .run()
    } catch (error) {
      report("feedback_cleanup_failed", error)
    }
    await tidyBoard(env, now, report)
    if (firstFailure) throw firstFailure
  },
} satisfies ExportedHandler<WorkerEnv>
