import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Store,
  Percent,
  ShieldCheck,
  Users,
  Bell,
  CreditCard,
  MessageSquareText,
  Printer,
  type LucideIcon,
} from 'lucide-react'
import { BusinessProfileSection } from './BusinessProfileSection'
import { TaxSettingsSection } from './TaxSettingsSection'
import { TwoFactorSection } from './TwoFactorSection'
import { SessionsSection } from './SessionsSection'
import { PlanBillingSection } from './PlanBillingSection'
import { RolesSection } from './RolesSection'
import { NotificationPreferencesSection } from './NotificationPreferencesSection'
import { ReceiptPrinterSection } from './ReceiptPrinterSection'
import { PersonalRemindersSection } from '@/offline-edition/PersonalRemindersSection'
import { FeedbackForm } from '@/features/feedback/FeedbackForm'
import { isAndroidEdition, isLocalEdition } from '@/offline-android/runtime/isAndroidEdition'

type SectionId = 'business' | 'tax' | 'roles' | 'notifications' | 'security' | 'subscription' | 'feedback' | 'printer'

interface SectionConfig {
  id: SectionId
  label: string
  icon: LucideIcon
}

const ALL_SECTIONS: SectionConfig[] = [
  { id: 'business', label: 'Business', icon: Store },
  { id: 'tax', label: 'Tax & currency', icon: Percent },
  { id: 'roles', label: 'Roles & permissions', icon: Users },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'subscription', label: 'Subscription', icon: CreditCard },
  // Not excluded for the Offline Edition below - unlike every other section here, feedback is
  // the one thing that edition's users need *more*, not less, since there's no account/support
  // channel of any kind otherwise reachable from the app.
  { id: 'feedback', label: 'Feedback', icon: MessageSquareText },
  // Desktop Offline Edition keeps window.print() (a real OS print dialog exists there) - this is
  // Android-only, where window.print() does nothing at all, hence the separate filter below
  // rather than folding 'printer' into OFFLINE_EXCLUDED_SECTIONS (which is keyed on "not a local
  // edition", not "specifically Android").
  { id: 'printer', label: 'Receipt printer', icon: Printer },
]

// Roles (no multi-user accounts to assign them to), Security (2FA/sessions are login constructs -
// there's no password or refresh-token session in either local edition, just a PIN), and
// Subscription (no Paystack billing, no plan to change) are all meaningless with no login
// system at all.
const OFFLINE_EXCLUDED_SECTIONS = new Set<SectionId>(['roles', 'security', 'subscription'])
const SECTIONS: SectionConfig[] = (
  isLocalEdition ? ALL_SECTIONS.filter((s) => !OFFLINE_EXCLUDED_SECTIONS.has(s.id)) : ALL_SECTIONS
).filter((s) => s.id !== 'printer' || isAndroidEdition)

export function SettingsPage() {
  const [searchParams] = useSearchParams()
  const requestedSection = searchParams.get('section')
  const initialSection = SECTIONS.some((s) => s.id === requestedSection) ? (requestedSection as SectionId) : 'business'
  const [activeId, setActiveId] = useState<SectionId>(initialSection)

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Settings</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage your business, security, and account preferences.
        </p>
      </div>

      <div className="flex flex-col gap-6 md:flex-row">
        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex shrink-0 gap-1 overflow-x-auto md:w-52 md:flex-col md:overflow-visible"
        >
          {SECTIONS.map((section) => (
            <button
              key={section.id}
              type="button"
              role="tab"
              id={`settings-tab-${section.id}`}
              aria-selected={section.id === activeId}
              aria-controls="settings-tabpanel"
              onClick={() => setActiveId(section.id)}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                section.id === activeId
                  ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <section.icon className="h-4 w-4 shrink-0" />
              {section.label}
            </button>
          ))}
        </div>

        <div
          role="tabpanel"
          id="settings-tabpanel"
          aria-labelledby={`settings-tab-${activeId}`}
          tabIndex={0}
          className="min-w-0 flex-1"
        >
          {activeId === 'business' ? (
            <BusinessProfileSection />
          ) : activeId === 'tax' ? (
            <TaxSettingsSection />
          ) : activeId === 'security' ? (
            <div className="flex flex-col gap-4">
              <TwoFactorSection />
              <SessionsSection />
            </div>
          ) : activeId === 'subscription' ? (
            <PlanBillingSection />
          ) : activeId === 'roles' ? (
            <RolesSection />
          ) : activeId === 'notifications' ? (
            <div className="flex flex-col gap-4">
              <NotificationPreferencesSection />
              {isLocalEdition && <PersonalRemindersSection />}
            </div>
          ) : activeId === 'feedback' ? (
            <FeedbackForm />
          ) : activeId === 'printer' ? (
            <ReceiptPrinterSection />
          ) : null}
        </div>
      </div>
    </div>
  )
}
