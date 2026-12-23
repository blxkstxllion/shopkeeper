import { describe, it, expect } from 'vitest'
import { toCents, fromCents, roundCents } from './money'

describe('money', () => {
  describe('toCents', () => {
    it('parses a plain decimal', () => {
      expect(toCents('19.99')).toBe(1999)
    })

    it('parses a whole number with no fractional part', () => {
      expect(toCents('20')).toBe(2000)
    })

    it('pads a single fractional digit', () => {
      expect(toCents('5.5')).toBe(550)
    })

    it('parses zero', () => {
      expect(toCents('0')).toBe(0)
      expect(toCents('0.00')).toBe(0)
    })

    it('parses a negative amount', () => {
      expect(toCents('-12.50')).toBe(-1250)
    })

    it('throws on malformed input rather than silently truncating', () => {
      expect(() => toCents('not a number')).toThrow()
      expect(() => toCents('19.999')).toThrow()
      expect(() => toCents('')).toThrow()
    })
  })

  describe('fromCents', () => {
    it('formats to exactly 2 decimal places', () => {
      expect(fromCents(1999)).toBe('19.99')
      expect(fromCents(2000)).toBe('20.00')
      expect(fromCents(5)).toBe('0.05')
    })

    it('formats a negative amount', () => {
      expect(fromCents(-1250)).toBe('-12.50')
    })

    it('round-trips through toCents', () => {
      for (const value of ['19.99', '0.01', '1000.00', '-5.50']) {
        expect(fromCents(toCents(value))).toBe(value)
      }
    })

    it('throws on a non-integer input', () => {
      expect(() => fromCents(19.5)).toThrow()
    })
  })

  describe('roundCents', () => {
    it('rounds to the nearest integer cent', () => {
      expect(roundCents(19.4)).toBe(19)
      expect(roundCents(19.5)).toBe(20)
      expect(roundCents(-19.5)).toBe(-19)
    })
  })
})
