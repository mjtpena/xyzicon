/** A user-facing tool failure, returned to the client as `isError: true` rather than thrown. */
export class ToolError extends Error {
  constructor(
    message: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ToolError';
  }
}
