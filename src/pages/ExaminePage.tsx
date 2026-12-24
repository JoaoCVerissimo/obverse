import { useEffect, useRef, useState } from 'react'
import type { CoinReport, ProgressEvent } from '../../shared/types.ts'
import { api, ApiError, followJob } from '../api.ts'
import { ErrorNotice } from '../components/Notice.tsx'
import { go, Link } from '../router.tsx'

const STEPS = { photos: 'Reading the photos', identify: 'Identifying and grading', prices: 'Finding prices', value: 'Working out the value' }

export function ExaminePage({ jobId, onReport }: { jobId: string; onReport: (report: CoinReport) => void }) {
  const [events, setEvents] = useState<ProgressEvent[]>([])
  const [error, setError] = useState<unknown>(null)
  const [stopping, setStopping] = useState(false)
  const before = events.find((event) => event.type === 'running')?.seconds ?? 0
  const seconds = before + useSeconds(error === null)
  const latest = useRef(onReport)
  latest.current = onReport

  useEffect(
    () =>
      followJob(
        jobId,
        (all) => {
          setEvents(all)
          const last = all.at(-1)
          if (last?.type === 'error') setError(new ApiError(last.message, last.hint))
          if (last?.type === 'done') {
            api.jobReport(jobId).then(
              (report) => {
                latest.current(report)
                go(`/coins/${last.coinId}`, { replace: true })
              },
              () => go(`/coins/${last.coinId}`, { replace: true }),
            )
          }
        },
        () => setError(new ApiError('The connection to this examination was lost.', 'If it finished, the coin is in your collection.')),
      ),
    [jobId],
  )

  const identified = events.find((event) => event.type === 'step' && event.step === 'identify' && event.state === 'done')
  const current = events.findLast((event) => event.type === 'step' && event.state === 'start')
  const actions = events.filter((event) => event.type === 'action')
  const saved = events.find((event) => event.type === 'error')?.coinId

  return (
    <div className="mx-auto max-w-xl py-8">
      {error !== null ? (
        <>
          <ErrorNotice error={error} />
          <Link href={saved ? `/coins/${saved}` : '/'} className="button-main mt-5">
            {saved ? 'Open the coin' : 'Try again'}
          </Link>
        </>
      ) : (
        <>
          <div className="flex items-center gap-5">
            <img src="/favicon.svg" alt="" className="turning size-14" />
            <div>
              <h1 className="text-2xl font-bold">{current?.type === 'step' ? STEPS[current.step] : 'Starting'}</h1>
              <p className="text-muted tabular-nums">{seconds} s. Most coins take 30 seconds to 2 minutes.</p>
            </div>
          </div>
          {identified?.type === 'step' && identified.note && (
            <p className="mt-6 text-lg">
              It looks like <strong>{identified.note}</strong>.
            </p>
          )}
          <button
            type="button"
            disabled={stopping}
            className="button-plain mt-6"
            onClick={() => {
              setStopping(true)
              api.stop(jobId).catch(setError)
            }}
          >
            {stopping ? 'Stopping…' : 'Stop'}
          </button>
        </>
      )}
      {actions.length > 0 && (
        <ol aria-live="polite" className="mt-8 space-y-2 border-l-2 border-line pl-4 text-[15px]">
          {actions.map((event, index) => (
            <li key={index} className={index === actions.length - 1 && error === null ? 'text-ink' : 'text-muted'}>
              {event.type === 'action' && event.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function useSeconds(running: boolean): number {
  const [started] = useState(() => Date.now())
  const [now, setNow] = useState(started)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  return Math.max(0, Math.round((now - started) / 1000))
}
