import { readFile, readdir } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { gzipSync } from "node:zlib"
import { parseSync } from "vite"

const assetsDir = resolve(process.cwd(), "dist/assets")
const javascriptFiles = (await readdir(assetsDir))
  .filter((file) => file.endsWith(".js"))
  .sort()

if (javascriptFiles.length === 0) {
  throw new Error("Production bundle verification found no JavaScript assets")
}

const scripts = new Map(await Promise.all(javascriptFiles.map(async (file) => {
  const path = resolve(assetsDir, file)
  return [path, await readFile(path, "utf8")]
})))
const bundle = [...scripts.values()].join("\n")

// Follow the entry and modulepreloads, including static re-exports. Dynamic
// import URLs also occur as strings in Vite's preload tables.
const home = await readFile("dist/index.html", "utf8")
const initial = new Set()
for (const [tag] of home.matchAll(/<(?:script|link)\b[^>]*>/g)) {
  if (tag.startsWith("<link") && !tag.includes('rel="modulepreload"')) continue
  const asset = tag.match(/(?:src|href)="[^"]*\/assets\/([^"]+\.js)"/)?.[1]
  if (asset) initial.add(resolve(assetsDir, asset))
}
if (!initial.size) throw new Error("Missing initial JavaScript")
function staticScripts(roots) {
  const files = new Set(roots)
  for (const path of files) {
    const code = scripts.get(path)
    if (!code) throw new Error(`Missing static dependency: ${path}`)
    if (code.includes("cm-editor") || code.includes("__nabimdReadDocumentForE2E")) {
      throw new Error(`Editor in home JavaScript: ${path}`)
    }
    const { staticImports, staticExports } = parseSync(path, code).module
    const exports = staticExports.flatMap((entry) => entry.entries)
    for (const { moduleRequest } of [...staticImports, ...exports]) {
      if (moduleRequest) files.add(resolve(dirname(path), moduleRequest.value))
    }
  }
  return files
}

// Home also requests the selected bank. Check both languages for editor
// imports, but only charge the entry's static graph to the initial budget.
const banks = javascriptFiles.filter((file) => /^bank(En|Ko)-/.test(file))
staticScripts(banks.map((file) => resolve(assetsDir, file)))
let gzipBytes = 0
for (const file of staticScripts(initial)) gzipBytes += gzipSync(scripts.get(file)).length
const limit = 160_000
if (gzipBytes >= limit) throw new Error(`Initial JS gzip ${gzipBytes} exceeds budget of ${limit}`)
for (const [page, screen] of [["practice.html", "PracticeScreen"], ["test/index.html", "TestScreen"]]) {
  const html = await readFile(`dist/${page}`, "utf8")
  if (!new RegExp(`rel="modulepreload"[^>]*/assets/${screen}-`).test(html)) {
    throw new Error(`${page} must preload ${screen}`)
  }
}
console.log(`Initial JS excludes the editor, gzip ${gzipBytes} bytes (limit ${limit}).`)

const testOnlySentinels = [
  "l1-heading-apple-different-prose",
  "Bicycle repair",
  "# Extra document title",
  "Skipped supporting detail",
  "data-e2e-document",
]

// The practice screen names its document through a data attribute, and the
// editor exposes a read-only, webdriver-only bridge to its text. Production
// E2E uses those public contracts instead of CodeMirror's private DOM.
const automationContractSentinels = [
  "data-problem-id",
  "__nabimdReadDocumentForE2E",
]

const leaked = testOnlySentinels.filter((sentinel) => bundle.includes(sentinel))
if (leaked.length > 0) {
  throw new Error(
    `Production bundle contains test-only sentinels: ${leaked.join(", ")}`,
  )
}

const missingAutomationContracts = automationContractSentinels.filter(
  (sentinel) => !bundle.includes(sentinel),
)
if (missingAutomationContracts.length > 0) {
  throw new Error(
    `Production bundle is missing supported automation contracts: ${missingAutomationContracts.join(", ")}`,
  )
}

console.log(
  `Production bundle excludes ${testOnlySentinels.length} test-only sentinels and retains ${automationContractSentinels.length} supported automation contract(s) across ${javascriptFiles.length} JavaScript asset(s).`,
)

// Inspect every generated URL instead of maintaining a second list of marks.
const site = "https://onsoonlabs.com/nabimd/"
const sitemap = await readFile("dist/sitemap.xml", "utf8")
const locations = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])
const paths = ["", "convert/", "test/", "guide/", "en/guide/"]
for (const path of paths) {
  if (!locations.includes(site + path)) throw new Error(`Sitemap missing ${path}`)
}
const koDetails = locations.filter((url) => url.startsWith(site + "guide/") && url !== site + "guide/")
if (koDetails.length !== 12 || locations.length !== 29 || new Set(locations).size !== 29) {
  throw new Error("Sitemap must contain five entry pages and 24 guide details")
}
const heads = new Set()
for (const url of locations) {
  const path = url.slice(site.length)
  const html = await readFile(`dist/${path}index.html`, "utf8")
  if (!html.includes(`<link rel="canonical" href="${url}">`)) throw new Error(`Wrong canonical: ${url}`)
  if (path) {
    if (html === home) throw new Error(`Duplicate home: ${path}`)
    const title = html.match(/<title>(.*?)<\/title>/)?.[1]
    if (!title || heads.has(title) || title.includes("| ·")) throw new Error(`Wrong title: ${path}`)
    heads.add(title)
    if (!/<div id="root"><main/.test(html)) throw new Error(`Missing fallback: ${path}`)
  }
  if (path.includes("guide")) {
    const ko = site + path.replace(/^en\//, "")
    const en = site + "en/" + path.replace(/^en\//, "")
    for (const [lang, href] of [["ko", ko], ["en", en]]) {
      if (!html.includes(`hreflang="${lang}" href="${href}"`)
        || !sitemap.includes(`<loc>${url}</loc><xhtml:link rel="alternate" hreflang="ko" href="${ko}"/><xhtml:link rel="alternate" hreflang="en" href="${en}"/>`)) {
        throw new Error(`Missing language pair: ${url}`)
      }
    }
    if (/<h1>[^<]*Nabi Markdown/.test(html)) throw new Error(`Site name in guide heading: ${url}`)
  }
}
console.log("Static pages: 29 URLs, canonical, unique titles, fallback and language pairs verified")
