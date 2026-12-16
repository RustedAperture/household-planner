import { describe, expect, it } from 'vitest'
import { readIngredientLine } from './recipe-import'

describe('readIngredientLine', () => {
  it.each([
    ['1 block extra firm tofu ((anywhere from 14-16 oz. is fine))', { amount: 1, unit: '', food: 'block extra firm tofu', detail: 'anywhere from 14-16 oz. is fine' }],
    ['1 cup aged basmati rice ((read notes))', { amount: 1, unit: 'cup', food: 'aged basmati rice', detail: '' }],
    ['1 lb Tejocotes* (SEE NOTES)', { amount: 1, unit: 'lb', food: 'Tejocotes', detail: '' }],
    ['10 oz Chinese eggplant ((about 2 small eggplant) , chopped to bite-size pieces (*Footnote 1))', { amount: 10, unit: 'oz', food: 'Chinese eggplant' }],
    ['2 cups water ((Note 2))', { amount: 2, unit: 'cup', food: 'water', detail: '' }],
    ['1.6 - 2.2kg / 3.2 - 4.4lb  lamb shoulder (, bone-in (Note 1))', { amount: 1.6, unit: 'kg', food: 'lamb shoulder', detail: 'bone-in' }],
    ['2–3 carrots', { amount: 2, unit: '', food: 'carrots' }],
    ['2 to 3 cloves garlic', { amount: 2, unit: 'clove', food: 'garlic' }],
    ['Patate 350 g', { amount: 350, unit: 'g', food: 'Patate' }],
    ['Aceto di vino bianco q.b.', { amount: null, unit: '', food: 'Aceto di vino bianco' }],
    ['200 g de lardons', { amount: 200, unit: 'g', food: 'lardons' }],
    ['1,2 kg de bœuf (type paleron, coupé en morceaux de 4 cm)', { amount: 1.2, unit: 'kg', food: 'bœuf', detail: 'type paleron, coupé en morceaux de 4 cm' }],
    ['1,500 g flour', { amount: 1500, unit: 'g', food: 'flour' }],
    ['2 gousses d’ail (entières et aplaties)', { amount: 2, unit: 'clove', food: 'ail' }],
    ["2 c. à soupe d'huile d'olive", { amount: 2, unit: 'tbsp', food: "huile d'olive" }],
    ['1 cucchiaino di sale', { amount: 1, unit: 'tsp', food: 'sale' }],
    ['3 spicchi di aglio', { amount: 3, unit: 'clove', food: 'aglio' }],
    ['2 eggs', { amount: 2, unit: '', food: 'eggs' }],
  ])('reads "%s"', (line, expected) => {
    expect(readIngredientLine(line)).toMatchObject(expected)
  })
})
