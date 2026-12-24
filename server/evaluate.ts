/** One evaluation from two photos to a report, with live progress. */
import { randomUUID } from 'node:crypto'
import type { Coin, CoinReport, OwnerInput, ProgressEvent } from '../shared/types.ts'
import { appraise } from './claude/appraise.ts'
import { researchPrices } from './claude/webPrices.ts'
import { UserError } from './errors.ts'
import { NumistaSession } from './numista.ts'
import { savePhotos, type Side } from './photos.ts'
import { buildReport, correctedAppraisal, effectiveIds } from './report.ts'
import { getSettings } from './settings.ts'
import { getCoin, saveCoin } from './store.ts'

const TIME_LIMIT = 8 * 60_000
const TOO_LONG = `This took longer than ${TIME_LIMIT / 60_000} minutes, so it was stopped.`
const KEEP_FINISHED = 10 * 60_000
/** Each run starts its own Claude process, so only a few at once. */
const MAX_RUNNING = 3

export interface Job {
  id: string
  events: ProgressEvent[]
  finished: boolean
  startedAt: number
  /** Known once the coin is saved. */
  coinId: string | null
  /** Examines a saved coin again. */
  secondLook: boolean
  report: CoinReport | null
  listeners: Set<() => void>
  controller: AbortController
}

const jobs = new Map<string, Job>()
export const getJob = (id: string) => jobs.get(id) ?? null
export const runningJobFor = (coinId: string) => [...jobs.values()].find((job) => job.coinId === coinId && !job.finished) ?? null

type Emit = (event: ProgressEvent) => void

function startJob(work: (emit: Emit, signal: AbortSignal, job: Job) => Promise<CoinReport>, coinId: string | null = null, secondLook = false, timeLimit = TIME_LIMIT): Job {
  if ([...jobs.values()].filter((job) => !job.finished).length >= MAX_RUNNING) {
    throw new UserError(`${MAX_RUNNING} coins are already being examined.`, { hint: 'Wait for one to finish.', status: 429 })
  }
  const job: Job = { id: randomUUID(), events: [], finished: false, startedAt: Date.now(), coinId, secondLook, report: null, listeners: new Set(), controller: new AbortController() }
  jobs.set(job.id, job)
  const emit: Emit = (event) => {
    job.events.push(event)
    if (event.type === 'done' || event.type === 'error') job.finished = true
    for (const listener of job.listeners) listener()
  }
  const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(timeLimit)])
  work(emit, signal, job)
    .then((report) => {
      job.report = report
      emit({ type: 'done', coinId: report.coin.id })
    })
    .catch((error: unknown) => {
      if (!(error instanceof UserError)) console.error('[evaluate]', error)
      const tooLong = signal.aborted && !job.controller.signal.aborted
      const known = tooLong ? new UserError(TOO_LONG) : error instanceof UserError ? error : new UserError('Something went wrong on this computer.', { hint: 'The details are in the terminal running Obverse.' })
      const saved = job.coinId && getCoin(job.coinId) ? { coinId: job.coinId } : {}
      emit({ type: 'error', message: known.message, ...(known.hint ? { hint: known.hint } : {}), ...saved })
    })
    .finally(() => setTimeout(() => jobs.delete(job.id), KEEP_FINISHED).unref())
  return job
}

const hasPrice = (report: CoinReport) => report.valuation.basis === 'recent-sales' || report.valuation.basis === 'catalogue-estimate'

async function addWebPrices(coin: Coin, emit: Emit, signal: AbortSignal): Promise<{ coin: Coin; dropped: number }> {
  const settings = getSettings()
  const found = await researchPrices({ settings, appraisal: await correctedAppraisal(coin, settings), currency: settings.currency, signal, onAction: (text) => emit({ type: 'action', text }) })
  const updated: Coin = {
    ...coin,
    webPrices: found.output.prices,
    webPricesAt: new Date().toISOString(),
    webPricesFor: effectiveIds(coin),
    run: { ...coin.run, seconds: coin.run.seconds + found.run.seconds, apiCostUsd: coin.run.apiCostUsd + found.run.apiCostUsd, turns: coin.run.turns + found.run.turns },
  }
  return { coin: updated, dropped: found.output.dropped }
}

/** Examines a new coin, or looks again at a saved one with what its owner has added. */
export function startEvaluation(photos: Record<Side, Buffer>, owner: OwnerInput, earlier: Coin | null = null, timeLimit?: number): Job {
  const running = earlier && runningJobFor(earlier.id)
  if (running?.secondLook) return running
  // Joining the search would drop what the owner just typed without a word.
  if (running) throw new UserError('Prices are being searched for this coin.', { hint: 'Wait until that finishes, or stop it, then examine the coin again.', status: 409 })
  return startJob(async (emit, signal, job) => {
    const settings = getSettings()
    const catalogue = settings.numistaKey ? new NumistaSession(settings.numistaKey) : null

    emit({ type: 'step', step: 'identify', state: 'start' })
    const { output: appraisal, run } = await appraise({ settings, photos, owner, earlier: earlier?.appraisal ?? null, catalogue, signal, onAction: (text) => emit({ type: 'action', text }) })
    if (!appraisal.photos.isCoin) throw new UserError('These photos do not show a coin.', { hint: appraisal.photos.advice ?? 'Fill the frame with the coin and try again.' })
    if (!appraisal.photos.sameCoin) throw new UserError('The two photos show different coins.', { hint: 'Take the front and back of the same coin.' })
    emit({ type: 'step', step: 'identify', state: 'done', note: [appraisal.identity.title, appraisal.identity.year].filter(Boolean).join(', ') })

    let coin: Coin = {
      id: earlier?.id ?? randomUUID(),
      createdAt: earlier?.createdAt ?? new Date().toISOString(),
      owner,
      appraisal,
      correction: { grade: null, numistaTypeId: null, numistaIssueId: null },
      webPrices: [],
      webPricesAt: null,
      run,
    }
    // A new coin is saved before prices, so a later failure never loses the paid part.
    // A second look is saved only at the end, so stopping it keeps the first one whole.
    if (!earlier) {
      await savePhotos(coin.id, photos)
      saveCoin(coin)
    }
    job.coinId = coin.id

    emit({ type: 'step', step: 'prices', state: 'start' })
    let report = await buildReport(coin, settings, catalogue)
    const searching = !hasPrice(report)
    let dropped = 0
    let failure: string | null = null
    if (searching) {
      try {
        ;({ coin, dropped } = await addWebPrices(coin, emit, signal))
      } catch (error) {
        if (job.controller.signal.aborted) throw error
        // Out of time is no reason to lose the identification.
        failure = `${signal.aborted ? TOO_LONG : error instanceof UserError ? error.message : 'The web search failed.'} Prices from the web are missing.`
      }
    }

    // The coin may have been corrected or deleted while the search ran.
    const latest = getCoin(coin.id)
    if (!latest) throw new UserError('This coin was deleted during the examination.', { status: 404 })
    // Corrections to an earlier answer say nothing about the new one.
    if (!earlier) coin = { ...coin, correction: latest.correction }
    saveCoin(coin)
    if (searching) report = await buildReport(coin, settings, catalogue, dropped)
    if (failure) report = { ...report, warnings: [...report.warnings, failure] }
    emit({ type: 'step', step: 'prices', state: 'done' })
    return report
  }, earlier?.id ?? null, earlier !== null, timeLimit)
}

/** Asked for by hand, to add web prices to a saved coin. */
export function startWebPrices(coinId: string): Job {
  const saved = getCoin(coinId)
  if (!saved) throw new UserError('This coin is no longer saved.', { status: 404 })
  const running = runningJobFor(coinId)
  if (running) return running
  return startJob(async (emit, signal) => {
    emit({ type: 'step', step: 'prices', state: 'start' })
    const { coin, dropped } = await addWebPrices(saved, emit, signal)
    // The coin may have been corrected or deleted while the search ran.
    const latest = getCoin(coinId)
    if (!latest) throw new UserError('This coin was deleted during the search.', { status: 404 })
    const merged: Coin = { ...latest, webPrices: coin.webPrices, webPricesAt: coin.webPricesAt, webPricesFor: coin.webPricesFor!, run: coin.run }
    saveCoin(merged)
    emit({ type: 'step', step: 'prices', state: 'done' })
    return buildReport(merged, getSettings(), undefined, dropped)
  }, coinId)
}
