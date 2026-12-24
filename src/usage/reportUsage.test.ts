import { afterEach, expect, it, vi } from "vitest"
import { stubWorker } from "../test/workerEnv"
import { reportUsage } from "./reportUsage"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(["run_start", "run_complete"] as const)("counts %s through the worker", async (event) => {
  const { fetch, bind } = stubWorker()
  reportUsage(event)

  expect(fetch).toHaveBeenCalledExactlyOnceWith("/nabimd/api/event", expect.objectContaining({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    keepalive: true,
  }))
  expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toEqual({ event })
  await expect(fetch.mock.results[0]!.value).resolves.toMatchObject({ status: 204 })
  expect(bind).toHaveBeenCalledWith(expect.any(String), event)
})

it("absorbs both rejected requests and synchronous fetch failures", () => {
  const { fetch } = stubWorker()
  fetch.mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(() => {
    throw new Error("fetch unavailable")
  })
  expect(() => reportUsage("run_start")).not.toThrow()
  expect(() => reportUsage("run_complete")).not.toThrow()
  expect(fetch).toHaveBeenCalledTimes(2)
})
