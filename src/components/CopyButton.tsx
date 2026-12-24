import { useState } from "react"
import { useText } from "../i18n/useText"
import type { TextKey } from "../i18n/text"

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
  const [result, setResult] = useState<{ value: string; html?: string; success: boolean }>()
  async function copy() {
    try {
      if (html) {
        const content = new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([value], { type: "text/plain" }),
        })
        await navigator.clipboard.write([content])
      } else await navigator.clipboard.writeText(value)
      setResult({ value, html, success: true })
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
