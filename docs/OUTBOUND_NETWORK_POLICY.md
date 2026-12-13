# Outbound network policy (CF-020)

`server/security/outbound-http.ts` is the server-only transport for workspace
webhook delivery/test/replay, Slack/Teams incoming webhooks, and tenant OIDC
discovery, token exchange and remote JWKS retrieval. It requires the Node.js
runtime. These paths do not use global `fetch` for tenant-controlled URLs.

## Destination and connection rules

- Only public HTTPS destinations on port 443 are supported. Explicit `:443` is
  normalized. Credentials, fragments, backslashes, embedded whitespace/control
  characters, single-label/internal hostnames and scoped IP addresses are rejected.
- WHATWG URL parsing canonicalizes encoded/numeric IP host forms before address
  checks. IPv4 exclusions cover private, loopback, link-local, shared, multicast,
  reserved, documentation and special-purpose ranges, plus Azure's platform
  virtual address. IPv6 is limited to public `2000::/3` addresses excluding
  special-purpose ranges. Mapped/translation/tunnel/ULA/link-local addresses are
  rejected, including mapped public IPv4. The policy is deliberately conservative;
  it rejects some globally reachable special-purpose assignments too.
- Every DNS lookup requests all available A/AAAA results and rejects the entire
  answer if any address is non-public or malformed. Save-time checks do not
  authorize future delivery. Each network operation/retry resolves again.
- The socket uses only one checked address through a custom lookup callback and
  explicit address family. There is no second hostname resolution, address-family
  fallback or shared connection reuse. The original hostname remains the HTTP
  Host/TLS identity; certificate verification remains enabled. DNS changes after
  checking cannot substitute a different socket destination.
- All 3xx responses are rejected, including public-to-public redirects. No second
  request is made and no signed body, token exchange form or credential follows a
  redirect. Configure a final endpoint URL that does not redirect.
- DNS plus connection/response processing is bounded by the operation deadline
  (normally 10 seconds; discovery 8 seconds; JWKS 5 seconds). Save-time resolution
  has a 5-second bound. Header size is capped at 16 KiB; buffered response bodies
  at 1 MiB. Event/test delivery discards receiver bodies immediately after headers.
  Transport failures use fixed diagnostics without URL queries or response bodies.

OIDC discovery documents are cached for one hour, but advertised destinations are
checked again when a cached document is used. Actual discovery/token/JWKS HTTP
connections always use the pinned transport. Discovery's authorization, token,
issuer, optional JWKS and optional UserInfo URLs must pass the network policy.
Browser authorization redirects are still browser requests; the server cannot
pin the browser's own DNS resolution. Nonempty saved discovery URLs must also
pass the syntax/literal-address policy, including disabled drafts. This does not
make an administrator-configured identity provider trustworthy or require all
provider endpoints to share a hostname.

## Delivery and compatibility

Unsafe stored webhook URLs and redirects produce a `permanent_fail` delivery,
without repeated requests to a prohibited destination. A retry revalidates DNS;
if a destination becomes private, retries stop. `attempts` counts dispatcher
iterations, including a policy-blocked iteration that opened no socket. Transient
DNS/TLS/network failures retain bounded retry behavior. Replay calls the same
guarded dispatcher; the existing replay response acknowledges processing, not
successful receiver delivery. Inspect the resulting delivery row for its outcome.

HTTP, private-network development endpoints, non-443 ports and redirecting URLs
will stop working on these paths after deployment. Use a public HTTPS test
receiver or isolated mocked transport tests. There is no production/private-IP
bypass flag. Existing records are retained and rechecked on use; no live endpoint
or SSO configuration was rewritten, and no credential was rotated by this change.
Unrelated webhook field validation and full delivery/outbox semantics remain
separate findings. Other application HTTP clients are not certified by this policy.

## Deployment and egress controls

The repository currently configures Vercel functions, but contains no outbound
firewall/IaC controls. This change does not configure or certify a hosting firewall.
Application address checks should be backed by deployment egress rules:

1. Deny application connections to private, loopback, link-local, multicast,
   reserved and metadata/service addresses for both IP families. Include any
   organization-internal networks using publicly numbered addresses. Deny direct
   access to platform control planes and metadata services.
2. Permit DNS only through trusted platform resolvers. Permit customer HTTPS
   delivery on TCP 443 through the intended application egress boundary. Preserve
   reviewed exceptions for the application's own database/cache/mail services;
   this transport is not their connection layer.
3. Where available, use a separately deployed outbound worker/subnet with this
   policy and enforce its egress restrictions independently of application code.
   Verify the actual hosting plan/network controls before claiming enforcement.
   Do not add an unrestricted proxy or fall back to global fetch to regain access.
4. Before deployment, review existing endpoint URLs and OIDC providers for the
   compatibility changes above. In staging, verify legitimate public provider
   discovery, JWT verification, signed delivery and replay, including TLS identity
   and timeouts. Controlled tests must use infrastructure owned for that purpose.
   Do not probe live internal/metadata endpoints as ordinary test cases.

Unit tests mock DNS, sockets and database execution. They check URL/IP variants,
mixed DNS answers, pinning, rebinding, redirects, retries, replay, limits and OIDC
credential-bearing requests. They do not establish real deployment routing,
firewall enforcement, TLS/provider availability or production receiver behavior.

## Primary references

- [Node HTTPS requests](https://nodejs.org/api/https.html#httpsrequestoptions-callback)
  and [connection lookup/address family options](https://nodejs.org/api/net.html#socketconnectoptions-connectlistener).
- [Node DNS lookup results](https://nodejs.org/api/dns.html#dnspromiseslookuphostname-options).
- [IANA IPv4 special-purpose registry](https://www.iana.org/assignments/iana-ipv4-special-registry/)
  and [IPv6 special-purpose registry](https://www.iana.org/assignments/iana-ipv6-special-registry/).

Review the conservative ranges against registry changes when updating the network
policy. The implementation uses native `node:net` address parsing/BlockList and
`node:https` with the existing JOSE custom-fetch hook; it adds no package dependency.
