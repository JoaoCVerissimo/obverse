import { useState } from 'react'
import type { CoinReport } from '../shared/types.ts'
import { CoinPage } from './pages/CoinPage.tsx'
import { ExaminePage } from './pages/ExaminePage.tsx'
import { HomePage } from './pages/HomePage.tsx'
import { SettingsPage } from './pages/SettingsPage.tsx'
import { Link, usePath } from './router.tsx'

export function App() {
  const path = usePath()
  // A report that was just made is shown as is, so its prices are not fetched twice.
  const [fresh, setFresh] = useState<CoinReport | null>(null)
  const [, section, id] = path.split('/')

  return (
    <div className="mx-auto max-w-5xl px-4 pb-20 sm:px-6">
      <header className="flex items-center justify-between py-5">
        <Link href="/" className="flex min-h-11 items-center gap-2.5 text-lg font-bold" style={{ fontStretch: '118%' }}>
          <img src="/favicon.svg" alt="" className="size-7" />
          Obverse
        </Link>
        <Link href="/settings" className="flex min-h-11 items-center px-2 text-[15px] font-medium text-muted hover:text-ink">
          Settings
        </Link>
      </header>
      <main>
        {section === 'examine' && id ? (
          <ExaminePage key={id} jobId={id} onReport={setFresh} />
        ) : section === 'coins' && id ? (
          <CoinPage key={id} coinId={id} fresh={fresh?.coin.id === id ? fresh : null} onReport={setFresh} />
        ) : section === 'settings' ? (
          <SettingsPage />
        ) : (
          <HomePage />
        )}
      </main>
    </div>
  )
}
