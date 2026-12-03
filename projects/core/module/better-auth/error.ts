export class RemultBetterAuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RemultBetterAuthError'
  }
}
