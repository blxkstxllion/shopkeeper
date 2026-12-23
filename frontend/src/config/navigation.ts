import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  Building2,
  Users,
  Truck,
  UserCircle,
  BarChart3,
  Receipt,
  Settings,
  Sparkles,
  Calculator,
  History,
  type LucideIcon,
} from 'lucide-react'
import { isAndroidEdition, isLocalEdition } from '@/offline-android/runtime/isAndroidEdition'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  /** Shown in the mobile bottom nav (max 5 items incl. "More"). */
  mobilePriority?: boolean
  /** data-tour hook for the guided first-time tour (see features/tour) - only set on the items the tour spotlights. */
  tourId?: string
}

const allNavItems: NavItem[] = [
  { label: 'Dashboard', to: '/app', icon: LayoutDashboard, mobilePriority: true, tourId: 'nav-dashboard' },
  { label: 'Sell', to: '/app/sell', icon: ShoppingCart, mobilePriority: true, tourId: 'nav-sell' },
  { label: 'Sales', to: '/app/sales', icon: Receipt },
  { label: 'Inventory', to: '/app/inventory', icon: Package, mobilePriority: true, tourId: 'nav-inventory' },
  { label: 'AI Advisor', to: '/app/ai', icon: Sparkles, mobilePriority: true, tourId: 'nav-ai' },
  { label: 'Branches', to: '/app/branches', icon: Building2 },
  { label: 'Employees', to: '/app/employees', icon: Users },
  { label: 'Suppliers', to: '/app/suppliers', icon: Truck },
  { label: 'Customers', to: '/app/customers', icon: UserCircle },
  { label: 'Expenses', to: '/app/expenses', icon: Receipt },
  { label: 'Reports', to: '/app/reports', icon: BarChart3, tourId: 'nav-reports' },
  { label: 'Audit Logs', to: '/app/audit-logs', icon: History },
  { label: 'Settings', to: '/app/settings', icon: Settings },
]

// /app/ai stays routable, just relabeled and re-iconed below - no Anthropic key is ever
// configured in this edition, so OfflineAppRouter renders SmartCalculatorPage there instead of
// AdvisorPage ("AI Advisor" read as misleading per tester feedback when there's no real AI
// behind it). Employees is dropped: no multi-user accounts means the invite/join-code flow is
// simply unreachable. Branches is dropped too: this edition is explicitly single-shop/
// single-branch (CompleteLocalSetupCommand creates exactly one "Main" branch and never offers
// to add more) - showing a Branches page that lets someone try to add a second one is actively
// misleading, not just unused, since PlanLimitService now rejects it anyway (see IEditionInfo).
// Filtered/relabeled here, once, so Sidebar/MobileBottomNav (which just render whatever this
// exports) need zero edition-awareness of their own.
const offlineExcludedPaths = new Set(['/app/employees', '/app/branches'])

// Desktop Offline Edition's local sidecar is the real backend (same MediatR pipeline, same
// AuditLoggingBehavior - see tauri.offline.conf.json's "offline-sidecar" feature), so its audit
// logs are genuinely populated. Android has no sidecar at all - its API layer is a from-scratch
// WASM SQLite reimplementation that was deliberately never given a write side for this (see
// offline-android/api/auditLogs.ts's doc comment: zero accountability value with one user on one
// device), so the page would only ever show a permanently-empty state there. Android-only, not
// folded into offlineExcludedPaths above, since that set hides things for both local editions.
const androidExcludedPaths = new Set(['/app/audit-logs'])

export const navItems: NavItem[] = allNavItems
  .filter((item) => !isLocalEdition || !offlineExcludedPaths.has(item.to))
  .filter((item) => !isAndroidEdition || !androidExcludedPaths.has(item.to))
  .map((item) => (isLocalEdition && item.to === '/app/ai' ? { ...item, label: 'Calculator', icon: Calculator } : item))
