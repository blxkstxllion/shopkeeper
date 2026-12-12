import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SmartCalculatorPage } from './SmartCalculatorPage'
import * as advisorApi from '@/api/advisor'

vi.mock('@/api/advisor')

function renderPage() {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <SmartCalculatorPage />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(advisorApi.getAdvisorQuestions).mockResolvedValue([])
})

describe('SmartCalculatorPage - plain calculator', () => {
  it('computes a simple addition', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: '2' }))
    await userEvent.click(screen.getByRole('button', { name: '+' }))
    await userEvent.click(screen.getByRole('button', { name: '3' }))
    await userEvent.click(screen.getByRole('button', { name: '=' }))

    expect(screen.getByTestId('calculator-display')).toHaveTextContent('5')
  })

  it('chains operations left-to-right (2 + 3 + 4 = 9)', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: '2' }))
    await userEvent.click(screen.getByRole('button', { name: '+' }))
    await userEvent.click(screen.getByRole('button', { name: '3' }))
    await userEvent.click(screen.getByRole('button', { name: '+' }))
    await userEvent.click(screen.getByRole('button', { name: '4' }))
    await userEvent.click(screen.getByRole('button', { name: '=' }))

    expect(screen.getByTestId('calculator-display')).toHaveTextContent('9')
  })

  it('switching the operator before entering the next digit does not compute early', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: '5' }))
    await userEvent.click(screen.getByRole('button', { name: '+' }))
    await userEvent.click(screen.getByRole('button', { name: '−' }))
    await userEvent.click(screen.getByRole('button', { name: '2' }))
    await userEvent.click(screen.getByRole('button', { name: '=' }))

    // Had the "+" press already folded a computation, this would be wrong - it must behave
    // as if only "-" was ever pressed: 5 - 2 = 3.
    expect(screen.getByTestId('calculator-display')).toHaveTextContent('3')
  })

  it('C clears the display and any pending operation', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: '7' }))
    await userEvent.click(screen.getByRole('button', { name: '+' }))
    await userEvent.click(screen.getByRole('button', { name: 'C' }))

    expect(screen.getByTestId('calculator-display')).toHaveTextContent('0')

    await userEvent.click(screen.getByRole('button', { name: '9' }))
    expect(screen.getByTestId('calculator-display')).toHaveTextContent('9')
  })

  it('division by zero shows NaN rather than throwing', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: '8' }))
    await userEvent.click(screen.getByRole('button', { name: '÷' }))
    await userEvent.click(screen.getByRole('button', { name: '0' }))
    await userEvent.click(screen.getByRole('button', { name: '=' }))

    expect(screen.getByTestId('calculator-display')).toHaveTextContent('NaN')
  })
})

describe('SmartCalculatorPage - margin & markup calculator', () => {
  it('shows a statement-form result, not a bare number', async () => {
    renderPage()
    await userEvent.type(screen.getByLabelText('Cost price'), '20')
    await userEvent.type(screen.getByLabelText('Selling price'), '28')

    expect(
      await screen.findByText(
        /At a cost of .*20\.00.*and a selling price of .*28\.00.*you make .*8\.00.*profit per unit/,
      ),
    ).toBeInTheDocument()
  })

  it('shows no error while the form is still incomplete', async () => {
    renderPage()
    await userEvent.type(screen.getByLabelText('Cost price'), '20')

    expect(screen.queryByText(/must be a valid number/)).not.toBeInTheDocument()
  })

  it('shows a specific error for a negative input instead of staying silent', async () => {
    renderPage()
    await userEvent.type(screen.getByLabelText('Cost price'), '-5')
    await userEvent.type(screen.getByLabelText('Selling price'), '28')

    expect(await screen.findByText('Cost price must be a valid number, 0 or higher.')).toBeInTheDocument()
  })

  it('shows a specific error when the selling price is exactly 0', async () => {
    renderPage()
    await userEvent.type(screen.getByLabelText('Cost price'), '20')
    await userEvent.type(screen.getByLabelText('Selling price'), '0')

    expect(await screen.findByText('Selling price must be greater than 0 to calculate a margin.')).toBeInTheDocument()
  })
})
