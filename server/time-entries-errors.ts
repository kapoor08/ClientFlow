import "server-only";
export class TimeEntryError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "TimeEntryError";
  }
}
