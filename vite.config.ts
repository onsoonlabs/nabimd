import { defineConfig } from "vite"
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
          if (/\/guide\/[a-z-]+$/.test(url.pathname)) req.url = url.pathname + "/" + url.search
          next()
        })
      },
      writeBundle({ dir }) {
        const escape = (s: string) =>
          s
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
        const root = dir ?? "dist"
        const base = (process.env.NABI_BASE_PATH?.trim() || "/").replace(/\/?$/, "/")
        const shell = readFileSync(root + "/index.html", "utf8")
        for (const lang of ["ko", "en"] as const)
          for (const mark of MARKS) {
            const t = guideText(lang)
            const { path, url, title, role, mistake, source, related } = guideEntry(lang, mark)
            const links = MARKS.map((id) => {
              const entry = guideEntry(lang, id)
              return `<a href="${base}${entry.path(lang)}/">${escape(entry.name)}</a>`
            }).join(" · ")
            const page = shell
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
                  `<div id="root"><main class="page"><h1>${escape(title)}</h1><p>${escape(role)}</p><pre>${escape(source)}</pre><h2>${t("guide.error")}</h2><p>${escape(mistake)}</p><a href="${base}practice?mark=${related}">${t(related === mark ? "guide.try" : "guide.list")}</a><nav>${links}</nav></main></div>`,
              )
            const folder = root + "/" + path(lang)
            mkdirSync(folder, { recursive: true })
            writeFileSync(folder + "/index.html", page)
          }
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
