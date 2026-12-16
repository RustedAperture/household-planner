import { expect, it } from 'vitest'
import { accessGoesTo } from './access'

it.each([
  ['https://chatgpt.com/connector/callback', 'chatgpt.com'],
  ['http://localhost:9/callback', 'localhost:9'],
  // The part after an app's own "://" can be any text, so it must not look like a website.
  ['someapp://chatgpt.com/callback', 'an app on this device (someapp)'],
  ['not an address', null],
  [undefined, null],
])('says where access to %s goes', (redirectUri, expected) => {
  expect(accessGoesTo(redirectUri)).toBe(expected)
})
