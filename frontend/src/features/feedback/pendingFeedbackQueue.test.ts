import { describe, it, expect, beforeEach } from 'vitest'
import { savePendingFeedback, listPendingFeedback, removePendingFeedback } from './pendingFeedbackQueue'

beforeEach(() => {
  localStorage.clear()
})

describe('pendingFeedbackQueue', () => {
  it('round-trips a saved entry with a generated id and timestamp', async () => {
    await savePendingFeedback({
      type: 'Bug',
      message: 'Crashes on save',
      contactEmail: null,
      source: 'offline',
      appVersion: '1.0.0',
    })

    const all = await listPendingFeedback()
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ type: 'Bug', message: 'Crashes on save', appVersion: '1.0.0' })
    expect(all[0].id).toEqual(expect.any(String))
    expect(all[0].queuedAt).toEqual(expect.any(String))
  })

  it('preserves queue order across multiple saves', async () => {
    await savePendingFeedback({
      type: 'Bug',
      message: 'first',
      contactEmail: null,
      source: 'offline',
      appVersion: null,
    })
    await savePendingFeedback({
      type: 'Suggestion',
      message: 'second',
      contactEmail: null,
      source: 'offline',
      appVersion: null,
    })

    const all = await listPendingFeedback()
    expect(all.map((e) => e.message)).toEqual(['first', 'second'])
  })

  it('removes only the targeted entry', async () => {
    await savePendingFeedback({
      type: 'Bug',
      message: 'keep me',
      contactEmail: null,
      source: 'offline',
      appVersion: null,
    })
    await savePendingFeedback({
      type: 'Bug',
      message: 'remove me',
      contactEmail: null,
      source: 'offline',
      appVersion: null,
    })
    const [, toRemove] = await listPendingFeedback()

    await removePendingFeedback(toRemove.id)

    const remaining = await listPendingFeedback()
    expect(remaining).toHaveLength(1)
    expect(remaining[0].message).toBe('keep me')
  })
})
