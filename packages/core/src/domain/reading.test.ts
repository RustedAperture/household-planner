import { describe, expect, it } from 'vitest'
import { isSubtotalOff, readDate, readPrinted, type PrintedLine, type PrintedReceipt } from './index'

const rows = (text: string) => text.split(' / ').join('\n')
type Expected = Partial<Omit<PrintedReceipt, 'lines'>> & { lines: (Partial<PrintedLine> & { cents: number })[] }

describe('readPrinted', () => {
  it.each<[string, string, Expected]>([
    ['numeric tax codes after prices and savings already applied', 'BIG BRANDS BIG SAVINGS / ITEM QTY TOTAL / --- ----- ----- / 0 POP SHOP 355ML SOUR K 001150863 1 1.99 1 / 7 HERSH SS 51G NOUGAT 001161921 1 1.49 1 / 0 WB JFUDGE 150G MAPLE 001005333 1 2.50 1 / You Save: $0.99 / 0 WB WINE GUM 175G ORIG 000857605 1 2.50 1 / You Save: $0.99 / 7 MERCI CHOC 400G 000961312 1 20.49 1 / Sub Total $28.97 / Tax $3.77 / Total $32.74', { subtotalCents: 2897, taxCents: 377, totalCents: 3274, discountCents: 0, lines: [{ rawText: 'POP SHOP 355ML SOUR K', cents: 199, isTaxed: true }, { cents: 149 }, { cents: 250 }, { cents: 250 }, { rawText: 'MERCI CHOC 400G', cents: 2049 }] }],
    ['a price on the next row', 'MAPLE FOODS / 21-GROCERY / 06000000001 TOM SOUP MRJ 1.49 / 06000000002 RND CRACKERS MRJ / $1.50 Int 2, $2.25 ea / 1 @ $1.50 ea 1.50 / SUBTOTAL 2.99 / TOTAL 2.99', { subtotalCents: 299, totalCents: 299, lines: [{ rawText: 'TOM SOUP', cents: 149 }, { rawText: 'RND CRACKERS', cents: 150, count: 1 }] }],
    ['something sold by weight', '4012 PEARS MRJ / 0.500 kg @ $3.00/kg 1.50 / TOTAL 1.50', { lines: [{ rawText: 'PEARS', cents: 150, weightGrams: 500, unitPriceCents: 300, count: 1 }] }],
    ['a weight printed under the price', 'WALNUT PIECES $6.00 HD / 0.250 kg @ $24.00 /kg / TOTAL 6.00', { lines: [{ rawText: 'WALNUT PIECES', cents: 600, weightGrams: 250, unitPriceCents: 2400 }] }],
    ['a weight with its tare', '4636 PLUMS MRJ / 1.010 kg Gross / -0.010 kg Tare 5.00 / 1.000 kg Net @ $5.00/kg 5.00 / TOTAL 5.00', { lines: [{ rawText: 'PLUMS', cents: 500, weightGrams: 1000, unitPriceCents: 500 }] }],
    ['several of one item', '(3)06000000003 OAT SHAKE 2RQ / 3 @ $1.20 3.60 / TOTAL 3.60', { lines: [{ rawText: 'OAT SHAKE', cents: 360, count: 3, unitPriceCents: 120 }] }],
    ['one price for two items', '(1)06000000004 BEAN BITES MRJ / (1)06000000005 PEPPER BITES MRJ / 2 @ $1.75 ea 3.50 / TOTAL 3.50', { lines: [{ rawText: 'BEAN BITES', cents: 175, count: 1 }, { rawText: 'PEPPER BITES', cents: 175, count: 1 }] }],
    ['a discount with a minus', 'GREEN TEA 6.00 / MULTIPLE BUY -1.00 / TOTAL 5.00', { lines: [{ rawText: 'GREEN TEA', cents: 500 }] }],
    ['a discount without a minus', 'GREEN TEA 6.00 / COUPON 1.00 / TOTAL 5.00', { lines: [{ rawText: 'GREEN TEA', cents: 500 }] }],
    ['a price with the discount already off', 'GREEN TEA 5.00 / MULTIPLE BUY -1.00 / TOTAL 5.00', { lines: [{ rawText: 'GREEN TEA', cents: 500 }] }],
    ['coupons below all the items, by their names', 'MILK 5.00 / BREAD 4.00 / MILK COUPON -1.00 / BREAD COUPON -2.00 / TOTAL 6.00', { lines: [{ rawText: 'MILK', cents: 400 }, { rawText: 'BREAD', cents: 200 }] }],
    ['a coupon of the store, below the item it is for', 'MAPLE SYRUP 9.00 / BREAD 4.00 / MAPLE FOODS COUPON -1.00 / TOTAL 12.00', { lines: [{ rawText: 'MAPLE SYRUP', cents: 900 }, { rawText: 'BREAD', cents: 300 }] }],
    ['a member discount, below the item it is for', "MEMBER'S MARK NUTS 5.00 / BREAD 4.00 / MEMBER DISCOUNT -1.00 / TOTAL 8.00", { lines: [{ cents: 500 }, { rawText: 'BREAD', cents: 300 }] }],
    ['a weight row without its price per kg', 'BNNS / NET 0.500 kg 2.50 / PLMS / 2 kg 3.00 / TOTAL 5.50', { lines: [{ rawText: 'BNNS', cents: 250 }, { rawText: 'PLMS', cents: 300 }] }],
    ['a long product number and a price', 'CHILI OIL 6921234567890 12.99 / 062773501234 TEA 1 2.99 / RICE 062773501234 1 8.99 / TOTAL 24.97', { totalCents: 2497, lines: [{ cents: 1299 }, { cents: 299 }, { cents: 899 }] }],
    ['stars before a price', 'JAM ** 4.00 / TOTAL **4.00', { totalCents: 400, lines: [{ cents: 400 }] }],
    ['an item whose name has its weight', 'GROCERY / BASMATI RICE 8 KG 14.99 / TOTAL 14.99', { lines: [{ rawText: 'BASMATI RICE 8 KG', cents: 1499 }] }],
    ['items with a word that stands on payment rows', 'MOUNTAIN DEW 1.99 / CHKN TENDER 7.00 / BIRTHDAY CARD 4.00 / TOTAL 12.99', { lines: [{ rawText: 'MOUNTAIN DEW', cents: 199 }, { rawText: 'CHKN TENDER', cents: 700 }, { rawText: 'BIRTHDAY CARD', cents: 400 }] }],
    ['items that start like a department', '21-GROCERY / 12-PACK COLA 6.00 / 24-PACK WATER / 5.00 / TOTAL 11.00', { lines: [{ rawText: '12-PACK COLA', cents: 600 }, { rawText: '24-PACK WATER', cents: 500 }] }],
    ['a total before tax', 'JAM 10.00 / TOTAL (EXCL TAX) 10.00 / HST 1.30 / TOTAL 11.30', { subtotalCents: 1000, taxCents: 130, totalCents: 1130, lines: [{ cents: 1000 }] }],
    ['no total when the prices are apart from their labels', 'JAM 10.00 / SUBTOTAL / TAX / TOTAL / 10.00 / 1.30 / 11.30', { totalCents: null, lines: [{ cents: 1000 }] }],
    ['no total when only the total tax has no price', 'JAM 10.00 / HST 1.30 / TAX TOTAL / TOTAL / 1.30 / 11.30', { totalCents: null, lines: [{ cents: 1000 }] }],
    ["a total below the store's tax number", 'MAPLE FOODS / GST# 123456789 / JAM 4.00 / TOTAL / 4.00', { totalCents: 400, lines: [{ rawText: 'JAM', cents: 400 }] }],
    ['prices with a star for tax, under their names', 'BLUE LAMP / 1.0 20.00* 20.00* / RED MUG / 1.0 10.00 10.00 / Total for 2 items 30.00 / HST 2.60 / TOTAL DUE: 32.60', { subtotalCents: 3000, taxCents: 260, totalCents: 3260, lines: [{ rawText: 'BLUE LAMP', cents: 2000, isTaxed: true }, { rawText: 'RED MUG', cents: 1000, isTaxed: false }] }],
    ['a total of ten items', 'JAM 4.00 / TOTAL FOR 10 ITEMS 4.00 / TOTAL 4.00', { subtotalCents: 400, totalCents: 400, lines: [{ rawText: 'JAM', cents: 400 }] }],
    ['a grand total', 'JAM 4.00 / GRAND TOTAL 4.00', { totalCents: 400, lines: [{ cents: 400 }] }],
    ['a balance due', 'JAM 4.00 / BALANCE DUE 4.00', { totalCents: 400, lines: [{ cents: 400 }] }],
    ['an amount due', 'JAM 4.00 / AMOUNT DUE $4.00', { totalCents: 400, lines: [{ cents: 400 }] }],
    ['what was saved, under an item', 'Plum Jam $2.75 HC / YOU SAVED $1.24 / TOTAL 2.75', { totalCents: 275, lines: [{ rawText: 'Plum Jam', cents: 275 }] }],
    ['what is on a gift card', 'GIFT CARD 25.00 N / Balance: $25.00 / TOTAL 25.00', { totalCents: 2500, lines: [{ rawText: 'GIFT CARD', cents: 2500 }] }],
    ['an offer above the price', '06000000001 TOM SOUP MRJ / $1.50 ea or 2/$2.50 / 1 @ $1.50 ea 1.50 / TOTAL 1.50', { lines: [{ rawText: 'TOM SOUP', cents: 150, count: 1 }] }],
    ['an offer over several products', '06000000009 JAM MRJ 3.00 / (1)06000000001 TOM SOUP MRJ / (2)06000000002 PEA SOUP MRJ / (1)06000000003 BEAN SOUP MRJ / $1.75 ea or 4/$6.00 / 4 @ 4/$6.00 6.00 / TOTAL 9.00', { lines: [{ cents: 300 }, { rawText: 'TOM SOUP', cents: 150, count: 1, unitPriceCents: 150 }, { rawText: 'PEA SOUP', cents: 300, count: 2, unitPriceCents: 150 }, { rawText: 'BEAN SOUP', cents: 150, count: 1, unitPriceCents: 150 }] }],
    ['the price when the count was misread', 'JAM / 0 @ $1.50 1.50 / TEA / 60000000001 @ $2.00 2.00 / TOTAL 3.50', { lines: [{ rawText: 'JAM', cents: 150, count: 1 }, { rawText: 'TEA', cents: 200, count: 1 }] }],
    ['a product number after the name', 'Plum Jam 60000000001 $2.75 C / TOTAL 2.75', { lines: [{ rawText: 'Plum Jam', cents: 275 }] }],
    ['a tax row that starts with the province', 'LAMP 10.00 / SUBTOTAL 10.00 / ON HST 13.000% $1.30 / TOTAL 11.30', { taxCents: 130, totalCents: 1130, lines: [{ cents: 1000 }] }],
    ['a discount on the whole receipt', 'LAMP 50.00 / SUBTOTAL 50.00 / DISCOUNT -5.00 / TOTAL 45.00', { subtotalCents: 5000, discountCents: 500, totalCents: 4500, lines: [{ rawText: 'LAMP', cents: 5000 }] }],
    ['rows that are not items', 'GROCERY / JAM 4.00 / Saving 0.40 / POINTS 60 Points / Return Amount $3.20 / 24000 STAMP EARN Q 0.00 / (5)24001 STAMP EARN Q / 5 @ $0.00 0.00 / BOTTLE DEPOSIT 0.00 / Rounding $: 0.00 / TOTAL 4.00', { lines: [{ rawText: 'JAM', cents: 400, count: 1 }] }],
    ['several taxes and their total', 'MUG 10.00 / SUBTOTAL 10.00 / GST 0.50 / PST 0.70 / TAX TOTAL 1.20 / TOTAL 11.20', { taxCents: 120, totalCents: 1120, lines: [{ cents: 1000 }] }],
    ['tax with no subtotal', 'MUG 10.00 / HST 13% 1.30 / TOTAL 11.30', { subtotalCents: null, taxCents: 130, lines: [{ cents: 1000 }] }],
    ['taxed marks', 'NN SODA HMRJ 2.00 / BREAD MRJ 3.00 / SUBTOTAL 5.00 / H=HST 13% 2.00 @ 13.000% 0.26 / TOTAL 5.26', { taxCents: 26, lines: [{ rawText: 'NN SODA', cents: 200, isTaxed: true }, { rawText: 'BREAD', cents: 300, isTaxed: false }] }],
    ['marks that do not explain the tax', 'NN SODA HMRJ 2.00 / BREAD MRJ 3.00 / SUBTOTAL 5.00 / H=HST 13% 5.00 @ 13.000% 0.65 / TOTAL 5.65', { taxCents: 65, lines: [{ cents: 200, isTaxed: false }, { cents: 300, isTaxed: false }] }],
    ['a total with gaps, misread', 'MUG 10.00 / T Q T A L $ 10.00', { totalCents: 1000, lines: [{ rawText: 'MUG', cents: 1000 }] }],
    ['a total on the row below its label', 'MUG 10.00 / TOTAL / $10.00', { totalCents: 1000, lines: [{ cents: 1000 }] }],
    ['payment rows, with no total to stop at', 'MUG 10.00 / VISA 10.00 / CHANGE 0.00', { totalCents: null, lines: [{ rawText: 'MUG', cents: 1000 }] }],
    ['payment rows above the total', 'JAM 4.00 / PAYMENT VISA 1234 4.00 / TENDER DEBIT 4.00 / TOTAL 4.00', { totalCents: 400, lines: [{ rawText: 'JAM', cents: 400 }] }],
    ['a total and no items', 'TOTAL 12.00', { totalCents: 1200, lines: [] }],
    ['a gift card put on sale, with no items', 'MAPLE BOOKS / GIFT CARD ACTIVATION / Gift Card Number : 600000XXXX12340000X / Trans Type : ACTIVATION / Amount : $25.00 / Balance : $25.00', { headings: ['MAPLE BOOKS'], totalCents: 2500, taxCents: 0, lines: [{ rawText: 'Gift card', cents: 2500, isTaxed: false }] }],
    ['a refund, whose total this app cannot hold', 'MUG -10.00 / TOTAL -10.00', { totalCents: null, lines: [{ cents: -1000 }] }],
  ])('reads %s', (_, text, expected) => {
    const read = readPrinted(rows(text), '2026-12-14')!
    expect(read).toMatchObject(expected)
    expect(read.lines).toHaveLength(expected.lines.length)
  })

  it('keeps nothing from the payment rows', () => {
    const read = readPrinted(rows('MUG 10.00 / TOTAL 10.00 / VISA 10.00 / Card Number: *****0421'), '2026-12-14')
    expect(read!.lines).toHaveLength(1)
    expect(JSON.stringify(read)).not.toContain('0421')
  })

  it.each([
    ['a payment slip', 'VISA 4111222233334444 / APPROVED / TOTAL 4.00'],
    ['a slip with gaps in the number', 'APPROVED / VISA 4111 2222 3333 4444 / 4.00 / TOTAL 4.00'],
    ['an item row with it', 'APPROVED / JAM 4111-2222-3333-4444 4.00 / TOTAL 4.00'],
    ['a row where it is covered with letters', 'APPROVED / ACCT XXXXXXXXXXXX4444 / TOTAL 4.00'],
    ['a row below the total', 'TOTAL 4.00 / CARD ************4444'],
  ])('never holds a card number from %s', (_, text) => {
    expect(JSON.stringify(readPrinted(rows(text), '2026-12-14'))).not.toMatch(/4444/)
  })

  it('gives the rows above the first item, which name the store', () => {
    expect(readPrinted(rows('MAPLE FOODS / 1 King St / JAM MRJ / 1 @ $4.00 4.00 / TOTAL 4.00'), '2026-12-14')!.headings).toEqual(['MAPLE FOODS', '1 King St'])
  })

  it.each([
    ['there is no price and no total', '120km / 8%'],
    ['a gift card only had its balance checked', 'MAPLE BOOKS / GIFT CARD BALANCE INQUIRY / Amount : $0.00 / Balance : $25.00'],
  ])('answers nothing when %s', (_, text) => {
    expect(readPrinted(rows(text), '2026-12-14')).toBeNull()
  })
})

describe('readDate', () => {
  it.each([
    ['23/10/26 09:15 a.m.', '2026-11-02', '2026-10-23'],
    ['26/10/23 17:40:00', '2026-11-02', '2026-10-23'],
    ['11/09/2026', '2026-11-12', '2026-11-09'],
    ['11/09/2026', '2026-09-20', '2026-09-11'],
    ['Nov 9,2026 16:20', '2026-11-12', '2026-11-09'],
    ['23/10/2026 / RETURN BY 21/01/2027', '2026-11-02', '2026-10-23'],
    ['BUS.DATE-10/23/2026', '2026-11-02', '2026-10-23'],
    ['31/02/2026', '2026-12-01', null],
    ['OPEN SINCE 01/05/1988', '2026-12-01', null],
    ['(555) 555-0100 / 065-1725-3', '2026-12-01', null],
  ])('reads %s, seen on %s, as %s', (text, seenOn, expected) => {
    expect(readDate(rows(text), seenOn)).toBe(expected)
  })
})

describe('isSubtotalOff', () => {
  it.each([
    ['the tax was read as an item', [1000, 130], 1000, 0, true],
    ['the items make the subtotal', [1000], 1000, 0, false],
    ['the subtotal is after the discount', [1000], 900, 100, false],
    ['no subtotal was printed', [1000], null, 0, false],
  ])('when %s', (_, cents, subtotalCents, discountCents, expected) => {
    expect(isSubtotalOff(cents.map((c) => ({ cents: c, isTaxed: false })), { subtotalCents, discountCents })).toBe(expected)
  })
})
