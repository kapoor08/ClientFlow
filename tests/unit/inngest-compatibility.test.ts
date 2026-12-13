// @vitest-environment node

import { Inngest, EventSchemas } from "inngest";
import { describe, expect, it, vi } from "vitest";

describe("Inngest dependency compatibility", () => {
  it("validates the event API response using Zod's v3 compatibility entry", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ids: ["event-123"], status: 200 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const client = new Inngest({
      id: "dependency-compatibility-test",
      eventKey: "test-only-event-key",
      isDev: false,
      fetch,
      schemas: new EventSchemas().fromRecord<{
        "email/send.requested": { data: { to: string } };
      }>(),
    });

    await expect(
      client.send({ name: "email/send.requested", data: { to: "test@example.com" } }),
    ).resolves.toEqual({ ids: ["event-123"] });
    expect(fetch).toHaveBeenCalledOnce();
    const [, request] = fetch.mock.calls[0];
    expect(JSON.parse(String(request?.body))).toEqual([
      expect.objectContaining({
        name: "email/send.requested",
        data: { to: "test@example.com" },
      }),
    ]);
  });
});
