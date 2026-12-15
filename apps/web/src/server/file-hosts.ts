/** Where ChatGPT keeps files people attach. Its storage on Azure has one account per region, such as oaisdmntpreastus3. */
export const CHATGPT_FILE_HOSTS = ['oaiusercontent.com', 'openai.com', 'chatgpt.com', 'oaisdmntpr*.blob.core.windows.net']

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A host with * matches only that exact name, with letters or digits in place of the *. Any other host also allows its subdomains. */
const isMatch = (hostname: string, host: string) =>
  host.includes('*')
    ? new RegExp(`^${host.split('*').map(escape).join('[a-z0-9]+')}$`).test(hostname)
    : hostname === host || hostname.endsWith(`.${host}`)

/** Only https on the usual port, from one of the hosts. */
export const isFileHost = (url: URL, hosts: string[]) => url.protocol === 'https:' && !url.port && hosts.some((host) => isMatch(url.hostname, host))
