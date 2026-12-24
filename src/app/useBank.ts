import { useCallback, useMemo } from "react"
import type { Lang } from "../i18n/text"
import { loadBank } from "./bank"
import type { PracticeItem } from "./practiceItem"
import { useChunk } from "./useChunk"

export type BankState =
  | { status: "loading"; lang: Lang }
  | { status: "failed"; lang: Lang; retry: () => Promise<void> }
  | { status: "ready"; lang: Lang; items: readonly PracticeItem[] }

export function useBank(lang: Lang, enabled = true): BankState {
  const load = useCallback(() => loadBank(lang), [lang])
  const bank = useChunk(enabled, load)
  return useMemo(() => {
    if (bank.status === "ready") return { status: "ready", lang, items: bank.value }
    if (bank.status === "failed") return { status: "failed", lang, retry: bank.retry }
    return { status: "loading", lang }
  }, [bank, lang])
}
