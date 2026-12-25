import { posix } from "node:path"
import { JSDOM } from "jsdom"
import { parseSync } from "vite"

// Resolve links relative to the actual page, including nested test/index.html.
// The home entry tells us where this build was mounted (e.g. / or /nabimd/).
export function pageScripts(html, page, base) {
  const dom = JSDOM.fragment(html)
  const sources = Array.from(dom.querySelectorAll("script[src]"), (tag) => tag.getAttribute("src"))
  if (!sources.length) throw new Error(`${page} has no entry script`)
  base ??= new URL("../", new URL(sources[0], "https://bundle.invalid/"))
  const pageUrl = new URL(page, base)
  const assets = new URL("assets/", base)
  function file(address) {
    const url = new URL(address, pageUrl)
    if (!address || !url.href.startsWith(assets.href)) {
      throw new Error(`${page} has invalid asset: ${address}`)
    }
    return url.pathname.slice(assets.pathname.length)
  }
  const entries = sources.map(file)
  const links = dom.querySelectorAll('link[rel~="modulepreload"]')
  const preloads = new Set(Array.from(links, (tag) => file(tag.getAttribute("href"))))
  return { base, entries, preloads }
}

// Dynamic import URLs also occur as strings in Vite's preload tables.
// Only static imports and re-exports cause an unconditional fetch.
export function staticScripts(scripts, roots) {
  const files = new Set(roots)
  for (const file of files) {
    const code = scripts.get(file)
    if (!code) throw new Error(`Missing static dependency: ${file}`)
    const { staticImports, staticExports } = parseSync(file, code).module
    const exports = staticExports.flatMap((entry) => entry.entries)
    for (const { moduleRequest } of [...staticImports, ...exports]) {
      if (moduleRequest) files.add(posix.join(posix.dirname(file), moduleRequest.value))
    }
  }
  return files
}

export function verifyScreen(scripts, html, screen, page, base) {
  const { entries, preloads } = pageScripts(html, page, base)
  for (const file of preloads) {
    if (!scripts.has(file)) throw new Error(`${page} has missing modulepreload: ${file}`)
  }
  const roots = [...preloads].filter((file) => file.startsWith(screen + "-"))
  if (!roots.length) throw new Error(`${page} must preload ${screen}`)
  const entryFiles = staticScripts(scripts, entries)
  for (const file of staticScripts(scripts, roots)) {
    if (!entryFiles.has(file) && !preloads.has(file)) {
      throw new Error(`${page} must preload ${file}`)
    }
  }
}
