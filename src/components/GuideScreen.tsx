import { useState } from "react"
import { guideEntry, symbols } from "../app/guide"
import { MARKS, markNameKey, type MarkId } from "../app/marks"
import { navigate, routeHref } from "../app/routes"
import { useText } from "../i18n/useText"
import { CopyButton } from "./CopyButton"
import { RenderedDocumentBody } from "./RenderedDocument"
import { useRenderLabels } from "./useRenderLabels"

export function GuideScreen({ mark, embedded = false }: { mark?: MarkId; embedded?: boolean }) {
  const { lang, t } = useText()
  const labels = useRenderLabels()
  const [query, search] = useState("")
  const [local, select] = useState<MarkId>()
  const [spaces, toggle] = useState(false)
  const current = embedded ? local : mark
  const filter = query.toLowerCase().trim()
  const found = MARKS.filter((id) =>
    [
      symbols[id],
      t(markNameKey(id)),
      t(`alias.${id}`),
      id,
      ...(id === "image" ? ["!["] : id === "task-list" ? ["[x]", "[ ]"] : []),
    ].some((s) => s.toLowerCase().includes(filter)),
  )
  const entry = current && guideEntry(lang, current)
  const tip = entry?.particle
  return (
    <section className="page guide">
      <h1>{t("nav.guide")}</h1>
      <input
        type="search"
        aria-label={t("guide.find")}
        placeholder={t("guide.find")}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {entry && !query && (
        <article className="entry">
          <h2>{entry.name}</h2>
          <p>{entry.role}</p>
          <div className="pair">
            <div>
              <pre>
                {spaces ? entry.source.replaceAll(" ", "·").replaceAll("\n", "↵\n") : entry.source}
              </pre>
              <div className="actions">
                <CopyButton key={current} value={entry.source} />
                <label>
                  <input type="checkbox" checked={spaces} onChange={() => toggle(!spaces)} />{" "}
                  {t("guide.space")}
                </label>
              </div>
            </div>
            <div className="rd-doc">
              <RenderedDocumentBody labels={labels} source={entry.source} />
            </div>
          </div>
          <h3>{t("guide.error")}</h3>
          <p>{entry.mistake}</p>
          {tip && (
            <section>
              <h4>{tip.title}</h4>
              <p>{tip.explanation}</p>
              <p>{tip.detail}</p>
              {tip.pairs.map((pair) => (
                <div className="pair" key={pair[0].source}>
                  {pair.map(({ source, label }) => (
                    <div key={source}>
                      <strong>{label}</strong>
                      <pre>{source}</pre>
                      <div className="rd-doc">
                        <RenderedDocumentBody labels={labels} source={source} />
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </section>
          )}
          <a
            className="rd-btn rd-btn--primary"
            href={routeHref({ name: "practice", mark: entry.related }, import.meta.env.BASE_URL)}
            onClick={(e) => {
              if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
                e.preventDefault()
                navigate({ name: "practice", mark: entry.related })
              }
            }}
          >
            {t(entry.related === current ? "guide.try" : "guide.list")}
          </a>
        </article>
      )}
      <div className="guide-list">
        {found.map((id) => (
          <a
            key={id}
            aria-current={current === id ? "page" : undefined}
            href={routeHref({ name: "guide", lang, mark: id }, import.meta.env.BASE_URL)}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return
              e.preventDefault()
              search("")
              if (embedded) {
                select(id)
                e.currentTarget.closest("dialog")?.scrollTo(0, 0)
              } else navigate({ name: "guide", lang, mark: id })
            }}
          >
            <code>{symbols[id]}</code>
            {t(markNameKey(id))}
          </a>
        ))}
      </div>
      {!found.length && <p role="status">{t("guide.none")}</p>}
    </section>
  )
}
