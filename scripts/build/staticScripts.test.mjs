import { expect, it } from "vitest"
import { verifyScreen } from "./staticScripts.mjs"

function fixture() {
  const scripts = new Map([
    ["entry.js", 'import "./shared.js"; import("./optional.js")'],
    ["shared.js", "export const value = 1"],
    ["PracticeScreen-example.js", 'import "./shared.js"; import "./tools.js"'],
    ["TestScreen-example.js", 'import "./tools.js"'],
    ["tools.js", 'export * from "./editor.js"'],
    ["editor.js", 'export const name = "cm-editor"'],
  ])
  const html = (screen) => `
    <script type="module" src="/assets/entry.js"></script>
    <link rel="modulepreload" href="/assets/${screen}-example.js">
    <link rel="modulepreload" href="/assets/tools.js">
    <link rel="modulepreload" href="/assets/editor.js">`
  return { scripts, html }
}

it("accepts the static graph without preloading entry dependencies or dynamic imports", () => {
  const { scripts, html } = fixture()
  expect(() => verifyScreen(scripts, html("PracticeScreen"), "PracticeScreen", "practice.html")).not.toThrow()
})

it("rejects a missing editor even when its preload is also gone", () => {
  const { scripts, html } = fixture()
  scripts.delete("editor.js")
  const page = html("PracticeScreen").replace(/<link .*editor\.js">/, "")
  expect(() => verifyScreen(scripts, page, "PracticeScreen", "practice.html")).toThrow(/editor\.js/)
})

it("rejects a screen preload pointing at a nonexistent file", () => {
  const { scripts, html } = fixture()
  const page = html("TestScreen").replace("example.js", "wrong.js")
  expect(() => verifyScreen(scripts, page, "TestScreen", "test/index.html")).toThrow(/TestScreen-wrong\.js/)
})

it("requires a preload for the editor re-exported by a direct import", () => {
  const { scripts, html } = fixture()
  const page = html("TestScreen").replace(/<link .*editor\.js">/, "")
  expect(() => verifyScreen(scripts, page, "TestScreen", "test/index.html")).toThrow(/preload.*editor\.js/)
})
