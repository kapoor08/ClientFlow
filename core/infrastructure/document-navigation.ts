/** Cookie/session transitions require a fresh document and router cache. */
export function navigateDocument(path: string) {
  window.location.assign(path);
}
export function reloadDocument() {
  window.location.reload();
}
