import { describe, expect, it } from 'vitest'
import { contrast, parseHex, shadesOf } from './colour'
import { SHARED } from './themes'

describe('an accent colour someone typed', () => {
  it.each([
    ['#C2185B', '#c2185b'],
    ['c25', '#cc2255'],
    [' c2185b ', '#c2185b'],
    ['pink', null],
    ['#c2185', null],
  ])('reads %j as %j', (text, hex) => expect(parseHex(text)).toBe(hex))

  it.each(['#ffff00', '#ffffff', '#000000', '#ff69b4', '#7fffd4', '#1a237e'])('keeps text readable with %s', (hex) => {
    const page = { light: SHARED.light.track, dark: SHARED.dark.card }
    const { light, dark } = shadesOf(hex, page)
    const pairs = [['#ffffff', light.fill], ['#ffffff', dark.fill], [light.link, page.light], [light.link, light.soft], [light.onSoft, light.soft], [dark.link, page.dark], [dark.link, dark.soft], [dark.onSoft, dark.soft]] as const
    expect(pairs.filter(([text, behind]) => contrast(text, behind) < 4.5)).toEqual([])
    const shapes = [[light.fill, page.light], [light.fill, light.bar], [dark.fill, page.dark], [dark.fill, dark.bar]] as const
    expect(shapes.filter(([shape, behind]) => contrast(shape, behind) < 2)).toEqual([])
  })

  it('keeps a colour that is already readable as it is', () => {
    expect(shadesOf('#9b2c63', { light: SHARED.light.track, dark: SHARED.dark.card }).light).toMatchObject({ fill: '#9b2c63', link: '#9b2c63' })
  })
})
