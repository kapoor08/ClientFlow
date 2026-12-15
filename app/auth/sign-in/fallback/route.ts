/** Native submissions must never send credentials through a URL or authenticate without the client guards. */
export function POST() {
  // Discard the body without reading, logging or forwarding credentials.
  return new Response(null, {
    status: 303,
    headers: {
      Location: "/auth/sign-in?reason=javascript_required",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
