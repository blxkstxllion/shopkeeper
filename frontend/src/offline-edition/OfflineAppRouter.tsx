import { useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from '@/layouts/AppLayout'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { PosPage } from '@/features/pos/PosPage'
import { InventoryPage } from '@/features/inventory/InventoryPage'
import { SalesHistoryPage } from '@/features/sales/SalesHistoryPage'
import { ExpensesPage } from '@/features/expenses/ExpensesPage'
import { ReportsPage } from '@/features/reports/ReportsPage'
import { BranchesPage } from '@/features/branches/BranchesPage'
import { SuppliersPage } from '@/features/suppliers/SuppliersPage'
import { CustomersPage } from '@/features/customers/CustomersPage'
import { EmployeesPage } from '@/features/employees/EmployeesPage'
import { AuditLogsPage } from '@/features/audit-logs/AuditLogsPage'
import { SmartCalculatorPage } from './SmartCalculatorPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { AboutPage } from '@/features/about/AboutPage'
import { OfflineSyncProvider } from '@/offline/OfflineSyncContext'
import { RequirePermission } from '@/routes/guards'
import { useLocalAuth } from './LocalAuthContext'
import { OfflineAuthBridge } from './OfflineAuthBridge'
import { SplashScreen } from './SplashScreen'
import { SetupWizardPage } from './SetupWizardPage'
import { PinLockScreen } from './PinLockScreen'
import { ReminderToastWatcher } from './ReminderToastWatcher'
import { isAndroidEdition } from '@/offline-android/runtime/isAndroidEdition'

/**
 * No login, no JWT, no /register|/forgot-password|/reset-password|/accept-invite|/join|
 * /verify-email|/select-business|/onboarding. /app/ai renders SmartCalculatorPage here, not
 * the SaaS build's AdvisorPage - tester feedback was that "AI Advisor" branding is misleading
 * when no Anthropic key is ever configured in this edition. The same route/permission is kept
 * (just a different component), and SmartCalculatorPage reuses the exact same deterministic
 * "quick questions" data underneath, it just drops the chat-style framing and adds standalone
 * calculators. Employees/Audit Logs/Branches stay routable too (just dropped from nav, see
 * config/navigation.ts) since there's nothing unsafe about reaching them, just nothing useful
 * to do there with a single owner, no team, and one branch.
 */
/** 15-minute poll for due personal reminders / the daily restock nudge - the TS/client-
 * side analog of OfflineReminderRunner.cs's BackgroundService loop, which has nothing to
 * run inside a WebView (there's no hosted-service concept here). Desktop's real sidecar
 * process still runs the actual OfflineReminderRunner, so this only applies to Android.
 * The `import.meta.env.VITE_EDITION === 'android'` check is written inline at the
 * dynamic-import call site - exactly like api-client.ts's localApiToken import -
 * because Vite's env-var replacement only lets Rollup dead-code-eliminate the import
 * when the literal comparison is in the same expression; routing it through an
 * imported boolean constant (as a first attempt here did) left the ~900KB WASM-SQLite
 * chunk reachable - and therefore still emitted - in the SaaS/desktop build output,
 * caught by directly inspecting `npm run build`'s dist/assets rather than assuming the
 * indirection was equivalent. Runs unconditionally (not gated on auth phase) - matching
 * the real BackgroundService, which keeps ticking whether the PIN screen is showing or
 * not. */
function useAndroidReminderRunner() {
  useEffect(() => {
    if (import.meta.env.VITE_EDITION !== 'android') return

    let cancelled = false
    let intervalId: ReturnType<typeof setInterval> | undefined

    void (async () => {
      const { runDueReminders } = await import('@/offline-android/runtime/reminderRunner')
      if (cancelled) return
      void runDueReminders()
      intervalId = setInterval(() => void runDueReminders(), 15 * 60 * 1000)
    })()

    return () => {
      cancelled = true
      if (intervalId) clearInterval(intervalId)
    }
  }, [])
}

export function OfflineAppRouter() {
  const { phase } = useLocalAuth()
  useAndroidReminderRunner()

  if (phase === 'starting' || phase === 'backend-unreachable') return <SplashScreen />
  if (phase === 'needs-setup') return <SetupWizardPage />
  if (phase === 'locked') return <PinLockScreen />

  return (
    <OfflineAuthBridge>
      {/* Nested here, not in App.tsx's OfflineAppTree - useSyncQueue (which this runs) calls
          useAuth() directly, so it can only mount once OfflineAuthBridge above has actually
          provided a real AuthContextValue. Still required even though nothing is ever queued:
          AppLayout's (reused unmodified) TopNav renders OfflineStatusIndicator, which also
          calls useOfflineSync() unconditionally. */}
      <OfflineSyncProvider>
        {/* Desktop-only counterpart to useAndroidReminderRunner above: it calls
            @tauri-apps/plugin-notification's isPermissionGranted(), which reads
            window.Notification.permission - present in desktop's WebView2 but not
            implemented at all in Android's WebView, where it throws an uncaught
            TypeError on every mount. Android already gets its reminders delivered via
            the native path useAndroidReminderRunner starts instead. */}
        {!isAndroidEdition && <ReminderToastWatcher />}
        <Routes>
          <Route path="/" element={<Navigate to="/app" replace />} />
          <Route element={<AppLayout />}>
            <Route path="/app" element={<DashboardPage />} />
            <Route path="/app/sell" element={<PosPage />} />
            <Route path="/app/sales" element={<SalesHistoryPage />} />
            <Route path="/app/inventory" element={<InventoryPage />} />
            <Route
              path="/app/ai"
              element={
                <RequirePermission permission="ai_consultant:use">
                  <SmartCalculatorPage />
                </RequirePermission>
              }
            />
            <Route path="/app/branches" element={<BranchesPage />} />
            <Route path="/app/employees" element={<EmployeesPage />} />
            <Route path="/app/suppliers" element={<SuppliersPage />} />
            <Route path="/app/customers" element={<CustomersPage />} />
            <Route path="/app/expenses" element={<ExpensesPage />} />
            <Route path="/app/reports" element={<ReportsPage />} />
            <Route path="/app/audit-logs" element={<AuditLogsPage />} />
            <Route path="/app/settings" element={<SettingsPage />} />
            <Route path="/app/about" element={<AboutPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </OfflineSyncProvider>
    </OfflineAuthBridge>
  )
}
