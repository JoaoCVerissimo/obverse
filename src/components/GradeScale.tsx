import { GRADE_INFO, GRADES, type Confidence, type Grade, type GradePrice } from '../../shared/types.ts'
import { money } from '../format.ts'

interface Props {
  grade: Grade
  lowest: Grade
  highest: Grade
  confidence: Confidence
  corrected: boolean
  estimates: GradePrice[]
  currency: string
  busy: boolean
  onPick: (grade: Grade | null) => void
}

/** The seven grades, the range the photos allow, and what the catalogue asks for each. Click one to overrule the agent. */
export function GradeScale({ grade, lowest, highest, corrected, estimates, currency, busy, onPick }: Props) {
  const inRange = (candidate: Grade) => !corrected && GRADES.indexOf(candidate) >= GRADES.indexOf(lowest) && GRADES.indexOf(candidate) <= GRADES.indexOf(highest)
  return (
    <div>
      <div role="group" aria-label="Condition, worst to best" className="grid grid-cols-7 gap-1">
        {GRADES.map((candidate) => {
          const chosen = candidate === grade
          const price = estimates.find((entry) => entry.grade === candidate)?.price
          return (
            <button
              key={candidate}
              type="button"
              disabled={busy}
              aria-pressed={chosen}
              title={`${GRADE_INFO[candidate].name}: ${GRADE_INFO[candidate].meaning}`}
              onClick={() => onPick(candidate)}
              className={`flex min-h-14 flex-col items-center justify-center rounded-lg text-sm transition-colors disabled:opacity-60 ${
                chosen ? 'bg-copper font-bold text-on-copper' : inRange(candidate) ? 'bg-copper-wash font-semibold hover:ring-1 hover:ring-copper' : 'bg-page text-muted hover:ring-1 hover:ring-muted'
              }`}
            >
              {GRADE_INFO[candidate].short}
              {price !== undefined && <span className="mt-0.5 text-[11px] font-medium tabular-nums sm:text-xs">{money(price, currency)}</span>}
            </button>
          )
        })}
      </div>
      <p className="mt-3 text-[15px]">
        <strong>{GRADE_INFO[grade].name}</strong> <span className="text-muted">(Sheldon {GRADE_INFO[grade].sheldon}).</span> {GRADE_INFO[grade].meaning}
      </p>
      <p className="mt-1 text-sm text-muted">
        {corrected ? (
          <>
            You set this grade.{' '}
            <button type="button" disabled={busy} onClick={() => onPick(null)} className="font-semibold text-copper underline">
              Go back to the agent’s grade
            </button>
          </>
        ) : lowest === highest ? (
          'Click another grade if you know better. The price follows.'
        ) : (
          `The photos allow ${GRADE_INFO[lowest].short} to ${GRADE_INFO[highest].short}. Click a grade if you know better. The price follows.`
        )}
      </p>
    </div>
  )
}
