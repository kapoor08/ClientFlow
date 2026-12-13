/** Public link validation only; provider independence still requires review. */
export function emergencyStatusUrl(
  value: string | undefined,
  excluded: (string | undefined)[] = [],
): string | null {
  if (!value || value !== value.trim() || /[\s\\\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const url = new URL(value);
    url.hostname = url.hostname.replace(/\.$/, "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      !url.hostname.includes(".") ||
      /^[\d.]+$/.test(url.hostname) ||
      url.hostname.includes(":") ||
      /(?:^|\.)(?:localhost|local|internal|invalid|lan|home|onion|arpa)$/.test(url.hostname)
    )
      return null;
    for (const item of excluded)
      if (
        item &&
        new URL(item).hostname.replace(/\.$/, "").replace(/^www\./, "") ===
          url.hostname.replace(/^www\./, "")
      )
        return null;
    return url.href;
  } catch {
    return null;
  }
}
