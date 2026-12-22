/** An error whose message is written for the person using the app. */
export class UserError extends Error {
  readonly hint: string | undefined
  readonly status: 400 | 401 | 404 | 409 | 413 | 429 | 502
  constructor(message: string, options: { hint?: string; status?: UserError['status'] } = {}) {
    super(message)
    this.name = 'UserError'
    this.hint = options.hint
    this.status = options.status ?? 400
  }
}
