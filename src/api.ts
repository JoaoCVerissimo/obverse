import type { Coin, CoinReport, Grade, PhoneAccess, ProgressEvent, PublicSettings } from '../shared/types.ts'

export class ApiError extends Error {
  readonly hint: string | undefined
  constructor(message: string, hint?: string) {
    super(message)
    this.hint = hint
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, init)
  } catch {
    throw new ApiError('Obverse is not running.', 'Start it again on your computer with `pnpm start`.')
  }
  const body = (await response.json().catch(() => null)) as (T & { message?: string; hint?: string }) | null
  if (!response.ok) throw new ApiError(body?.message ?? 'Something went wrong.', body?.hint)
  return body as T
}

const send = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) })

export interface CorrectionPatch {
  grade?: Grade | null
  numistaTypeId?: number | null
  numistaIssueId?: number | null
}

export const api = {
  settings: () => request<PublicSettings>('/settings'),
  updateSettings: (patch: { billing?: PublicSettings['billing']; anthropicKey?: string | null; numistaKey?: string | null; currency?: PublicSettings['currency']; months?: number }) =>
    request<PublicSettings>('/settings', send('PATCH', patch)),
  coins: () => request<Coin[]>('/coins'),
  coin: (id: string) => request<CoinReport>(`/coins/${id}`),
  correct: (id: string, patch: CorrectionPatch) => request<CoinReport>(`/coins/${id}`, send('PATCH', patch)),
  remove: (id: string) => request<{ deleted: true }>(`/coins/${id}`, send('DELETE')),
  examine: (form: FormData) => request<{ jobId: string }>('/coins', { method: 'POST', body: form }),
  examineAgain: (id: string, form: FormData) => request<{ jobId: string }>(`/coins/${id}/examine`, { method: 'POST', body: form }),
  searchWeb: (id: string) => request<{ jobId: string }>(`/coins/${id}/web-prices`, send('POST')),
  jobReport: (jobId: string) => request<CoinReport>(`/jobs/${jobId}/report`),
  stop: (jobId: string) => request<{ stopped: true }>(`/jobs/${jobId}`, send('DELETE')),
  phone: () => request<PhoneAccess | null>('/phone'),
  startPhone: () => request<PhoneAccess>('/phone', send('POST')),
  keepPhone: (keep: boolean) => request<PhoneAccess>('/phone', send('PATCH', { keep })),
  stopPhone: () => request<null>('/phone', send('DELETE')),
}

/** Follows a job. The server replays every event on reconnect, so each connection starts a fresh list. */
export function followJob(jobId: string, onEvents: (events: ProgressEvent[]) => void, onLost: () => void): () => void {
  let events: ProgressEvent[] = []
  let failures = 0
  const source = new EventSource(`/api/jobs/${jobId}/events`)
  source.onopen = () => {
    events = []
  }
  source.onmessage = (message) => {
    failures = 0
    const event = JSON.parse(message.data as string) as ProgressEvent
    events = [...events, event]
    onEvents(events)
    if (event.type === 'done' || event.type === 'error') source.close()
  }
  source.onerror = () => {
    failures += 1
    if (source.readyState === EventSource.CLOSED || failures > 4) {
      source.close()
      onLost()
    }
  }
  return () => source.close()
}
