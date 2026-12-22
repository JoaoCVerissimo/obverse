import { useEffect, useState, type FormEvent } from 'react'
import { GRADE_INFO, type Coin } from '../../shared/types.ts'
import { api } from '../api.ts'
import { ErrorNotice } from '../components/Notice.tsx'
import { PhotoWell } from '../components/PhotoWell.tsx'
import { photoUrl } from '../format.ts'
import { go, Link } from '../router.tsx'

export function HomePage() {
  return (
    <>
      <NewCoin />
      <Collection />
    </>
  )
}

function NewCoin() {
  const [front, setFront] = useState<File | null>(null)
  const [back, setBack] = useState<File | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const ready = front && back

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!front || !back) return
    const form = new FormData(event.currentTarget)
    form.set('front', front)
    form.set('back', back)
    setSending(true)
    setError(null)
    try {
      const { jobId } = await api.examine(form)
      go(`/examine/${jobId}`)
    } catch (caught) {
      setError(caught)
      setSending(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <section className="rounded-3xl bg-felt px-5 pt-7 pb-5 sm:px-10 sm:pt-9">
        <h1 className="text-center text-2xl font-bold text-on-felt sm:text-3xl">What coin is this?</h1>
        <p className="mx-auto mt-2 max-w-md text-center text-[15px] text-on-felt-muted">Fill the circle with the coin, in soft light and without flash. Sharp photos give a narrower price.</p>
        <div className="mx-auto mt-7 grid max-w-2xl grid-cols-2 gap-4 sm:gap-10">
          <PhotoWell side="front" file={front} onFile={setFront} />
          <PhotoWell side="back" file={back} onFile={setBack} />
        </div>
      </section>

      <div className="mt-4 grid items-end gap-4 sm:grid-cols-[1fr_1fr_2fr_auto]">
        <label className="block text-[15px] font-medium">
          Weight in g <span className="font-normal text-muted">(optional)</span>
          <input name="weight" inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" title="A number, such as 12 or 11.95" className="field mt-1" />
        </label>
        <label className="block text-[15px] font-medium">
          Diameter in mm <span className="font-normal text-muted">(optional)</span>
          <input name="diameter" inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" title="A number, such as 29 or 28.9" className="field mt-1" />
        </label>
        <label className="block text-[15px] font-medium">
          Anything you know about it <span className="font-normal text-muted">(optional)</span>
          <input name="note" maxLength={500} className="field mt-1" />
        </label>
        <button type="submit" disabled={!ready || sending} className="button-main px-6">
          {sending ? 'Sending photos…' : 'Examine coin'}
        </button>
      </div>
      {error !== null && (
        <div className="mt-4">
          <ErrorNotice error={error} />
        </div>
      )}
    </form>
  )
}

function Collection() {
  const [coins, setCoins] = useState<Coin[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    api.coins().then(setCoins, setError)
  }, [])

  return (
    <section className="mt-14">
      <h2 className="text-xl font-bold">Your collection</h2>
      {error !== null && (
        <div className="mt-4">
          <ErrorNotice error={error} />
        </div>
      )}
      {coins?.length === 0 && <p className="mt-2 text-muted">Coins you examine are kept here, on this computer only.</p>}
      {coins && coins.length > 0 && (
        <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-4 lg:grid-cols-5">
          {coins.map((coin) => (
            <li key={coin.id}>
              <Link href={`/coins/${coin.id}`} className="group block">
                <span className="block rounded-2xl bg-felt p-3 transition-colors group-hover:bg-felt-deep">
                  <span className="recess block aspect-square overflow-hidden">
                    <img src={photoUrl(coin, 'front', 360)} alt="" loading="lazy" className="size-full object-cover" />
                  </span>
                </span>
                <span className="mt-2 block leading-snug font-semibold group-hover:underline">{coin.appraisal.identity.title}</span>
                <span className="block text-sm text-muted">
                  {[coin.appraisal.identity.issuer, coin.appraisal.identity.year, GRADE_INFO[coin.correction.grade ?? coin.appraisal.condition.grade].short].filter(Boolean).join(', ')}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
