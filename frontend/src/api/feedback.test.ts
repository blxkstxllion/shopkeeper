import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import axios from 'axios'
import { submitFeedback, flushPendingFeedback } from './feedback'
import { apiClient, ApiError } from '@/lib/api-client'
import { listPendingFeedback } from '@/features/feedback/pendingFeedbackQueue'

vi.mock('@/lib/api-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api-client')>('@/lib/api-client')
  return { ...actual, apiClient: { post: vi.fn() } }
})

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('submitFeedback', () => {
  it('sends through apiClient and reports "sent" when the request reaches the server', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({})

    const result = await submitFeedback('Bug', 'It crashed')

    expect(result).toBe('sent')
    expect(apiClient.post).toHaveBeenCalledWith(
      '/feedback',
      expect.objectContaining({ type: 'Bug', message: 'It crashed', source: 'saas' }),
    )
    expect(await listPendingFeedback()).toEqual([])
  })

  it('saves the report and reports "queued" instead of throwing when the request never reaches the server', async () => {
    vi.mocked(apiClient.post).mockRejectedValue(new ApiError({ title: 'Unable to reach the server.', status: 0 }))

    const result = await submitFeedback('Suggestion', 'Add dark mode', 'me@example.com')

    expect(result).toBe('queued')
    const pending = await listPendingFeedback()
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ type: 'Suggestion', message: 'Add dark mode', contactEmail: 'me@example.com' })
  })

  it('still throws for a real server rejection instead of silently queuing it', async () => {
    vi.mocked(apiClient.post).mockRejectedValue(new ApiError({ title: 'Message is too long.', status: 400 }))

    await expect(submitFeedback('Bug', 'x'.repeat(5000))).rejects.toThrow('Message is too long.')
    expect(await listPendingFeedback()).toEqual([])
  })

  it('posts to VITE_FEEDBACK_API_URL directly via axios when it is set, bypassing apiClient', async () => {
    vi.stubEnv('VITE_FEEDBACK_API_URL', 'https://app.example.com/api/feedback')
    const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({})

    const result = await submitFeedback('Bug', 'Offline edition bug report')

    expect(result).toBe('sent')
    expect(postSpy).toHaveBeenCalledWith(
      'https://app.example.com/api/feedback',
      expect.objectContaining({ message: 'Offline edition bug report' }),
    )
    expect(apiClient.post).not.toHaveBeenCalled()
  })
})

describe('flushPendingFeedback', () => {
  it('resends every queued report and clears the queue once each one succeeds', async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(new ApiError({ title: 'offline', status: 0 }))
    await submitFeedback('Bug', 'first report')
    expect(await listPendingFeedback()).toHaveLength(1)

    vi.mocked(apiClient.post).mockResolvedValue({})
    await flushPendingFeedback()

    expect(await listPendingFeedback()).toEqual([])
    expect(apiClient.post).toHaveBeenLastCalledWith('/feedback', expect.objectContaining({ message: 'first report' }))
  })

  it('stops at the first still-unreachable entry instead of dropping it', async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(new ApiError({ title: 'offline', status: 0 }))
    await submitFeedback('Bug', 'queued while offline')

    vi.mocked(apiClient.post).mockRejectedValue(new ApiError({ title: 'still offline', status: 0 }))
    await flushPendingFeedback()

    expect(await listPendingFeedback()).toHaveLength(1)
  })
})
