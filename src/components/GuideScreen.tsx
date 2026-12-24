import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { guideEntry, moreGuideEntries, symbols } from "../app/guide"
import { MARKS, markNameKey, type MarkId } from "../app/marks"
import { navigate, routeHref } from "../app/routes"
import { useText } from "../i18n/useText"
import { CopyButton, CopyGroup } from "./CopyButton"
import { RenderedDocumentBody } from "./RenderedDocument"
import { useRenderLabels } from "./useRenderLabels"

function ExamplePair({ source, spaces, children }: {
  source: string
  spaces?: boolean
  children?: ReactNode
}) {
  const labels = useRenderLabels()
  return (
    <div className="pair">
      <div>
        <pre>
          {spaces
            ? source.replaceAll(" ", "·").replaceAll("\n", "↵\n")
            : source.split(/( {2})(?=\n)/).map((part, i) =>
                part === "  " ? <span className="guide-spaces" key={i}>{part}</span> : part,
              )}
        </pre>
        <div className="actions">
          <CopyButton value={source} />
          {children}
        </div>
      </div>
      <div className="rd-doc">
        <RenderedDocumentBody labels={labels} source={source} />
      </div>
    </div>
  )
}

function MoreMark({ entry }: { entry: ReturnType<typeof moreGuideEntries>[number] }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="entry" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{entry.name}</summary>
      {open && (
        <>
          <p>{entry.role}</p>
          {entry.examples.map(({ label, source }) => (
            <div key={source}>
              {label && <strong>{label}</strong>}
              <ExamplePair source={source} />
            </div>
          ))}
        </>
      )}
    </details>
  )
}

export function GuideScreen({ mark, embedded = false }: { mark?: MarkId; embedded?: boolean }) {
  const { lang, t } = useText()
  const labels = useRenderLabels()
  const [query, search] = useState("")
  const [local, select] = useState<MarkId>()
  const [spaces, toggle] = useState(false)
  const current = embedded ? local : mark
  const heading = useRef<HTMLHeadingElement>(null)
  const selected = useRef<MarkId | undefined>(undefined)
  useLayoutEffect(() => {
    if (current && selected.current === current && heading.current) {
      selected.current = undefined
      heading.current.focus()
    }
  }, [current, query])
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
  const more = moreGuideEntries(lang, filter)
  const entry = current && guideEntry(lang, current)
  const tip = entry?.particle
  const content = (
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
          <h2 ref={heading} tabIndex={-1}>{entry.name}</h2>
          <p>{entry.role}</p>
          {entry.alignment && <p>{entry.alignment}</p>}
          <ExamplePair key={current} source={entry.source} spaces={spaces}>
            <label>
              <input type="checkbox" checked={spaces} onChange={() => toggle(!spaces)} />{" "}
              {t("guide.space")}
            </label>
          </ExamplePair>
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
                navigate({ name: "practice", mark: entry.related, lang })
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
              if (id === current && heading.current) heading.current.focus()
              else selected.current = id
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
      {more.length > 0 && (
        <section className="guide-more">
          <h2>{t("guide.more")}</h2>
          <p>{t("guide.reference")}</p>
          {more.map((item) => <MoreMark key={item.id} entry={item} />)}
        </section>
      )}
      {!found.length && !more.length && <p role="status">{t("guide.none")}</p>}
    </section>
  )
  return <CopyGroup>{content}</CopyGroup>
}
