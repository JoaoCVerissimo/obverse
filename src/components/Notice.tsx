import { ApiError } from '../api.ts'

export function ErrorNotice({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : 'Something went wrong.'
  const hint = error instanceof ApiError ? error.hint : undefined
  return (
    <div role="alert" className="rounded-xl border border-bad/50 bg-surface px-4 py-3">
      <p className="font-semibold text-bad">{message}</p>
      {hint && <p className="mt-0.5 text-[15px] text-ink">{hint}</p>}
    </div>
  )
}
