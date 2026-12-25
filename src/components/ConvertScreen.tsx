import { memo, useEffect, useMemo, useState } from "react"
import { convert } from "../app/convert"
import { navigate } from "../app/routes"
import { useText } from "../i18n/useText"
import { CopyButton } from "./CopyButton"
import { RenderedDocumentBody } from "./RenderedDocument"
import { useRenderLabels } from "./useRenderLabels"

const TableBody = memo(RenderedDocumentBody)

// Rendering thousands of rows blocks typing for about a second, and a deferred
// render still starts before the next paint. Draw large tables after a pause.
const LARGE_SOURCE = 4000
const PAUSE_MS = 400

function TablePreview({ source }: { source: string }) {
  const labels = useRenderLabels()
  const [settled, settle] = useState(source)
  const large = source.length > LARGE_SOURCE
  useEffect(() => {
    const timer = setTimeout(() => settle(source), large ? PAUSE_MS : 0)
    return () => clearTimeout(timer)
  }, [source, large])
  return (
    <div className="rd-doc">
      <TableBody source={large ? settled : source} labels={labels} />
    </div>
  )
}

function Converter({ table, active, narrow }: { table: boolean; active: boolean; narrow: boolean }) {
  const { lang, t } = useText()
  const [input, set] = useState("")
  const [undo, save] = useState("")
  const [header, toggle] = useState(true)
  const [output, show] = useState(false)
  const [alignNumbers, setAlignNumbers] = useState(false)
  const previewVisible = active && (!narrow || output)
  const result = useMemo(
    () => convert(input, table, header, t, alignNumbers),
    [input, table, header, t, alignNumbers],
  )
  const hint = t(table ? "convert.paste" : "convert.write")
  function write(value: string) {
    save("")
    set(value)
  }
  return (
    <>
      <div className="switch actions">
        <button
          className="rd-link"
          type="button"
          aria-pressed={!output}
          onClick={() => show(false)}
        >
          {t("convert.input")}
        </button>
        <button className="rd-link" type="button" aria-pressed={output} onClick={() => show(true)}>
          {t("convert.output")}
        </button>
      </div>
      <div className="pair convert" data-output={output}>
        <section>
          <h2>{t("convert.input")}</h2>
          <textarea
            value={input}
            autoComplete="off"
            spellCheck={false}
            aria-label={hint}
            placeholder={hint}
            onChange={(e) => write(e.target.value)}
          />
          {table && (
            <>
              <label>
                <input type="checkbox" checked={header} onChange={() => toggle(!header)} />{" "}
                {t("convert.header")}
              </label>
              <div>
                <label>
                  <input
                    type="checkbox"
                    checked={alignNumbers}
                    onChange={(e) => setAlignNumbers(e.target.checked)}
                  />{" "}
                  {t("convert.alignNumbers")}
                </label>
              </div>
            </>
          )}
          <div className="actions">
            <button
              type="button"
              className="rd-btn rd-btn--ghost"
              disabled={!!input}
              onClick={() => write(t(table ? "convert.sampleTable" : "convert.sampleMD"))}
            >
              {t("convert.sample")}
            </button>
            <button
              type="button"
              className="rd-link"
              disabled={!input && !undo}
              onClick={() => {
                if (undo) write(undo)
                else {
                  save(input)
                  set("")
                }
              }}
            >
              {t(undo ? "convert.undo" : "convert.clear")}
            </button>
          </div>
        </section>
        <section>
          <h2>{t("convert.output")}</h2>
          {result.error ? (
            <p role="alert">{result.error}</p>
          ) : (
            <>
              {result.padded && <p role="status">{t("convert.padded")}</p>}
              {table && <pre>{result.source}</pre>}
              <div className="actions">
                {table ? (
                  <CopyButton value={result.source ?? ""} />
                ) : (
                  <>
                    <CopyButton
                      value={result.plain ?? ""}
                      html={result.html}
                      label="convert.rich"
                    />
                    <CopyButton value={result.plain ?? ""} label="convert.plain" />
                  </>
                )}
              </div>
              <h3>{t("act.preview")}</h3>
              {previewVisible && (table ? (
                <TablePreview source={result.source ?? ""} />
              ) : (
                <div
                  className="formatted"
                  dangerouslySetInnerHTML={{ __html: result.html ?? "" }}
                />
              ))}
            </>
          )}
          <button
            type="button"
            className="rd-link"
            onClick={() =>
              navigate(table ? { name: "practice", mark: "table" } : { name: "guide", lang })
            }
          >
            {t(table ? "convert.practice" : "nav.guide")} →
          </button>
        </section>
      </div>
    </>
  )
}

export function ConvertScreen() {
  const { t } = useText()
  const [table, choose] = useState(true)
  // ConvertScreen.test.tsx checks this against the output rule in workbook.css.
  const [media] = useState(() => window.matchMedia?.("(max-width: 740px)"))
  const [narrow, setNarrow] = useState(media?.matches ?? false)
  useEffect(() => {
    if (!media) return
    const update = () => setNarrow(media.matches)
    media.addEventListener("change", update)
    update()
    return () => media.removeEventListener("change", update)
  }, [media])
  return (
    <main className="page">
      <h1>{t("nav.convert")}</h1>
      <p>{t("convert.here")}</p>
      <div className="actions">
        <button
          type="button"
          className="rd-btn rd-btn--ghost"
          aria-pressed={table}
          onClick={() => choose(true)}
        >
          {t("convert.table")}
        </button>
        <button
          type="button"
          className="rd-btn rd-btn--ghost"
          aria-pressed={!table}
          onClick={() => choose(false)}
        >
          {t("convert.md")}
        </button>
      </div>
      <div hidden={!table}>
        <Converter table active={table} narrow={narrow} />
      </div>
      <div hidden={table}>
        <Converter table={false} active={!table} narrow={narrow} />
      </div>
    </main>
  )
}
