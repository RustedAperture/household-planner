/** Every screen. Each one is a saved page, so it opens with no signal. Which record to show goes after the "?". */
export const PATHS = [
  '/', '/dinners', '/dinners/new', '/dinner', '/dinner/edit', '/breakfast', '/breakfast/edit', '/recipe', '/recipe/edit', '/recipes/new', '/pick', '/rate', '/pantry',
  '/trips', '/trips/new', '/trips/plan', '/trip', '/receipts', '/receipt', '/receipt/edit', '/summary', '/budget', '/budget/settle', '/budget/setup',
  '/settings', '/settings/budgets', '/settings/cards', '/settings/items', '/settings/stores', '/settings/departments', '/settings/weekly', '/settings/household', '/settings/invite', '/settings/phone', '/settings/agent', '/settings/appearance', '/settings/notifications',
  '/join', '/sign-in', '/welcome', '/consent',
] as const

export type Path = (typeof PATHS)[number]
