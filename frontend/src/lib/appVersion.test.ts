import { describe, it, expect } from 'vitest'
import { getAppVersion } from './appVersion'

describe('getAppVersion', () => {
  it('resolves to null outside a Tauri webview (the SaaS web app has no single installed version)', async () => {
    // jsdom has no Tauri IPC bridge, so isTauri() is false here the same way it is in the
    // real SaaS web build - no mocking needed to exercise that path.
    expect(await getAppVersion()).toBeNull()
  })
})
