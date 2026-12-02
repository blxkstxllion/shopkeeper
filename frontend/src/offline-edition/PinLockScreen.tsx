import { useState } from 'react'
import { Logo } from '@/components/ui/Logo'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { DigitCodeInput } from '@/components/ui/DigitCodeInput'
import { Alert } from '@/components/ui/Alert'
import { ApiError } from '@/lib/api-client'
import { useLocalAuth } from './LocalAuthContext'

export function PinLockScreen() {
  const { storeName, unlock } = useLocalAuth()
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isChecking, setIsChecking] = useState(false)

  // Deliberately NOT auto-submitted on the 4th digit - testing surfaced that typing a PIN
  // and having it silently submit itself (no chance to notice and fix a typo before it's
  // checked) reads as broken, not convenient. An explicit submit (the button, or Enter) is
  // what "entering a PIN" means to someone who isn't used to a phone lock screen's pattern.
  async function handleSubmit() {
    if (pin.length !== 4 || isChecking) return

    setIsChecking(true)
    setError(null)

    try {
      const ok = await unlock(pin)
      if (!ok) {
        setError('Incorrect PIN. Try again.')
        setPin('')
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.')
      setPin('')
    } finally {
      setIsChecking(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 dark:bg-slate-950">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-2 text-center">
          <Logo className="h-11 w-11" />
          <p className="text-lg font-semibold text-slate-900 dark:text-slate-100">{storeName ?? 'My Shopkeeper'}</p>
          <p className="text-sm text-slate-500 dark:text-slate-400">Enter your PIN to continue</p>
        </div>

        <Card className="p-6">
          <form
            className="flex flex-col items-center gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void handleSubmit()
            }}
          >
            {error && <Alert tone="error">{error}</Alert>}
            <DigitCodeInput length={4} value={pin} onChange={setPin} error={Boolean(error)} autoFocus />
            <Button type="submit" className="w-full" disabled={pin.length !== 4} isLoading={isChecking}>
              Unlock
            </Button>
          </form>
        </Card>
      </div>
    </div>
  )
}
