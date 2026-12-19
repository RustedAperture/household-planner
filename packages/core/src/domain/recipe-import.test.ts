import { describe, expect, it } from 'vitest'
import { readIngredientLine, readRecipePage, readRecipeText, servingsOf } from './recipe-import'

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
    ['2 and 1/4 cups all-purpose flour (281g, spooned & leveled)', { amount: 2.25, unit: 'cup', food: 'all-purpose flour', detail: '281g, spooned & leveled' }],
    ['2 tablespoons mint leaves (chopped (pudina))', { amount: 2, unit: 'tbsp', food: 'mint leaves', detail: 'chopped, pudina' }],
    ['2 1/2 tsp fresh rosemary (, chopped (finely))', { amount: 2.5, unit: 'tsp', food: 'fresh rosemary', detail: 'chopped, finely' }],
    ['1 tbsp light soy sauce (see footnote 3)', { amount: 1, unit: 'tbsp', food: 'light soy sauce', detail: '' }],
    ['2 c. à s. de concentré de tomate', { amount: 2, unit: 'tbsp', food: 'concentré de tomate' }],
    ['1 c. à c. de sel', { amount: 1, unit: 'tsp', food: 'sel' }],
    ['1 Tbsp olive oil ($0.18*)', { amount: 1, unit: 'tbsp', food: 'olive oil', detail: '' }],
    ['1 lb. chicken breast (boneless & skinless, $2.57**)', { amount: 1, unit: 'lb', food: 'chicken breast', detail: 'boneless & skinless' }],
    ['1 c. à café de sel', { amount: 1, unit: 'tsp', food: 'sel' }],
    ['1 cuillère à café de sucre', { amount: 1, unit: 'tsp', food: 'sucre' }],
    ['200 g flour *SEE NOTES', { amount: 200, unit: 'g', food: 'flour', detail: '' }],
    ['Farina 00 q.b.', { amount: null, unit: '', food: 'Farina 00' }],
  ])('reads "%s"', (line, expected) => {
    expect(readIngredientLine(line)).toMatchObject(expected)
  })
})

const page = (jsonLd: unknown, head = '') => `<html><head>${head}<script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head><body></body></html>`
const recipe = (fields: Record<string, unknown> = {}) => ({ '@type': 'Recipe', name: 'Chow Mein', recipeIngredient: ['18 oz noodles'], recipeInstructions: [{ '@type': 'HowToStep', text: 'Boil.' }], ...fields })
const at = new URL('https://www.example.com/recipes/chow-mein')

describe('servingsOf', () => {
  it.each([
    [8, 8],
    ['12 servings', 12],
    [['8', '8 servings'], 8],
    [['2', '2 to 4'], 2],
    ['', null],
    [undefined, null],
    ['0', null],
    ['200', null],
  ])('reads %j as %j', (recipeYield, expected) => {
    expect(servingsOf(recipeYield)).toBe(expected)
  })
})

describe('readRecipePage', () => {
  it('reads recipe data with literal line breaks in a publisher description', () => {
    const html = page(recipe({ description: 'First line|Second line' })).replace('|', '\r\n')
    expect(readRecipePage(html, at)?.steps).toEqual(['Boil.'])
  })

  it.each([
    ['at the top level', recipe()],
    ['inside an array', [{ '@type': 'Organization', name: 'Site' }, recipe()]],
    ['inside @graph, with an array type', { '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, recipe({ '@type': ['Recipe', 'NewsArticle'] })] }],
    ['as the main entity of a web page', { '@type': 'WebPage', mainEntity: recipe() }],
  ])('finds the recipe %s', (_, data) => {
    expect(readRecipePage(page(data), at)?.name).toBe('Chow Mein')
  })

  it('makes one list of grouped steps, with each group name starting its first step', () => {
    const data = recipe({ recipeInstructions: [{ '@type': 'HowToSection', name: 'For the sauce', itemListElement: [{ '@type': 'HowToStep', text: 'Whisk.' }, { '@type': 'HowToStep', text: 'Set aside.' }] }, { '@type': 'HowToStep', text: 'Fry.' }] })
    expect(readRecipePage(page(data), at)?.steps).toEqual(['For the sauce: Whisk.', 'Set aside.', 'Fry.'])
  })

  it('leaves out ingredient group headings', () => {
    expect(readRecipePage(page(recipe({ recipeIngredient: ['For the soup:', '200 g flour'] })), at)?.ingredients.map((i) => i.food)).toEqual(['flour'])
  })

  it('reads steps written as plain strings', () => {
    expect(readRecipePage(page(recipe({ recipeInstructions: ['Boil.', 'Drain.'] })), at)?.steps).toEqual(['Boil.', 'Drain.'])
  })

  it('turns HTML entities and tags into plain text', () => {
    const read = readRecipePage(page(recipe({ name: 'Mom&#39;s &amp; Dad&#8217;s', recipeInstructions: ['Add <strong>2 cups</strong>&nbsp;water.'] })), at)
    expect(read).toMatchObject({ name: 'Mom\'s & Dad’s', steps: ['Add 2 cups water.'] })
  })

  it.each([
    ['https://x.test/a.jpg'],
    [['https://x.test/a.jpg', 'https://x.test/b.jpg']],
    [{ '@type': 'ImageObject', url: 'https://x.test/a.jpg' }],
    [[{ url: 'https://x.test/a.jpg' }]],
  ])('reads the image from %j', (image) => {
    expect(readRecipePage(page(recipe({ image })), at)?.imageUrl).toBe('https://x.test/a.jpg')
  })

  it('reads a relative image against the page', () => {
    expect(readRecipePage(page(recipe({ image: '/a.jpg' })), at)?.imageUrl).toBe('https://www.example.com/a.jpg')
  })

  it('puts the extra words of ingredients in the note', () => {
    const read = readRecipePage(page(recipe({ recipeIngredient: ['1 onion (diced)', '2 cups water'] })), at)
    expect(read).toMatchObject({ ingredients: [{ food: 'onion', amount: 1, unit: '' }, { food: 'water', amount: 2, unit: 'cup' }], note: 'onion: diced' })
  })

  it.each([
    ['the publisher', page(recipe({ publisher: { name: 'RecipeTin Eats' } })), at, 'RecipeTin Eats'],
    ['the site name tag', page(recipe(), '<meta property="og:site_name" content="The Woks of Life">'), at, 'The Woks of Life'],
    ['the host', page(recipe()), new URL('https://www.budgetbytes.com/x'), 'budgetbytes.com'],
  ])('takes the source from %s', (_, html, pageUrl, source) => {
    expect(readRecipePage(html, pageUrl)?.source).toBe(source)
  })

  it('finds nothing on a page without recipe data, and skips broken data', () => {
    expect(readRecipePage('<html>no data</html>', at)).toBeNull()
    expect(readRecipePage('<script type="application/ld+json">{ not json</script>', at)).toBeNull()
  })
})

describe('readRecipeText', () => {
  it('splits pasted text at its headings', () => {
    const read = readRecipeText('Garlic pasta\n\nIngredients\n- 200 g spaghetti\n- 4 cloves garlic\n\nMethod\n1. Boil the spaghetti.\n2. Fry the garlic.')
    expect(read).toMatchObject({
      name: 'Garlic pasta',
      ingredients: [{ food: 'spaghetti', amount: 200, unit: 'g' }, { food: 'garlic', amount: 4, unit: 'clove' }],
      steps: ['Boil the spaghetti.', 'Fry the garlic.'],
      source: '',
      imageUrl: null,
    })
  })

  it('without headings, reads lines that start with an amount as ingredients', () => {
    expect(readRecipeText('200 g spaghetti\n4 cloves garlic\nBoil the spaghetti.')).toMatchObject({ name: '', ingredients: [{ food: 'spaghetti' }, { food: 'garlic' }], steps: ['Boil the spaghetti.'] })
  })

  it('skips group lines inside the ingredients', () => {
    expect(readRecipeText('Ingredients\nFor the sauce:\n2 tbsp soy sauce\nInstructions\nMix.').ingredients).toEqual([{ food: 'soy sauce', amount: 2, unit: 'tbsp', isOptional: false }])
  })
})
