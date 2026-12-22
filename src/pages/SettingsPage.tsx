import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { CURRENCIES, type PublicSettings } from '../../shared/types.ts'
import { api, type PhoneAccess } from '../api.ts'
import { ErrorNotice } from '../components/Notice.tsx'

type Patch = Parameters<typeof api.updateSettings>[0]
const NUMISTA_FREE = 2000

export function SettingsPage() {
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    api.settings().then(setSettings, setError)
  }, [])
  if (!settings) return error === null ? null : <ErrorNotice error={error} />
  if (!settings.canEdit) return <p className="py-8 text-lg">Settings can only be changed on the computer running Obverse.</p>

  const save = async (patch: Patch) => setSettings(await api.updateSettings(patch))
  return (
    <div className="max-w-2xl space-y-5 py-4">
      <h1 className="text-3xl font-bold">Settings</h1>
      <Claude settings={settings} save={save} />
      <Section title="Coin catalogue" note="Numista identifies the exact year and mint, and gives prices by grade and past auction sales. Without it, Obverse searches the web, which is slower and less sure.">
        <KeyField
          label="Numista API key"
          saved={settings.numistaKey}
          onSave={(numistaKey) => save({ numistaKey })}
          help={
            <>
              Free for 2,000 requests a month, about 150 coins.{' '}
              <a href="https://en.numista.com/api/index.php" target="_blank" rel="noreferrer" className="font-semibold text-copper underline">
                Get a key from Numista
              </a>
            </>
          }
        />
        {settings.numistaKey && (
          <p className="mt-3 text-[15px] text-muted">
            {settings.numistaCallsThisMonth} of {NUMISTA_FREE.toLocaleString()} requests used this month from this computer.
          </p>
        )}
      </Section>
      <Section title="Prices">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-[15px] font-medium">
            Currency
            <select className="field mt-1" value={settings.currency} onChange={(event) => save({ currency: event.target.value as PublicSettings['currency'] }).catch(setError)}>
              {CURRENCIES.map((currency) => (
                <option key={currency}>{currency}</option>
              ))}
            </select>
          </label>
          <label className="block text-[15px] font-medium">
            Average sales over
            <select className="field mt-1" value={settings.months} onChange={(event) => save({ months: Number(event.target.value) }).catch(setError)}>
              {[3, 6, 12, 24, 36].map((months) => (
                <option key={months} value={months}>
                  {months} months
                </option>
              ))}
            </select>
          </label>
        </div>
        {error !== null && (
          <div className="mt-4">
            <ErrorNotice error={error} />
          </div>
        )}
      </Section>
      <Phone />
    </div>
  )
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="card">
      <h2 className="text-lg font-bold">{title}</h2>
      {note && <p className="mt-1 text-[15px] text-muted">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

function Claude({ settings, save }: { settings: PublicSettings; save: (patch: Patch) => Promise<void> }) {
  const [error, setError] = useState<unknown>(null)
  const [wantsKey, setWantsKey] = useState(settings.billing === 'api-key')
  const choose = (billing: PublicSettings['billing']) => {
    setError(null)
    setWantsKey(billing === 'api-key')
    // Without a saved key there is nothing to switch to yet, so only the field opens.
    if (billing === 'plan' || settings.anthropicKey) save({ billing }).catch(setError)
  }
  const option = (billing: PublicSettings['billing'], title: string, text: string) => (
    <label className={`block cursor-pointer rounded-xl border p-4 ${(billing === 'api-key') === wantsKey ? 'border-copper bg-copper-wash' : 'border-line hover:border-muted'}`}>
      <span className="flex items-center gap-2.5 font-semibold">
        <input type="radio" name="billing" checked={(billing === 'api-key') === wantsKey} onChange={() => choose(billing)} className="size-4 accent-(--copper)" />
        {title}
      </span>
      <span className="mt-1 block text-[15px] text-muted">{text}</span>
    </label>
  )
  return (
    <Section title="Claude" note="Claude looks at the photos. Choose what pays for it.">
      <div className="grid gap-3 sm:grid-cols-2">
        {option('plan', 'Your Claude plan', 'Uses the Claude Code login on this computer and counts towards its limits. For your own use only.')}
        {option('api-key', 'API key', 'Billed to the Claude Console account that owns the key.')}
      </div>
      {wantsKey && (
        <div className="mt-4">
          <KeyField
            label="Claude API key"
            saved={settings.anthropicKey}
            onSave={async (anthropicKey) => {
              await save({ anthropicKey })
              if (!anthropicKey) setWantsKey(false)
            }}
            help={
              <a href="https://platform.claude.com/keys/api-keys" target="_blank" rel="noreferrer" className="font-semibold text-copper underline">
                Create a key in the Claude Console
              </a>
            }
          />
          {!settings.anthropicKey && <p className="mt-2 text-[15px] text-muted">Your plan is used until a key is saved.</p>}
        </div>
      )}
      {error !== null && (
        <div className="mt-4">
          <ErrorNotice error={error} />
        </div>
      )}
    </Section>
  )
}

function KeyField({ label, saved, help, onSave }: { label: string; saved: string | null; help: ReactNode; onSave: (key: string | null) => Promise<void> }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const run = async (key: string | null) => {
    setBusy(true)
    setError(null)
    try {
      await onSave(key)
      setValue('')
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (value.trim()) void run(value.trim())
  }
  return (
    <div>
      {saved ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[15px]">
            <span className="font-medium">{label}</span> <span className="text-muted">saved, ends in {saved}</span>
          </p>
          <button type="button" disabled={busy} onClick={() => void run(null)} className="button-plain">
            Remove key
          </button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <label className="block text-[15px] font-medium">
            {label}
            <span className="mt-1 flex gap-3">
              <input type="password" autoComplete="off" spellCheck={false} value={value} onChange={(event) => setValue(event.target.value)} className="field font-normal" />
              <button type="submit" disabled={busy || !value.trim()} className="button-main shrink-0">
                {busy ? 'Checking…' : 'Save key'}
              </button>
            </span>
          </label>
          <p className="mt-2 text-[15px] text-muted">{help}</p>
        </form>
      )}
      {error !== null && (
        <div className="mt-3">
          <ErrorNotice error={error} />
        </div>
      )}
    </div>
  )
}

function Phone() {
  const [access, setAccess] = useState<PhoneAccess | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    api.phone().then(setAccess, setError)
  }, [])
  const run = async (action: () => Promise<PhoneAccess | null>) => {
    setBusy(true)
    setError(null)
    try {
      setAccess(await action())
    } catch (caught) {
      setError(caught)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section title="Take photos with your phone" note="Opens Obverse on a phone in the same Wi-Fi network, so photos go straight from its camera to this computer.">
      {access ? (
        <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(access.qr)}`} alt="Code to scan with your phone" className="size-44 rounded-lg bg-white" />
          <div className="text-[15px]">
            <p>Scan this with your phone’s camera. Anyone who scans it can use Obverse and see your collection, so show it only to yourself.</p>
            <p className="mt-2 text-muted">It turns off by itself after 2 hours.</p>
            <button type="button" disabled={busy} onClick={() => run(api.stopPhone)} className="button-plain mt-4">
              Turn off
            </button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => run(api.startPhone)} className="button-main">
          Connect a phone
        </button>
      )}
      {error !== null && (
        <div className="mt-4">
          <ErrorNotice error={error} />
        </div>
      )}
    </Section>
  )
}
