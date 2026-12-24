import { useEffect, useState } from "react"

type Chunk<T> =
  | { status: "loading" }
  | { status: "failed"; retry: () => Promise<void> }
  | { status: "ready"; value: T }

// Keep successful imports across navigation. A rejection leaves a fresh
// request available, scoped to the same screen or document language.
export function useChunk<T>(enabled: boolean, load: () => Promise<T>): Chunk<T> {
  const [state, setState] = useState<Chunk<T> & { load: typeof load }>()
  const ready = state?.load === load && state.status === "ready"
  useEffect(() => {
    if (!enabled || ready) return
    let live = true
    async function request(retrying = false) {
      setState({ load, status: "loading" })
      try {
        const value = await load()
        if (live) setState({ load, status: "ready", value })
      } catch (error) {
        if (!live) return
        setState({ load, status: "failed", retry: () => request(true) })
        if (retrying) throw error
      }
    }
    void request()
    return () => { live = false }
  }, [enabled, load, ready])

  return state?.load === load ? state : { status: "loading" }
}
