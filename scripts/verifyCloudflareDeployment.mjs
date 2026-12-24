import { readFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"
import { JSDOM } from "jsdom"

const defaultUrl = "https://onsoonlabs.com/nabimd/"

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

// Vite emits the app entry as assets/index-<hash>.js. Ignore helpers
// injected into the page, including other module scripts.
function appEntry(html, url) {
  const modules = JSDOM.fragment(html).querySelectorAll('script[type="module"][src]')
  const entries = Array.from(modules, (script) => new URL(script.getAttribute("src"), url))
    .filter((entry) => /\/assets\/index-[^/]+\.js$/.test(entry.pathname))
  if (entries.length !== 1) {
    throw new Error("expected exactly one app entry module")
  }
  return entries[0]
}

async function verifyPageScript({
  page, url, expectedScript, expectedSha, fetchImpl, signal,
}) {
  const scriptUrl = appEntry(await page.text(), page.url || url)
  if (expectedScript && scriptUrl.href !== new URL(expectedScript, url).href) {
    throw new Error(
      `production names ${scriptUrl.href}, expected ${expectedScript}`,
    )
  }

  const script = await fetchImpl(scriptUrl, { cache: "no-store", signal })
  const contentType = script.headers.get("Content-Type") ?? ""
  if (!script.ok || !contentType.includes("javascript")) {
    await script.body?.cancel()
    throw new Error(
      `production script ${scriptUrl.pathname} returned HTTP ${script.status} (${contentType || "no content type"})`,
    )
  }

  const body = await script.text()
  if (!body.trim()) {
    throw new Error(`production script ${scriptUrl.pathname} is empty`)
  }

  // Match the assignment in src/main.tsx, including Vite's backtick literals.
  const buildSha = /document\.documentElement\.dataset\.buildSha\s*=\s*(["'`])([0-9a-f]{40})\1/.exec(body)?.[2]
  if (buildSha !== expectedSha) {
    throw new Error(
      `production script ${scriptUrl.pathname} has build SHA ${buildSha ?? "missing"}, expected ${expectedSha}`,
    )
  }
}

export async function verifyCloudflareDeployment({
  expectedSha,
  expectedScript,
  url = defaultUrl,
  attempts = 6,
  retryDelayMs = 10_000,
  requestTimeoutMs = 10_000,
  fetchImpl = fetch,
}) {
  if (!/^[0-9a-f]{40}$/.test(expectedSha)) {
    throw new Error("EXPECTED_SHA must be a 40-character lowercase commit SHA")
  }

  let lastError

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs)

    try {
      const requestUrl = new URL(url)
      requestUrl.searchParams.set("deployment-sha", expectedSha)
      const response = await fetchImpl(requestUrl, {
        redirect: "follow",
        cache: "no-store",
        signal: controller.signal,
      })
      if (!response.ok) {
        throw new Error(`production returned HTTP ${response.status}`)
      }

      const deployedSha = response.headers.get("X-Nabi-Build-Sha")
      if (!deployedSha) {
        throw new Error(
          "production did not publish X-Nabi-Build-Sha; the route may bypass the Worker",
        )
      }
      if (deployedSha !== expectedSha) {
        throw new Error(
          `production serves ${deployedSha}, but ${expectedSha} was deployed`,
        )
      }

      // The script is read from this same response, so the page that passed
      // the revision check is the page whose script gets fetched.
      await verifyPageScript({
        page: response,
        expectedSha,
        expectedScript,
        url,
        fetchImpl,
        signal: controller.signal,
      })

      return deployedSha
    } catch (error) {
      lastError = controller.signal.aborted
        ? new Error(`deployment probe timed out after ${requestTimeoutMs}ms`, {
            cause: error,
          })
        : error
    } finally {
      clearTimeout(timeout)
    }

    if (attempt < attempts) await sleep(retryDelayMs)
  }

  throw lastError
}

async function main() {
  const expectedSha = process.env.EXPECTED_SHA?.trim() ?? ""
  const url = process.env.E2E_BASE_URL?.trim() || defaultUrl
  const indexPath = process.argv[2]
  const expectedScript = indexPath
    ? appEntry(await readFile(indexPath, "utf8"), url).href
    : undefined
  const deployedSha = await verifyCloudflareDeployment({
    expectedSha,
    expectedScript,
    url,
  })
  console.log(`Verified Cloudflare production revision ${deployedSha}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
