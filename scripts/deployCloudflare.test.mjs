import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vitest"

const packageJson = JSON.parse(
  await readFile("package.json", "utf8"),
)
const wranglerConfig = JSON.parse(
  await readFile("wrangler.jsonc", "utf8"),
)

describe("Cloudflare deployment", () => {
  it("applies the feedback database migration before deploying its consumers", () => {
    const command = packageJson.scripts["deploy:cloudflare"]
    const migrate = command.indexOf(
      "wrangler d1 migrations apply NABIMD_DB --remote",
    )
    const build = command.indexOf("npm run build:cloudflare")
    const deploy = command.indexOf("wrangler deploy")
    const requireBuildSha = command.indexOf(
      "${NABI_BUILD_SHA:?Set NABI_BUILD_SHA}",
    )

    expect(requireBuildSha).toBeGreaterThanOrEqual(0)
    expect(build).toBeGreaterThanOrEqual(requireBuildSha)
    expect(migrate).toBeGreaterThanOrEqual(0)
    expect(migrate).toBeGreaterThan(build)
    expect(deploy).toBeGreaterThan(migrate)
  })

  it("verifies the freshly built entry after deploying", () => {
    const command = packageJson.scripts["deploy:cloudflare"]
    const verify = command.indexOf(
      "EXPECTED_SHA=${NABI_BUILD_SHA} npm run verify:production-deployment -- dist/index.html",
    )
    expect(verify).toBeGreaterThan(command.indexOf("wrangler deploy"))
  })

  it("keeps the daily feedback cleanup at 03:00 UTC", () => {
    expect(wranglerConfig.triggers.crons).toContain("0 3 * * *")
  })
})
