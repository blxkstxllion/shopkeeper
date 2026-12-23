import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PersonalRemindersSection } from './PersonalRemindersSection'
import * as remindersApi from '@/offline-edition/api'

// Explicit factory, not the bare automock form - automocking still imports the real module to
// introspect its shape, which runs api.ts's top-level `import.meta.env.VITE_API_BASE_URL.replace`
// and throws under the test environment, where that env var is never set. Mocked by the same
// absolute specifier the component now imports (see PersonalRemindersSection.tsx's own comment
// on why the relative './api' form must never be used) - vi.mock intercepts by specifier, so
// this must match exactly.
vi.mock('@/offline-edition/api', () => ({
  getPersonalReminders: vi.fn(),
  createPersonalReminder: vi.fn(),
  deletePersonalReminder: vi.fn(),
}))

function renderSection() {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <PersonalRemindersSection />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(remindersApi.getPersonalReminders).mockResolvedValue([])
})

describe('PersonalRemindersSection', () => {
  it('disables "Add reminder" until both a message and a due time are entered', async () => {
    renderSection()

    const addButton = await screen.findByRole('button', { name: 'Add reminder' })
    expect(addButton).toBeDisabled()

    await userEvent.type(screen.getByLabelText('Reminder'), 'Restock sugar')
    expect(addButton).toBeDisabled()

    // userEvent can't type into datetime-local inputs, so set the value via fireEvent instead.
    const dueInput = screen.getByLabelText('When')
    fireEvent.change(dueInput, { target: { value: '2099-01-01T10:00' } })

    expect(addButton).not.toBeDisabled()
  })

  it('rejects a due time in the past before calling the API', async () => {
    renderSection()

    await userEvent.type(screen.getByLabelText('Reminder'), 'Restock sugar')
    fireEvent.change(screen.getByLabelText('When'), { target: { value: '2000-01-01T10:00' } })

    await userEvent.click(screen.getByRole('button', { name: 'Add reminder' }))

    expect(await screen.findByText('Pick a time in the future.')).toBeInTheDocument()
    expect(remindersApi.createPersonalReminder).not.toHaveBeenCalled()
  })

  it('lists existing reminders, separating upcoming from already-sent ones', async () => {
    vi.mocked(remindersApi.getPersonalReminders).mockResolvedValue([
      { id: '1', message: 'Future reminder', dueAt: '2099-01-01T10:00:00Z', triggered: false },
      { id: '2', message: 'Past reminder', dueAt: '2000-01-01T10:00:00Z', triggered: true },
    ])

    renderSection()

    expect(await screen.findByText('Future reminder')).toBeInTheDocument()
    expect(screen.getByText('Past reminder')).toBeInTheDocument()
    expect(screen.getByText('Upcoming')).toBeInTheDocument()
    expect(screen.getByText('Already sent')).toBeInTheDocument()
  })
})
