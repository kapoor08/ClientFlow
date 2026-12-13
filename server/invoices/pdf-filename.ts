import "server-only";
/** ASCII fallback plus RFC 8187 UTF-8 filename; legacy controls and path separators are removed. */
export function invoicePdfDisposition(label: string, download: boolean): string {
  const clean = Array.from(label.toWellFormed())
    .filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)
    .join("")
    .replaceAll("/", "_")
    .replaceAll("\\", "_")
    .slice(0, 100)
    .toWellFormed();
  const filename = `Invoice-${clean || "invoice"}.pdf`;
  const fallback = Array.from(filename)
    .map((char) => (/^[A-Za-z0-9._ -]$/.test(char) ? char : "_"))
    .join("");
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${download ? "attachment" : "inline"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
