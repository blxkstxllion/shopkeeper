import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { FeedbackForm } from './FeedbackForm'
import * as feedbackApi from '@/api/feedback'

vi.mock('@/api/feedback', () => ({
  submitFeedback: vi.fn(),
}))

function renderForm() {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <FeedbackForm />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('FeedbackForm', () => {
  it('disables Send until a message is entered', async () => {
    renderForm()
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()

    await userEvent.type(screen.getByLabelText("What's going on?"), 'The receipt button is broken')
    expect(screen.getByRole('button', { name: 'Send' })).not.toBeDisabled()
  })

  it('defaults to Bug and submits the selected type, trimmed message, and optional contact email', async () => {
    vi.mocked(feedbackApi.submitFeedback).mockResolvedValue('sent')
    renderForm()

    await userEvent.click(screen.getByRole('button', { name: 'Suggest something' }))
    await userEvent.type(screen.getByLabelText("What's going on?"), '  Add a dark mode  ')
    await userEvent.type(screen.getByLabelText('Your email (optional)'), 'me@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(feedbackApi.submitFeedback).toHaveBeenCalledWith('Suggestion', 'Add a dark mode', 'me@example.com')
    expect(await screen.findByText("Thanks - we've got it.")).toBeInTheDocument()
  })

  it('shows a different message when offline saves the report for later instead of sending it', async () => {
    vi.mocked(feedbackApi.submitFeedback).mockResolvedValue('queued')
    renderForm()

    await userEvent.type(screen.getByLabelText("What's going on?"), 'Something broke')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(
      await screen.findByText("Saved - no internet right now, but we'll send it the moment you're back online."),
    ).toBeInTheDocument()
  })

  it('shows a fallback error message when submission fails', async () => {
    vi.mocked(feedbackApi.submitFeedback).mockRejectedValue(new Error('network down'))
    renderForm()

    await userEvent.type(screen.getByLabelText("What's going on?"), 'Something broke')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(await screen.findByText('Unable to send that right now. Please try again.')).toBeInTheDocument()
  })
})
