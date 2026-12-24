import { useCallback, useEffect, useRef, useState } from "react"
import {
  signatureProblem,
  tidyInitials,
  tidySignatureText,
  type SignatureProblem,
} from "./signatureRules"

/**
 * The board of carved lines. Approved lines come from the worker; the lines
 * this browser carved come from localStorage, so the person who carved a
 * line sees it at once while everyone else waits for the model's check.
 */
export const CARVED_STORAGE_KEY = "nabimd.signatures.v1"
const keptOwnLines = 10
const boardSize = 12

export type CarvedLine = {
  id: string
  initials: string
  message: string
  /** Seconds since 1970, as the worker stores it. */
  createdAt: number
  mine?: boolean
}

function readOwnLines(): CarvedLine[] {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(CARVED_STORAGE_KEY) ?? "[]",
    )
    if (!Array.isArray(value)) return []
    return value.filter(
      (line): line is CarvedLine =>
        typeof line === "object" &&
        line !== null &&
        typeof line.id === "string" &&
        typeof line.initials === "string" &&
        typeof line.message === "string" &&
        typeof line.createdAt === "number",
    )
  } catch {
    return []
  }
}

function keepOwnLine(line: CarvedLine) {
  try {
    const lines = [line, ...readOwnLines().filter((own) => own.id !== line.id)]
    window.localStorage.setItem(
      CARVED_STORAGE_KEY,
      JSON.stringify(lines.slice(0, keptOwnLines)),
    )
  } catch {
    // Without storage the line still shows for this visit.
  }
}

export function mergeBoard(
  approved: readonly CarvedLine[],
  own: readonly CarvedLine[],
): CarvedLine[] {
  const ownIds = new Set(own.map((line) => line.id))
  const byId = new Map<string, CarvedLine>()
  for (const line of own) byId.set(line.id, { ...line, mine: true })
  for (const line of approved) {
    byId.set(line.id, { ...line, mine: ownIds.has(line.id) })
  }
  return [...byId.values()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, boardSize)
}

const endpoint = () => `${import.meta.env.BASE_URL}api/signatures`

async function fetchApproved(): Promise<CarvedLine[]> {
  // The Vite dev server (local work and the CI browser tests) has no worker.
  if (!import.meta.env.PROD) return []
  try {
    const response = await fetch(endpoint(), { credentials: "same-origin" })
    if (!response.ok) return []
    const body = (await response.json()) as { lines?: unknown }
    return Array.isArray(body.lines) ? (body.lines as CarvedLine[]) : []
  } catch {
    return []
  }
}

export type CarveOutcome = "carved" | SignatureProblem | "limited" | "error"

export async function sendCarving(
  line: Pick<CarvedLine, "id" | "initials" | "message">,
  website: string,
): Promise<CarveOutcome> {
  if (!import.meta.env.PROD) return "carved"
  try {
    const response = await fetch(endpoint(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ ...line, website }),
    })
    if (response.ok) return "carved"
    if (response.status === 429) return "limited"
    if (response.status === 400) {
      const body = (await response.json().catch(() => ({}))) as { reason?: unknown }
      if (body.reason === "contact" || body.reason === "initials" || body.reason === "message") {
        return body.reason
      }
    }
    return "error"
  } catch {
    return "error"
  }
}

/**
 * The id the worker de-duplicates on. A retry of the same initials and line
 * (say the answer was lost after the worker stored it) keeps the id, so it
 * cannot become a second public row; a changed line gets a new one.
 */
export function submissionId(
  previous: { content: string; id: string } | null,
  content: string,
  newId: () => string,
): { content: string; id: string } {
  return previous?.content === content ? previous : { content, id: newId() }
}

export function useCarvedLines() {
  const [approved, setApproved] = useState<CarvedLine[]>([])
  const [own, setOwn] = useState<CarvedLine[]>(() => readOwnLines())

  useEffect(() => {
    let live = true
    void fetchApproved().then((lines) => {
      if (live) setApproved(lines)
    })
    return () => {
      live = false
    }
  }, [])

  const lastSubmission = useRef<{ content: string; id: string } | null>(null)

  const carve = useCallback(
    async (initials: string, message: string, website: string): Promise<CarveOutcome> => {
      const tidy = { initials: tidyInitials(initials), message: tidySignatureText(message) }
      const problem = signatureProblem(tidy.initials, tidy.message)
      if (problem) return problem
      lastSubmission.current = submissionId(
        lastSubmission.current,
        JSON.stringify(tidy),
        () => crypto.randomUUID(),
      )
      const line = { id: lastSubmission.current.id, ...tidy }
      const outcome = await sendCarving(line, website)
      if (outcome === "carved") {
        const kept = { ...line, createdAt: Math.floor(Date.now() / 1_000) }
        keepOwnLine(kept)
        setOwn((lines) => [kept, ...lines.filter((own) => own.id !== kept.id)])
      }
      return outcome
    },
    [],
  )

  return { lines: mergeBoard(approved, own), carve }
}
