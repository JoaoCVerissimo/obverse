import { describe, expect, it } from 'vitest'
import { amountAppears, traced, validDate } from '../server/claude/webPrices.ts'

describe('amountAppears', () => {
  it.each([
    [1234.5, 'Sold for €1.234,50 today'],
    [1234.5, 'Realized $1,234.50'],
    [1200, 'Zuschlag: 1’200 CHF'],
    [1200, 'Prix : 1 200 €'],
    [12.5, 'vendu 12,50 €'],
    [15, 'TTB 12 15 20 SUP'],
    [9, 'prix 9 €'],
  ])('finds %d in "%s"', (amount, text) => expect(amountAppears(amount, text)).toBe(true))

  it.each([
    [125, 'Sold for €12.50'],
    [60, 'Coin from 1960'],
    [12, 'lot 312'],
  ])('does not find %d in "%s"', (amount, text) => expect(amountAppears(amount, text)).toBe(false))
})

describe('traced', () => {
  const seen = ['https://www.example.com/lot/77?ref=x\n5 francs 1960 sold for 14,50 €']
  it('accepts a price whose link and amount were both seen', () => {
    expect(traced({ url: 'https://example.com/lot/77', amount: 14.5 }, seen)).toBe(true)
  })
  it('rejects an invented link, an invented amount and a link that is not a web page', () => {
    expect(traced({ url: 'https://example.com/lot/78', amount: 14.5 }, seen)).toBe(false)
    expect(traced({ url: 'https://example.com/lot/77', amount: 25 }, seen)).toBe(false)
    expect(traced({ url: 'javascript:alert(14.5)', amount: 14.5 }, ['javascript:alert(14.5) 14,50 €'])).toBe(false)
    expect(traced({ url: 'not a link', amount: 14.5 }, seen)).toBe(false)
  })
})

describe('traced, page by page', () => {
  const pages = ['https://example.com/lot/77 5 francs 1960', 'https://example.com/lot/90\n1000 réis 1898 vendido 85 €', 'See (https://example.com/shop/), 4,90 €.']
  it('does not let one page vouch for another', () => {
    expect(traced({ url: 'https://example.com/lot/90', amount: 85 }, pages)).toBe(true)
    expect(traced({ url: 'https://example.com/lot/77', amount: 85 }, pages)).toBe(false)
  })
  it('does not accept the start of a longer address', () => {
    expect(traced({ url: 'https://example.com/lot/9', amount: 85 }, pages)).toBe(false)
    expect(traced({ url: 'https://example.com/lot', amount: 85 }, pages)).toBe(false)
    expect(traced({ url: 'https://example.com', amount: 85 }, pages)).toBe(false)
  })
  it('accepts a trailing slash and punctuation after the address', () => {
    expect(traced({ url: 'https://www.example.com/shop', amount: 4.9 }, pages)).toBe(true)
  })
  it('knows an address written in another way', () => {
    const page = ['https://moedas.example.pt/rep%C3%BAblica/1-escudo?a=1&amp;b=2 vendida por 140 €']
    expect(traced({ url: 'https://moedas.example.pt/república/1-escudo?a=1&b=2', amount: 140 }, page)).toBe(true)
    expect(traced({ url: 'https://moedas.example.pt/rep', amount: 140 }, page)).toBe(false)
    expect(traced({ url: 'https://example.pt/república/1-escudo?a=1&b=2', amount: 140 }, page)).toBe(false)
    expect(traced({ url: 'https://example.com/100%', amount: 140 }, ['https://example.com/100% 140 €'])).toBe(true)
  })
  it('tells apart coins that differ only in the query', () => {
    const shop = ['https://example.com/item.php?id=340143 1 escudo, 140 €']
    expect(traced({ url: 'https://example.com/item.php?id=340143', amount: 140 }, shop)).toBe(true)
    expect(traced({ url: 'https://example.com/item.php?id=34', amount: 140 }, shop)).toBe(false)
    expect(traced({ url: 'https://example.com/item.php?id=999', amount: 140 }, shop)).toBe(false)
  })
})

describe('validDate', () => {
  it('keeps real past dates only', () => {
    expect(validDate('2026-02-28')).toBe('2026-02-28')
    expect(validDate('2025')).toBe('2025')
    expect(validDate('2025-11')).toBe('2025-11')
    expect(validDate('2025-13')).toBeNull()
    expect(validDate('2026-02-31')).toBeNull()
    expect(validDate('2999-01-01')).toBeNull()
    expect(validDate('March 2026')).toBeNull()
    expect(validDate(null)).toBeNull()
  })
})
