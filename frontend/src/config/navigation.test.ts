import { describe, it, expect, beforeEach, vi } from 'vitest'

async function loadNavItems() {
  vi.resetModules()
  const { navItems } = await import('./navigation')
  return navItems
}

describe('navItems', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
  })

  it('includes Audit Logs, Employees, and Branches for the SaaS edition', async () => {
    vi.stubEnv('VITE_EDITION', '')
    const items = await loadNavItems()
    expect(items.map((i) => i.to)).toEqual(
      expect.arrayContaining(['/app/audit-logs', '/app/employees', '/app/branches']),
    )
  })

  it('includes Audit Logs but drops Employees/Branches for desktop Offline Edition - its sidecar is the real backend, so audit logs are genuinely populated there', async () => {
    vi.stubEnv('VITE_EDITION', 'offline')
    const items = await loadNavItems()
    const paths = items.map((i) => i.to)
    expect(paths).toContain('/app/audit-logs')
    expect(paths).not.toContain('/app/employees')
    expect(paths).not.toContain('/app/branches')
  })

  it('drops Audit Logs (and Employees/Branches) for the Android edition - no write side exists for it there', async () => {
    vi.stubEnv('VITE_EDITION', 'android')
    const items = await loadNavItems()
    const paths = items.map((i) => i.to)
    expect(paths).not.toContain('/app/audit-logs')
    expect(paths).not.toContain('/app/employees')
    expect(paths).not.toContain('/app/branches')
  })
})
