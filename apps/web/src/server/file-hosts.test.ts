import { describe, expect, it } from 'vitest'
import { CHATGPT_FILE_HOSTS, isFileHost } from './file-hosts'

describe('isFileHost', () => {
  it.each([
    'https://files.oaiusercontent.com/a.jpg',
    'https://chatgpt.com/backend-api/files/a',
    'https://oaisdmntpreastus3.blob.core.windows.net/files/a.jpg',
    'https://oaisdmntprwestus.blob.core.windows.net/files/a.jpg',
  ])('downloads from ChatGPT’s own file storage: %s', (address) => {
    expect(isFileHost(new URL(address), CHATGPT_FILE_HOSTS)).toBe(true)
  })

  it.each([
    'https://example.com/a.jpg',
    'http://oaisdmntpreastus3.blob.core.windows.net/a.jpg',
    'https://oaisdmntpreastus3.blob.core.windows.net:8443/a.jpg',
    'https://someone.blob.core.windows.net/a.jpg',
    'https://oaisdmntpr.blob.core.windows.net/a.jpg',
    'https://a.oaisdmntpreastus3.blob.core.windows.net/a.jpg',
    'https://oaisdmntpreastus3.blob.core.windows.net.example.com/a.jpg',
    'https://files.oaiusercontent.com.example.com/a.jpg',
  ])('refuses any other address: %s', (address) => {
    expect(isFileHost(new URL(address), CHATGPT_FILE_HOSTS)).toBe(false)
  })
})
