import { defineConfig } from "vite"
import { siteUrl, staticPaths, staticPage } from "./src/app/staticPages.ts"
import react from "@vitejs/plugin-react"
import { MARKS } from "./src/app/marks.ts"
import { guideEntry, guideText } from "./src/app/guide.ts"
import { readFileSync, mkdirSync, writeFileSync } from "node:fs"
import { resolveBuildSha } from "./scripts/build/resolveBuildSha.mjs"

const packageJson = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string }

export default defineConfig({
  // Production is mounted under onsoonlabs.com/nabimd/. Local development
  // remains at / so the existing test and development commands keep working.
  base: process.env.NABI_BASE_PATH?.trim() || "/",
  plugins: [
    react(),
    {
      name: "guide-pages",
      // On the mounted site the asset service resolves directory indexes.
      // Preview otherwise falls back to the SPA shell for extensionless URLs.
      configurePreviewServer(server) {
        server.middlewares.use((req, _res, next) => {
          const url = new URL(req.url ?? "/", "http://localhost")
          if (/\/(?:convert|test|guide(?:\/[a-z-]+)?)$/.test(url.pathname)) req.url = url.pathname + "/" + url.search
          next()
        })
      },
      writeBundle({ dir }, bundle) {
        // The editor is split from the entry. A direct visit still fetches both
        // at once instead of finding the editor only after the entry runs.
        const preloads = (screen: string) => {
          const files = Object.values(bundle).flatMap((file) =>
            file.type === "chunk" && file.name === screen ? [file.fileName] : [])
          if (files.length !== 1) throw new Error(`Expected one ${screen} chunk`)
          const found = new Set(files)
          for (const name of found) {
            const file = bundle[name]
            if (file?.type === "chunk" && !file.isEntry) file.imports.forEach((next) => found.add(next))
          }
          return [...found].filter((name) => {
            const file = bundle[name]
            return file?.type === "chunk" && !file.isEntry
          }).map((name) => `<link rel="modulepreload" crossorigin href="${base}${name}">`).join("")
        }
        const escape = (s: string) =>
          s
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
        const root = dir ?? "dist"
        const base = (process.env.NABI_BASE_PATH?.trim() || "/").replace(/\/?$/, "/")
        const shell = readFileSync(root + "/index.html", "utf8")
        // practice.html answers /practice without a redirect.
        writeFileSync(root + "/practice.html", shell.replace("</head>", preloads("PracticeScreen") + "</head>"))
        const urls = [`<url><loc>${siteUrl}</loc></url>`]
        const alternates = (ko: string, en: string) =>
          `<xhtml:link rel="alternate" hreflang="ko" href="${ko}"/><xhtml:link rel="alternate" hreflang="en" href="${en}"/>`
        for (const path of staticPaths) {
          const lang = path.startsWith("en/") ? "en" : "ko"
          const page = staticPage(path, lang)!
          const isGuide = path.endsWith("guide")
          const paired = isGuide ? alternates(siteUrl + "guide/", siteUrl + "en/guide/") : ""
          urls.push(`<url><loc>${page.url}</loc>${paired}</url>`)
          const links = MARKS.map((mark) => {
            const entry = guideEntry(lang, mark)
            return `<a href="${base}${entry.path(lang)}/">${escape(entry.name)}</a>`
          }).join(" · ")
          const html = shell.replace('<html lang="ko">', `<html lang="${lang}">`)
            .replace(/<title>.*?<\/title>/, () => `<title>${escape(page.title)}</title>`)
            .replace(/((?:name="description"|property="og:(?:title|description|url|locale|locale:alternate)")\s+content=")[^"]+"/g,
              (_, prefix: string) => prefix + escape(prefix.includes("title") ? page.title : prefix.includes("url") ? page.url : prefix.includes("locale") ? ((lang === "ko") !== prefix.includes("alternate") ? "ko_KR" : "en_US") : page.description) + '"')
            .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${page.url}">`)
            .replace("</head>", (isGuide ? `<link rel="alternate" hreflang="ko" href="${siteUrl}guide/"><link rel="alternate" hreflang="en" href="${siteUrl}en/guide/">` : "") + (path === "test" ? preloads("TestScreen") : "") + "</head>")
            .replace('<div id="root"></div>', () => `<div id="root"><main class="page"><h1>${escape(page.name)}</h1><p>${escape(page.description)}</p><nav><a href="${base}">Nabi Markdown</a> · ${links}</nav></main></div>`)
          mkdirSync(root + "/" + path, { recursive: true })
          writeFileSync(root + "/" + path + "/index.html", html)
        }
        for (const lang of ["ko", "en"] as const)
          for (const mark of MARKS) {
            const t = guideText(lang)
            const { path, url, name, title, role, alignment, mistake, source, related, particle } = guideEntry(lang, mark)
            const tip = particle
              ? `<h3>${escape(particle.title)}</h3><p>${escape(particle.explanation)}</p><p>${escape(particle.detail)}</p>` +
                particle.pairs.map((pair) =>
                  pair.map(({ label, source }) =>
                    `<strong>${escape(label)}</strong><pre>${escape(source)}</pre>`,
                  ).join(""),
                ).join("")
              : ""
            const links = MARKS.map((id) => {
              const entry = guideEntry(lang, id)
              return `<a href="${base}${entry.path(lang)}/">${escape(entry.name)}</a>`
            }).join(" · ")
            urls.push(`<url><loc>${url(lang)}</loc>${alternates(url("ko"), url("en"))}</url>`)
            const page = shell.replace(/<link rel="canonical"[^>]*>/, "")
              .replace('<html lang="ko">', '<html lang="' + lang + '">')
              .replace(/<title>.*?<\/title>/, () => "<title>" + escape(title) + "</title>")
              .replace(
                /((?:name="description"|property="og:(?:title|description|url|locale|locale:alternate)")\s+content=")[^"]+"/g,
                (_, prefix: string) => {
                  const value = prefix.includes("title")
                    ? title
                    : prefix.includes("url")
                      ? url(lang)
                      : prefix.includes("locale")
                        ? (lang === "ko") !== prefix.includes("alternate")
                          ? "ko_KR"
                          : "en_US"
                        : role
                  return prefix + escape(value) + '"'
                },
              )
              .replace(
                "</head>",
                `<link rel="canonical" href="${url(lang)}"><link rel="alternate" hreflang="ko" href="${url("ko")}"><link rel="alternate" hreflang="en" href="${url("en")}"></head>`,
              )
              .replace(
                '<div id="root"></div>',
                () =>
                  `<div id="root"><main class="page"><h1>${escape(name)}</h1><p>${escape(role)}</p>${alignment ? `<p>${escape(alignment)}</p>` : ""}<pre>${escape(source)}</pre><h2>${t("guide.error")}</h2><p>${escape(mistake)}</p>${tip}<a href="${base}practice?mark=${related}">${t(related === mark ? "guide.try" : "guide.list")}</a><nav>${links}</nav></main></div>`,
              )
            const folder = root + "/" + path(lang)
            mkdirSync(folder, { recursive: true })
            writeFileSync(folder + "/index.html", page)
          }
        writeFileSync(root + "/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.join("")}</urlset>`)
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __BUILD_SHA__: JSON.stringify(resolveBuildSha()),
  },
  // Honour PORT so several worktrees of this repo can run their dev servers
  // side by side instead of fighting over 5173.
  server: { port: Number(process.env.PORT) || 5173 },
})
