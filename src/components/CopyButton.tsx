import { createContext, useContext, useState, type ReactNode } from "react"
import { useText } from "../i18n/useText"
import type { TextKey } from "../i18n/text"

type CopyResult = { value: string; html?: string; success: boolean }
const CopyContext = createContext<{
  last?: CopyResult
  copied: (result: CopyResult) => void
} | null>(null)

export function CopyGroup({ children }: { children: ReactNode }) {
  const [last, copied] = useState<CopyResult>()
  return <CopyContext.Provider value={{ last, copied }}>{children}</CopyContext.Provider>
}

export function CopyButton({
  value,
  html,
  label = "act.copy",
}: {
  value: string
  html?: string
  label?: TextKey
}) {
  const { t } = useText()
  const group = useContext(CopyContext)
  const [result, setResult] = useState<CopyResult>()
  async function copy() {
    try {
      if (html) {
        const content = new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([value], { type: "text/plain" }),
        })
        await navigator.clipboard.write([content])
      } else await navigator.clipboard.writeText(value)
      const success = { value, html, success: true }
      setResult(success)
      group?.copied(success)
    } catch {
      setResult({ value, html, success: false })
    }
  }
  return (
    <>
      <button type="button" className="rd-btn rd-btn--ghost" onClick={copy} disabled={!value}>
        {t(label)}
      </button>
      {result &&
        result.value === value &&
        result.html === html &&
        (!result.success || !group || group.last === result) &&
        (result.success ? (
          <span role="status">{t("act.copied")}</span>
        ) : (
          <label className="manual">
            {t("act.manual")}
            <textarea readOnly onFocus={(e) => e.target.select()} value={value} />
          </label>
        ))}
    </>
  )
}
