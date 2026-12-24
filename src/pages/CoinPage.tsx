import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { GRADE_INFO, type CoinReport, type PriceRecord } from '../../shared/types.ts'
import { api, type CorrectionPatch } from '../api.ts'
import { GradeScale } from '../components/GradeScale.tsx'
import { ErrorNotice } from '../components/Notice.tsx'
import { OwnerFields } from '../components/OwnerFields.tsx'
import { chartRecords, SalesChart } from '../components/SalesChart.tsx'
import { BASIS_TEXT, CONFIDENCE_TEXT, money, number, photoUrl, saleDate } from '../format.ts'
import { go, Link } from '../router.tsx'

export function CoinPage({ coinId, fresh, onReport }: { coinId: string; fresh: CoinReport | null; onReport: (report: CoinReport | null) => void }) {
  const [report, setReport] = useState(fresh)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!fresh) api.coin(coinId).then(setReport, setError)
  }, [coinId, fresh])

  const correct = async (patch: CorrectionPatch) => {
    setBusy(true)
    setError(null)
    try {
      const corrected = await api.correct(coinId, patch)
      setReport(corrected)
      // Coming back to this page must show the correction, not the first report.
      onReport(corrected)
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }
  /** The report on this page is about to be replaced, so coming back must fetch the new one. */
  const follow = (jobId: string) => {
    go(`/examine/${jobId}`)
    onReport(null)
  }
  const searchWeb = async () => {
    setBusy(true)
    try {
      // Following a search must never start another one, even if it has ended since this page was opened.
      follow(report?.runningJob ?? (await api.searchWeb(coinId)).jobId)
    } catch (caught) {
      setError(caught)
      setBusy(false)
    }
  }

  if (!report) return error === null ? <p className="py-10 text-muted">Fetching today’s prices…</p> : <ErrorNotice error={error} />

  const { coin, catalogue, valuation } = report
  const { identity, condition } = coin.appraisal
  const chosenByHand = coin.correction.numistaTypeId !== null
  const issue = catalogue?.issues.find((candidate) => candidate.id === catalogue.issueId)

  return (
    <article className={busy ? 'opacity-60 transition-opacity' : ''} aria-busy={busy}>
      <header className="py-4">
        <h1 className="text-3xl font-bold sm:text-4xl">{chosenByHand && catalogue ? catalogue.title : identity.title}</h1>
        <p className="mt-1 text-lg text-muted">{[catalogue?.issuer ?? identity.issuer, issue?.label ?? [identity.year ?? (identity.undated && 'undated'), identity.mintMark].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</p>
      </header>

      {(error !== null || report.warnings.length > 0 || coin.appraisal.authenticityConcern) && (
        <div className="mb-5 space-y-3">
          {error !== null && <ErrorNotice error={error} />}
          {coin.appraisal.authenticityConcern && <Warning>This may be a copy: {coin.appraisal.authenticityConcern}</Warning>}
          {report.warnings.map((warning) => (
            <Warning key={warning}>{warning}</Warning>
          ))}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[4fr_5fr]">
        <Photos report={report} />
        <Value report={report} busy={busy} onSearchWeb={searchWeb} />
      </div>

      <Card title="Condition" className="mt-5">
        <GradeScale
          grade={coin.correction.grade ?? condition.grade}
          lowest={condition.lowest}
          highest={condition.highest}
          confidence={condition.confidence}
          corrected={coin.correction.grade !== null}
          estimates={valuation.estimates}
          currency={valuation.currency}
          busy={busy}
          onPick={(grade) => correct({ grade })}
        />
        <dl className="mt-5 grid gap-5 border-t border-line pt-5 text-[15px] sm:grid-cols-2">
          <div>
            <dt className="font-semibold">Front</dt>
            <dd className="mt-1">{condition.front}</dd>
          </div>
          <div>
            <dt className="font-semibold">Back</dt>
            <dd className="mt-1">{condition.back}</dd>
          </div>
        </dl>
        {condition.problems.length > 0 && (
          <div className="mt-5 text-[15px]">
            <p className="font-semibold">Damage that lowers the price</p>
            <ul className="mt-1 list-disc pl-5">
              {condition.problems.map((problem) => (
                <li key={problem.detail}>{problem.detail}</li>
              ))}
            </ul>
          </div>
        )}
        {coin.appraisal.photos.advice && <p className="mt-5 text-[15px] text-muted">For a better result: {coin.appraisal.photos.advice}</p>}
      </Card>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-2">
        <Specs report={report} />
        <Identity report={report} busy={busy} onCorrect={correct} />
      </div>

      <Again report={report} onStarted={follow} />

      <Sales records={valuation.sales.records} report={report} />

      <footer className="mt-8 flex flex-wrap items-center justify-between gap-4 text-sm text-muted">
        <p>
          Examined by {coin.run.model} in {coin.run.seconds} s,{' '}
          {coin.run.billing === 'plan' ? `on your Claude plan. With an API key it would have cost about $${coin.run.apiCostUsd.toFixed(2)}.` : `for about $${coin.run.apiCostUsd.toFixed(2)} on your API key.`}
        </p>
        <Remove coinId={coin.id} />
      </footer>
    </article>
  )
}

function Card({ title, className = '', children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={`card ${className}`}>
      <h2 className="mb-4 text-lg font-bold">{title}</h2>
      {children}
    </section>
  )
}

const Warning = ({ children }: { children: ReactNode }) => <p className="rounded-xl border border-copper/50 bg-copper-wash px-4 py-3 text-[15px]">{children}</p>

function Photos({ report }: { report: CoinReport }) {
  const { coin, catalogue } = report
  return (
    <section className="flex flex-col justify-center rounded-2xl bg-felt p-5">
      <div className="grid grid-cols-2 gap-4">
        {(['front', 'back'] as const).map((side) => (
          <a key={side} href={photoUrl(coin, side)} target="_blank" rel="noreferrer" className="recess block aspect-square overflow-hidden hover:ring-2 hover:ring-on-felt-muted" title="Open the full photo">
            <img src={photoUrl(coin, side, 800)} alt={`Your photo of the ${side}`} className="size-full object-cover" />
          </a>
        ))}
      </div>
      {catalogue && (catalogue.frontImage || catalogue.backImage) && (
        <div className="mt-4 border-t border-on-felt-muted/25 pt-4">
          <div className="grid grid-cols-2 gap-4">
            {[catalogue.frontImage, catalogue.backImage].map((image, index) => (
              <div key={index} className="recess mx-auto aspect-square w-2/3 overflow-hidden">
                {image && <img src={image.url} alt={`Catalogue photo, ${index === 0 ? 'obverse' : 'reverse'}`} referrerPolicy="no-referrer" className="size-full object-cover" />}
              </div>
            ))}
          </div>
          <p className="mt-3 text-center text-sm text-on-felt-muted">
            The same type in the catalogue
            {(catalogue.frontImage?.copyright ?? catalogue.backImage?.copyright) && `. Photos © ${[...new Set([catalogue.frontImage?.copyright, catalogue.backImage?.copyright].filter(Boolean))].join(', ')}`}
          </p>
        </div>
      )}
    </section>
  )
}

function Value({ report, busy, onSearchWeb }: { report: CoinReport; busy: boolean; onSearchWeb: () => void }) {
  const { valuation, coin } = report
  const { headline, sales, melt, currency } = valuation
  // The search was stopped or failed. That is not the same as finding nothing.
  const neverSearched = !coin.webPricesAt && !report.catalogue && ['none', 'metal-only', 'face-value'].includes(valuation.basis)
  return (
    <section className="card">
      <h2 className="text-lg font-bold">Value</h2>
      {headline ? (
        <>
          <p className="mt-2 text-6xl font-bold" style={{ fontStretch: '88%' }}>
            {money(headline.mid, currency)}
          </p>
          <p className="mt-2 text-lg">
            {headline.low === headline.high ? 'No range' : `Between ${money(headline.low, currency)} and ${money(headline.high, currency)}`}
          </p>
        </>
      ) : (
        <p className="mt-2 text-2xl font-bold">{neverSearched ? 'Not priced yet' : 'No price found'}</p>
      )}
      {headline && (
        <p className="mt-1 text-[15px] font-semibold text-muted">
          {BASIS_TEXT[valuation.basis]}. {CONFIDENCE_TEXT[valuation.confidence]}.
        </p>
      )}

      <dl className="mt-5 grid gap-x-5 gap-y-4 border-t border-line pt-5 sm:grid-cols-2">
        <div>
          <dt className="text-[15px] text-muted">Average, last {sales.months} months</dt>
          <dd className="text-xl font-semibold">{sales.average === null ? 'No sales' : money(sales.average, currency)}</dd>
          <dd className="text-sm text-muted">{sales.average === null ? 'None in about this grade' : `${sales.used} matching ${sales.used === 1 ? 'sale' : 'sales'}`}</dd>
        </div>
        <div>
          <dt className="text-[15px] text-muted">Value of the metal</dt>
          <dd className="text-xl font-semibold">{melt ? money(melt.value, currency) : 'None'}</dd>
          <dd className="text-sm text-muted">{melt ? `${number(melt.pureGrams)} g of pure ${melt.metal} at ${money(melt.pricePerGram, currency)} a gram today` : 'No precious metal'}</dd>
        </div>
      </dl>

      <ul className="mt-5 list-disc space-y-1 pl-5 text-[15px]">
        {headline || !neverSearched ? valuation.reasons.map((reason) => <li key={reason}>{reason}</li>) : report.runningJob ? null : <li>The search for prices did not finish.</li>}
        {valuation.droppedUntraced > 0 && <li>{valuation.droppedUntraced === 1 ? '1 web price was' : `${valuation.droppedUntraced} web prices were`} dropped because no page confirmed it.</li>}
      </ul>
      {report.runningJob && <p className="mt-5 text-[15px]">A price search is running for this coin.</p>}
      <button type="button" disabled={busy} onClick={onSearchWeb} className={`mt-5 ${neverSearched ? 'button-main' : 'button-plain'}`}>
        {report.runningJob ? 'See the search' : coin.webPricesAt ? 'Search the web again' : 'Search the web for sales'}
      </button>
    </section>
  )
}

const SPEC_SOURCE = { catalogue: 'From the catalogue.', web: 'Found on the web by the agent.', knowledge: 'From the agent’s own knowledge, not looked up.' }

function Specs({ report }: { report: CoinReport }) {
  const { catalogue, coin } = report
  const { specs, identity } = coin.appraisal
  const mintage = catalogue ? catalogue.mintage : specs.mintage
  const rows: [string, string | null | undefined][] = [
    ['Strike', identity.strike === 'proof' ? 'Proof, made for collectors' : null],
    ['Metal', catalogue?.composition ?? specs.composition],
    ['Weight', unit(catalogue?.weight ?? specs.weightGrams, 'g')],
    ['Diameter', unit(catalogue?.diameter ?? specs.diameterMm, 'mm')],
    ['Thickness', unit(catalogue?.thickness ?? specs.thicknessMm, 'mm')],
    ['Edge', catalogue?.edge ?? specs.edge],
    ['Shape', catalogue?.shape],
    ['Coins made', mintage ? number(mintage, 0) : null],
    ['Struck', catalogue?.years],
    ['Ruler or period', catalogue?.ruler ?? identity.ruler],
    ['Mint', catalogue?.mints.join(', ')],
    ['References', catalogue?.references.slice(0, 5).join(', ')],
    ['Your weight', unit(coin.owner.weightGrams, 'g')],
    ['Your diameter', unit(coin.owner.diameterMm, 'mm')],
  ]
  return (
    <Card title="Specifications">
      <dl className="divide-y divide-line text-[15px]">
        {rows
          .filter(([, value]) => value)
          .map(([name, value]) => (
            <div key={name} className="grid grid-cols-[8.5rem_1fr] gap-3 py-2">
              <dt className="text-muted">{name}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
      </dl>
      <p className="mt-3 text-sm text-muted">
        {catalogue ? (
          <>
            From the Numista catalogue,{' '}
            <a href={catalogue.url} target="_blank" rel="noreferrer" className="font-semibold text-copper underline">
              N# {catalogue.typeId}
            </a>
            .
          </>
        ) : (
          SPEC_SOURCE[specs.source]
        )}
      </p>
    </Card>
  )
}
const unit = (value: number | null | undefined, name: string) => (value ? `${number(value)} ${name}` : null)

function Identity({ report, busy, onCorrect }: { report: CoinReport; busy: boolean; onCorrect: (patch: CorrectionPatch) => void }) {
  const { coin, catalogue } = report
  const { identity, checks, notes } = coin.appraisal
  return (
    <Card title="Why this coin">
      <p className="text-[15px] font-semibold text-muted">{coin.correction.numistaTypeId ? 'You chose this coin.' : `${CONFIDENCE_TEXT[identity.confidence]}.`}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px]">
        {identity.evidence.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      {notes && <p className="mt-4 text-[15px]">{notes}</p>}

      {catalogue && catalogue.issues.length > (coin.correction.numistaTypeId ? 1 : 0) && (
        <label className="mt-5 block text-[15px] font-semibold">
          Year and mint
          <select disabled={busy} className="field mt-1 font-normal" value={catalogue.issueId ?? ''} onChange={(event) => onCorrect({ numistaIssueId: event.target.value ? Number(event.target.value) : null })}>
            <option value="">Not known</option>
            {catalogue.issues.map((issue) => (
              <option key={issue.id} value={issue.id}>
                {issue.label}
                {issue.mintage ? ` (${number(issue.mintage, 0)} made)` : ''}
              </option>
            ))}
          </select>
        </label>
      )}

      {identity.alternatives.length > 0 && (
        <div className="mt-5 text-[15px]">
          <p className="font-semibold">Not this one?</p>
          <ul className="mt-1 space-y-3">
            {identity.alternatives.map((other) => (
              <li key={other.title}>
                <span className="font-medium">{other.title}.</span> {other.whyNot}{' '}
                {other.numistaTypeId && other.numistaTypeId !== catalogue?.typeId && (
                  <button type="button" disabled={busy} onClick={() => onCorrect({ numistaTypeId: other.numistaTypeId })} className="font-semibold text-copper underline">
                    It is this one
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {coin.correction.numistaTypeId && (
        <button type="button" disabled={busy} onClick={() => onCorrect({ numistaTypeId: null })} className="button-plain mt-4">
          Go back to the agent’s choice
        </button>
      )}

      {checks.length > 0 && (
        <div className="mt-5 text-[15px]">
          <p className="font-semibold">Check by hand</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {checks.map((check) => (
              <li key={check}>{check}</li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

/** The way to correct a coin without a catalogue: say what you know and let the agent look again. */
function Again({ report, onStarted }: { report: CoinReport; onStarted: (jobId: string) => void }) {
  const { coin } = report
  const [open, setOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSending(true)
    setError(null)
    try {
      onStarted((await api.examineAgain(coin.id, new FormData(event.currentTarget))).jobId)
    } catch (caught) {
      setError(caught)
      setSending(false)
    }
  }

  return (
    <Card title="Wrong coin, or more to add?" className="mt-5">
      <p className="text-[15px]">Weigh it, measure it or write what you know, such as “silver version” or “the date is 1898”. The same photos are examined again and the new report replaces this one.</p>
      {open ? (
        <form onSubmit={submit} className="mt-4 grid items-end gap-4 sm:grid-cols-[1fr_1fr_2fr_auto]">
          <OwnerFields owner={coin.owner} />
          <button type="submit" disabled={sending} className="button-main px-6">
            {sending ? 'Starting…' : 'Examine again'}
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="button-plain mt-4">
          Examine again
        </button>
      )}
      {error !== null && (
        <div className="mt-4">
          <ErrorNotice error={error} />
        </div>
      )}
    </Card>
  )
}

const FEW = 8

function Sales({ records, report }: { records: PriceRecord[]; report: CoinReport }) {
  const [all, setAll] = useState(false)
  const { currency, sales } = report.valuation
  if (records.length === 0) return null
  const counted = records.filter((record) => !record.leftOut)
  const ordered = [...counted, ...records.filter((record) => record.leftOut)]
  const visible = all ? ordered : ordered.slice(0, FEW)
  const plotted = chartRecords(records)
  return (
    <Card title="Prices found" className="mt-5">
      {plotted.length >= 3 && <SalesChart records={plotted} median={sales.median} currency={currency} />}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left sm:min-w-xl text-[15px]">
          <thead className="text-sm text-muted">
            <tr className="border-b border-line">
              <th className="py-2 pr-4 text-right font-medium">Price</th>
              <th className="hidden py-2 pr-4 font-medium sm:table-cell">Date</th>
              <th className="hidden py-2 pr-4 font-medium sm:table-cell">Grade</th>
              <th className="py-2 pr-4 font-medium">Where</th>
              <th className="hidden py-2 font-medium sm:table-cell">In the average?</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visible.map((record, index) => (
              <tr key={index} className={record.leftOut ? 'text-muted' : ''}>
                <td className="py-2 pr-4 text-right align-top font-semibold sm:align-middle whitespace-nowrap tabular-nums">{money(record.amount, currency)}</td>
                <td className="hidden py-2 pr-4 whitespace-nowrap sm:table-cell">{saleDate(record.date)}</td>
                <td className="hidden py-2 pr-4 whitespace-nowrap sm:table-cell" title={record.gradeNote ?? undefined}>
                  {record.grade ? GRADE_INFO[record.grade].short : '–'}
                </td>
                <td className="py-2 sm:pr-4">
                  {record.url ? (
                    <a href={record.url} target="_blank" rel="noreferrer" className="underline decoration-line underline-offset-3 hover:decoration-current">
                      {record.source}
                    </a>
                  ) : (
                    record.source
                  )}
                  <span className="block text-sm text-muted">{record.title}</span>
                  {/* A phone has no room for these columns. */}
                  <span className="block text-sm sm:hidden">{[record.date && saleDate(record.date), record.grade && GRADE_INFO[record.grade].short, record.leftOut ?? 'In the average'].filter(Boolean).join(' · ')}</span>
                </td>
                <td className="hidden py-2 sm:table-cell">{record.leftOut ?? 'Yes'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ordered.length > FEW && (
        <button type="button" onClick={() => setAll(!all)} className="button-plain mt-4">
          {all ? 'Show fewer' : `Show all ${ordered.length}`}
        </button>
      )}
    </Card>
  )
}

function Remove({ coinId }: { coinId: string }) {
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<unknown>(null)
  if (error !== null) return <ErrorNotice error={error} />
  if (!asking)
    return (
      <div className="flex gap-3">
        <Link href="/" className="button-plain">
          Examine another coin
        </Link>
        <button type="button" onClick={() => setAsking(true)} className="button-plain">
          Delete
        </button>
      </div>
    )
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-ink">Delete this coin and its photos? This cannot be undone.</span>
      <button type="button" className="button bg-bad text-surface" onClick={() => api.remove(coinId).then(() => go('/', { replace: true }), setError)}>
        Delete
      </button>
      <button type="button" className="button-plain" onClick={() => setAsking(false)}>
        Keep
      </button>
    </div>
  )
}
