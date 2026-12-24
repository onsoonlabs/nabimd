import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { stubWorker } from "../test/workerEnv"
import { sendCarving, useCarvedLines } from "./carvedLines"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const path = "/nabimd/api/signatures"
const line = { id: "3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b", initials: "JW", message: "hello" }

it("loads approved lines into the board", async () => {
  const row = { ...line, createdAt: 42 }
  const { fetch } = stubWorker({ rows: [row] })
  const { result } = renderHook(useCarvedLines)
  await waitFor(() => expect(result.current.lines).toEqual([{ ...row, mine: false }]))
  expect(fetch).toHaveBeenCalledExactlyOnceWith(path, { credentials: "same-origin" })
})

it("keeps the id on retry and shows the line only after a 201", async () => {
  const { fetch, bind } = stubWorker({ changes: 1 })
  const { result } = renderHook(useCarvedLines)
  fetch.mockRejectedValueOnce(new Error("offline"))
  await act(async () => {
    expect(await result.current.carve("jw", " hello ", "")).toBe("error")
  })
  expect(result.current.lines).toEqual([])
  await act(async () => {
    expect(await result.current.carve("JW", "hello", "")).toBe("carved")
  })
  expect(fetch).toHaveBeenCalledTimes(3)
  const id = JSON.parse(fetch.mock.calls[1]![1].body as string).id
  for (const [url, init] of fetch.mock.calls.slice(1)) {
    expect(url).toBe(path)
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" })
    expect(JSON.parse(init.body as string)).toEqual({ ...line, id, website: "" })
  }
  await expect(fetch.mock.results[2]!.value).resolves.toMatchObject({ status: 201 })
  expect(bind).toHaveBeenCalledWith(id, "JW", "hello", expect.any(Number))
  expect(result.current.lines).toEqual([{ ...line, id, createdAt: expect.any(Number), mine: true }])
})

it("keeps the last sent id through local rejection but changes it for a new line", async () => {
  const { fetch } = stubWorker()
  const { result } = renderHook(useCarvedLines)
  const send = fetch.getMockImplementation()!
  fetch.mockImplementationOnce(async (url, init) => {
    await send(url, init)
    throw new Error("response lost")
  })
  await act(async () => {
    expect(await result.current.carve("jw", " hello ", "")).toBe("error")
    expect(await result.current.carve("JW", "visit nabi.com", "")).toBe("contact")
    expect(await result.current.carve("JW", "hello", "")).toBe("carved")
    expect(await result.current.carve("JW", "another", "")).toBe("carved")
  })
  const ids = fetch.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body as string).id)
  expect(ids).toHaveLength(3)
  expect(ids[1]).toBe(ids[0])
  expect(ids[2]).not.toBe(ids[0])
})

it.each([
  ["initials", { initials: "ABCD" }],
  ["message", { message: "" }],
  ["contact", { message: "visit nabi.com" }],
] as const)("returns the worker's 400 reason %s", async (reason, invalid) => {
  const { fetch } = stubWorker()
  expect(await sendCarving({ ...line, ...invalid }, "")).toBe(reason)
  await expect(fetch.mock.results[0]!.value).resolves.toMatchObject({ status: 400 })
})

it.each([
  [429, "limited"],
  [500, "error"],
  [503, "error"],
] as const)("maps HTTP %i to %s", async (status, outcome) => {
  const { fetch } = stubWorker({
    limited: status === 429,
    databaseError: status === 503 ? new Error("database unavailable") : undefined,
  })
  if (status === 503) vi.spyOn(console, "error").mockImplementation(() => {})
  if (status === 500) fetch.mockResolvedValueOnce(new Response(null, { status }))
  expect(await sendCarving(line, "")).toBe(outcome)
  await expect(fetch.mock.results[0]!.value).resolves.toMatchObject({ status })
})
