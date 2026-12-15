// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/auth/sign-in/fallback/route";

describe("native authentication fallback", () => {
  it("discards credentials and untrusted redirect/query input without reading or forwarding it", () => {
    const request = new Request(
      "https://app.example/auth/sign-in/fallback?redirectTo=https://attacker.invalid",
      {
        method: "POST",
        body: "password=synthetic-marker&email=fixture%40example.invalid",
      },
    );
    const read = vi.spyOn(request, "text");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const response = Reflect.apply(POST, undefined, [request]);
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe("/auth/sign-in?reason=javascript_required");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.body).toBeNull();
      expect(request.bodyUsed).toBe(false);
      expect(read).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });
});
