import { expect, test } from "vitest"
import { verifyCloudflareDeployment } from "./verifyCloudflareDeployment.mjs"

const expectedSha = "a".repeat(40)

const javascript = (body) =>
  new Response(body, { headers: { "Content-Type": "text/javascript" } })

const scriptOk = () =>
  javascript("document.documentElement.dataset.buildSha=`" + expectedSha + "`")

const currentScript = "/nabimd/assets/index-new.js"

// Production as the probe sees it: the page, carrying the revision header and
// naming its script, and whatever answers for a script path.
function production({
  revision = () => expectedSha,
  pageScript = () => currentScript,
  beforeModule = "",
  script = scriptOk,
} = {}) {
  return async (url) => {
    const { pathname } = new URL(url)
    if (pathname.includes("/assets/")) return script(pathname)
    const sha = revision()
    return new Response(
      `${beforeModule}<script type="module" src="${pageScript()}"></script>`,
      {
        headers: {
          "Content-Type": "text/html",
          ...(sha ? { "X-Nabi-Build-Sha": sha } : {}),
        },
      },
    )
  }
}

test("accepts the exact deployed Worker revision", async () => {
  const revision = await verifyCloudflareDeployment({
    expectedSha,
    attempts: 1,
    fetchImpl: production(),
  })

  expect(revision).toBe(expectedSha)
})

test("rejects a page whose script comes back as the page", async () => {
  await expect(
    verifyCloudflareDeployment({
      expectedSha,
      attempts: 1,
      fetchImpl: production({
        script: () =>
          new Response("<!doctype html>", {
            headers: { "Content-Type": "text/html" },
          }),
      }),
    }),
  ).rejects.toThrow(/script \/nabimd\/assets\/index-new\.js returned HTTP 200/)
})

test("fetches the script of the page that passed the revision check", async () => {
  const fetched = []
  let pages = 0
  const revision = await verifyCloudflareDeployment({
    expectedSha,
    attempts: 2,
    retryDelayMs: 0,
    fetchImpl: production({
      // The first page comes from the previous version: old revision, old
      // script. Its script must not be what the probe accepts.
      revision: () => ((pages += 1) === 1 ? "b".repeat(40) : expectedSha),
      pageScript: () =>
        pages === 1 ? "/nabimd/assets/index-old.js" : currentScript,
      script: (pathname) => {
        fetched.push(pathname)
        return scriptOk()
      },
    }),
  })

  expect(fetched).toEqual([currentScript])
  expect(revision).toBe(expectedSha)
})

test("waits for the script to reach the new version", async () => {
  let requests = 0
  const revision = await verifyCloudflareDeployment({
    expectedSha,
    attempts: 2,
    retryDelayMs: 0,
    fetchImpl: production({
      script: () => {
        requests += 1
        return requests === 1 ? new Response(null, { status: 404 }) : scriptOk()
      },
    }),
  })

  expect(requests).toBe(2)
  expect(revision).toBe(expectedSha)
})

test("rejects a route that bypasses the Worker header", async () => {
  await expect(
    verifyCloudflareDeployment({
      expectedSha,
      attempts: 1,
      fetchImpl: async () => new Response(null),
    }),
  ).rejects.toThrow(/did not publish X-Nabi-Build-Sha/)
})

test("rejects a stale Worker revision", async () => {
  await expect(
    verifyCloudflareDeployment({
      expectedSha,
      attempts: 1,
      fetchImpl: async () =>
        new Response(null, {
          headers: { "X-Nabi-Build-Sha": "b".repeat(40) },
        }),
    }),
  ).rejects.toThrow(/production serves b{40}/)
})

test("waits for route propagation", async () => {
  let requests = 0
  const revision = await verifyCloudflareDeployment({
    expectedSha,
    attempts: 2,
    retryDelayMs: 0,
    fetchImpl: production({
      revision: () => {
        requests += 1
        return requests === 1 ? null : expectedSha
      },
    }),
  })

  expect(requests).toBe(2)
  expect(revision).toBe(expectedSha)
})

test(
  "abandons a stalled deployment probe",
  async () => {
    await expect(
      verifyCloudflareDeployment({
        expectedSha,
        attempts: 1,
        requestTimeoutMs: 1,
        fetchImpl: async (_url, { signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener(
              "abort",
              () => reject(new Error("aborted")),
              { once: true },
            )
          }),
      }),
    ).rejects.toThrow(/timed out after 1ms/)
  },
  100,
)

test.each([
  ["empty", "", /empty/],
  ["stale", `document.documentElement.dataset.buildSha="${"b".repeat(40)}"`, /build SHA/],
  ["missing build marker", `console.log("${expectedSha}")`, /build SHA/],
])("rejects %s JavaScript without a local build", async (_, body, error) => {
  await expect(
    verifyCloudflareDeployment({
      expectedSha,
      attempts: 1,
      fetchImpl: production({ script: () => javascript(body) }),
    }),
  ).rejects.toThrow(error)
})

test("checks the app module even when a helper loads first", async () => {
  await expect(
    verifyCloudflareDeployment({
      expectedSha,
      attempts: 1,
      fetchImpl: production({
        beforeModule: '<script src="/nabimd/assets/helper.js"></script>',
        script: (path) =>
          path === currentScript ? new Response(null, { status: 404 }) : scriptOk(),
      }),
    }),
  ).rejects.toThrow(/index-new\.js returned HTTP 404/)
})

test("rejects a page naming a different entry from the local build", async () => {
  await expect(
    verifyCloudflareDeployment({
      expectedSha,
      expectedScript: currentScript,
      attempts: 1,
      fetchImpl: production({ pageScript: () => "/nabimd/assets/index-old.js" }),
    }),
  ).rejects.toThrow(/index-old\.js.*index-new\.js/)
})
