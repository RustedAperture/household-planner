import { describe, expect, it } from 'vitest'
import { findStore, matchFood, type KnownStore } from './index'

describe('matchFood', () => {
  const clear = (name: string) => ({ name, isClear: true })
  const shaky = (name: string) => ({ name, isClear: false })
  it.each([
    ['dropped vowels and a brand', 'NN BLUBRY WAFFLS', ['No Name blueberry waffles', 'Belgian waffles'], clear('No Name blueberry waffles')],
    ['the words in another order', 'LETTUCE ROMAINE', ['Romaine lettuce'], clear('Romaine lettuce')],
    ['the one of two that fits', 'PEPPER GRN', ['Green peppers', 'Red peppers'], clear('Green peppers')],
    ['cut endings', 'PC MSHRM OYSTR', ['PC oyster mushrooms'], clear('PC oyster mushrooms')],
    ['words run together with dots', 'VAN.YOGUR', ['Vanilla yogurt'], clear('Vanilla yogurt')],
    ['two words printed as one', 'DELRIO PENNE', ['Del Rio penne'], clear('Del Rio penne')],
    ['a food with a word the receipt leaves out', 'TRKY SOUP', ['Turkey noodle soup'], shaky('Turkey noodle soup')],
    ['a kind the list does not name', 'SWEET POTATO CHIPS', ['Potato chips'], shaky('Potato chips')],
    ['corn, which is not cornstarch', 'GOLDEN CORN MIX', ['Cornstarch'], null],
    ['corn with only one other word', 'SWT CORN', ['Cornstarch'], null],
    ['the same word in another food', 'CHKN BROTH', ['Chicken thighs'], null],
    ['juice, which is not the fruit', 'ORANGE JUICE', ['Oranges'], null],
    ['one printed word that is only the start of another', 'PEPPERS', ['Pepperoni'], shaky('Pepperoni')],
    ['one printed word and a brand, cut short', 'NN PEAS', ['No Name pears'], shaky('No Name pears')],
    ['one word with a letter misread', 'PC COLESLAU', ['PC coleslaw'], clear('PC coleslaw')],
    ['only a brand in common', 'PC CRACKERS', ['PC coleslaw'], null],
    ['no foods to choose from', 'JAM', [], null],
  ])('finds %s', (_, printed, foods, expected) => {
    expect(matchFood(printed, foods)).toEqual(expected)
  })

  it('is not clear when two foods fit as well as each other', () => {
    expect(matchFood('APPLE JCE', ['Apple juice box', 'Apple juice frozen'])).toMatchObject({ isClear: false })
  })
})

describe('findStore', () => {
  const store = (name: string, printed: string[] = []): KnownStore => ({ id: name, name, printed })
  it.each([
    ['a name under another word', ['NORTHERN', 'SUPERMART', '(555) 555-0100'], [store('Supermart')], 'Supermart', 'SUPERMART'],
    ['a name over two rows', ['NORTHERN', 'SUPERMART'], [store('Northern Supermart')], 'Northern Supermart', 'NORTHERN SUPERMART'],
    ['a name without its space', ['FRESHCORNER'], [store('Fresh Corner')], 'Fresh Corner', 'FRESHCORNER'],
    ['a name with a number after it', ['MAPLE FOODS #12', '1 King St'], [store('Maple Foods')], 'Maple Foods', 'MAPLE FOODS #12'],
    ['a shorter name the household uses', ['GREEN GROCER'], [store('Green')], 'Green', 'GREEN GROCER'],
    ['the longest name that fits', ['GREEN GROCER'], [store('Green'), store('Green Grocer')], 'Green Grocer', 'GREEN GROCER'],
    ['a name a person tied to it', ['BRAN', 'TOOLS'], [store('Hardware Barn', ['BRAN'])], 'Hardware Barn', 'BRAN'],
    ['its own name before one that was tied to another row', ['MAPLE FOODS', 'CENTRAL'], [store('Corner Shop', ['CENTRAL']), store('Maple Foods')], 'Maple Foods', 'MAPLE FOODS'],
    ['no name in a greeting or a member number', ['WELCOME', 'MEMBER 98761234', 'CLUB 98761234', 'CORNER SHOP'], [], null, 'CORNER SHOP'],
    ['a name with its branch number', ['MAPLE FOODS 1234', 'Toronto'], [], null, 'MAPLE FOODS 1234'],
    ['a store it knows on a row with a member number, and keeps nothing of that row', ['MEMBER MAPLE FOODS 87654321'], [store('Maple Foods')], 'Maple Foods', ''],
    ['no name in a phone number', ['TEL 555-555-0100', 'CORNER SHOP'], [], null, 'CORNER SHOP'],
    ['no store it knows', ['8%', 'CORNER SHOP', '1 King St'], [store('Maple Foods')], null, 'CORNER SHOP'],
    ['a longer word that is not the store', ['MAPLETON'], [store('Maple')], null, 'MAPLETON'],
    ['no heading that could be a name', ['8%', '(555) 555-0100'], [store('Maple')], null, ''],
  ])('finds %s', (_, headings, stores, storeId, printed) => {
    expect(findStore(headings, stores)).toEqual({ storeId, printed })
  })
})
