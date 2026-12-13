/** Only this exact origin may run inside the privileged desktop shell. */
export function createDesktopNavigationPolicy(development: boolean) {
  const origin = development ? "http://localhost:3000" : "https://client-flow.in";

  function webURL(value: unknown): URL | null {
    if (typeof value !== "string" || value.length > 8192 || !/^https?:\/\//i.test(value))
      return null;
    // Do not let URL-parser repair of controls, whitespace or backslashes
    // obscure the authority. Reject userinfo, including an empty userinfo part.
    if (/[\\\u0000-\u0020\u007f]/.test(value) || /^https?:\/\/[^/?#]*@/i.test(value)) return null;
    try {
      const parsed = new URL(value);
      return parsed.username || parsed.password || !["http:", "https:"].includes(parsed.protocol)
        ? null
        : parsed;
    } catch {
      return null;
    }
  }

  function trustedURL(value: unknown): string | null {
    const parsed = webURL(value);
    return parsed?.origin === origin ? parsed.href : null;
  }

  function internalURL(value: string): string {
    if (!value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(value))
      return `${origin}/`;
    return trustedURL(`${origin}${value}`) ?? `${origin}/`;
  }

  return {
    origin,
    trustedURL,
    internalURL,
    externalWebURL: (value: unknown) => webURL(value)?.href ?? null,
  };
}
