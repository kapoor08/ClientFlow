export class UploadIntentError extends Error {
  constructor() {
    super("Upload expired or unavailable. Request a new upload.");
    this.name = "UploadIntentError";
  }
}
export class UploadVerificationError extends Error {
  constructor() {
    super("Upload verification is unavailable. Try again later.");
    this.name = "UploadVerificationError";
  }
}
export class UnverifiedFileAssetError extends Error {
  constructor() {
    super("File ownership cannot be verified. Contact an administrator for review.");
    this.name = "UnverifiedFileAssetError";
  }
}
