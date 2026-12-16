import { expect, it } from 'vitest'
import { visitorAddress } from './limits'

// A proxy adds the address it saw to the end. Anything before that came from the visitor, who can make it up.
it.each([
  ['one address', '203.0.113.7', '203.0.113.7'],
  ['a made-up address in front', '10.0.0.1, 203.0.113.7', '203.0.113.7'],
  ['nothing', '', 'unknown'],
])('takes the address the proxy added from %s', (_, header, expected) => {
  expect(visitorAddress(new Headers({ 'x-forwarded-for': header }))).toBe(expected)
})
