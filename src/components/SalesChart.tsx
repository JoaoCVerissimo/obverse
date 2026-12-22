import { useEffect, useRef, useState } from 'react'
import { GRADE_INFO, type PriceRecord } from '../../shared/types.ts'
import { money, saleDate } from '../format.ts'

const HEIGHT = 240
const MARGIN = { top: 20, right: 12, bottom: 28, left: 56 }

const time = (date: string) => Date.parse(date.length === 7 ? `${date}-01` : date)

/** Sales of this coin in about this condition, new and old. Anything else would only blur the picture. */
export function chartRecords(records: PriceRecord[]): PriceRecord[] {
  return records.filter((record) => record.date && record.date.length >= 7 && (!record.leftOut || record.leftOut.startsWith('Older') || ['One grade away', 'No grade given'].includes(record.leftOut)))
}

function niceStep(max: number): number {
  const rough = max / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  return [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((step) => step >= rough)!
}

export function SalesChart({ records, median, currency }: { records: PriceRecord[]; median: number | null; currency: string }) {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [active, setActive] = useState<number | null>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width))
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])

  const times = records.map((record) => time(record.date!))
  const first = Math.min(...times)
  const last = Math.max(...times)
  const pad = Math.max((last - first) * 0.04, 15 * 86_400_000)
  const step = niceStep(Math.max(...records.map((record) => record.amount), median ?? 0))
  const top = Math.ceil(Math.max(...records.map((record) => record.amount), median ?? 0) / step) * step
  const x = (value: number) => MARGIN.left + ((value - first + pad) / (last - first + 2 * pad)) * (width - MARGIN.left - MARGIN.right)
  const y = (value: number) => HEIGHT - MARGIN.bottom - (value / top) * (HEIGHT - MARGIN.top - MARGIN.bottom)

  const points = records.map((record, index) => ({ record, index, cx: x(times[index]!), cy: y(record.amount) }))
  const nearest = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const [px, py] = [event.clientX - box.left, event.clientY - box.top]
    const closest = points.map((point) => ({ index: point.index, distance: Math.hypot(point.cx - px, point.cy - py) })).sort((a, b) => a.distance - b.distance)[0]
    setActive(closest && closest.distance < 40 ? closest.index : null)
  }

  const shown = active === null ? undefined : points[active]
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step)
  const dates = [first, last].filter((value, index, all) => all.indexOf(value) === index)

  return (
    <div>
      <ul className="mb-2 flex gap-5 text-sm text-muted">
        {records.some((record) => !record.leftOut) && (
          <li className="flex items-center gap-2">
            <span className="size-2.5 rounded-full bg-copper" /> In the average
          </li>
        )}
        {records.some((record) => record.leftOut) && (
          <li className="flex items-center gap-2">
            <span className="size-2.5 rounded-full border-2 border-quiet-mark" /> Left out of the average
          </li>
        )}
      </ul>
      <div ref={frame} className="relative">
        {width > 0 && (
          <svg width={width} height={HEIGHT} role="img" aria-label={`${records.length} sales between ${saleDate(records.at(-1)!.date)} and ${saleDate(records[0]!.date)}. The table below lists them.`} onPointerMove={nearest} onPointerLeave={() => setActive(null)}>
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} stroke="var(--line)" />
                <text x={MARGIN.left - 8} y={y(tick)} dy="0.35em" textAnchor="end" fontSize="12" fill="var(--muted)" className="tabular-nums">
                  {money(tick, currency)}
                </text>
              </g>
            ))}
            {dates.map((date) => (
              <text key={date} x={x(date)} y={HEIGHT - 8} textAnchor={date === first && dates.length > 1 ? 'start' : 'end'} fontSize="12" fill="var(--muted)">
                {new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date)}
              </text>
            ))}
            {median !== null && (
              <g>
                <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(median)} y2={y(median)} stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="6 4" />
                <text x={width - MARGIN.right} y={y(median) - 6} textAnchor="end" fontSize="12" fontWeight="600" fill="var(--ink)" stroke="var(--surface)" strokeWidth="4" paintOrder="stroke">
                  Median {money(median, currency)}
                </text>
              </g>
            )}
            {points.map(({ record, index, cx, cy }) => (
              <circle
                key={index}
                cx={cx}
                cy={cy}
                r={active === index ? 7 : 5}
                fill={record.leftOut ? 'var(--surface)' : 'var(--copper)'}
                stroke={record.leftOut ? 'var(--quiet-mark)' : 'var(--surface)'}
                strokeWidth="2"
              />
            ))}
          </svg>
        )}
        {shown && (
          <div
            className="pointer-events-none absolute z-10 w-56 rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-lg"
            style={{ left: Math.min(Math.max(shown.cx - 112, 0), width - 224), ...(shown.cy > HEIGHT / 2 ? { bottom: HEIGHT - shown.cy + 12 } : { top: shown.cy + 12 }) }}
          >
            <p className="font-bold">{money(shown.record.amount, currency)}</p>
            <p className="text-muted">
              {saleDate(shown.record.date)}, {shown.record.source}
              {shown.record.grade && `, ${GRADE_INFO[shown.record.grade].short}`}
            </p>
            {shown.record.leftOut && <p className="text-muted">{shown.record.leftOut}</p>}
          </div>
        )}
      </div>
    </div>
  )
}
