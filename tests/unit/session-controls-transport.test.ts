// @vitest-environment node
import { createServer, type RequestListener } from "node:http";
import { request } from "@playwright/test";
import { describe, expect, it } from "vitest";
import { readSessionControls } from "../helpers/session-controls-read";

async function withServer(handler: RequestListener, verify: (origin: string) => Promise<void>) {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Local fixture unavailable.");
    await verify(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

describe("session-controls browser transport", () => {
  it("retries a reset connection and still requires a real response", async () => {
    let attempts = 0;
    await withServer(
      (req, res) => {
        attempts++;
        if (attempts === 1) {
          req.socket.destroy();
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ sessions: [] }));
      },
      async (origin) => {
        const context = await request.newContext();
        try {
          const response = await readSessionControls(context, origin);
          expect(response.status()).toBe(200);
          expect(await response.json()).toEqual({ sessions: [] });
          expect(attempts).toBe(2);
        } finally {
          await context.dispose();
        }
      },
    );
  });

  it.each([401, 403, 500])("preserves HTTP %i without retrying it", async (status) => {
    let attempts = 0;
    await withServer(
      (_req, res) => {
        attempts++;
        res.writeHead(status);
        res.end();
      },
      async (origin) => {
        const context = await request.newContext();
        try {
          expect((await readSessionControls(context, origin)).status()).toBe(status);
          expect(attempts).toBe(1);
        } finally {
          await context.dispose();
        }
      },
    );
  });

  it("fails after two retries with no raw request-header disclosure", async () => {
    let attempts = 0;
    await withServer(
      (req) => {
        attempts++;
        req.socket.destroy();
      },
      async (origin) => {
        const context = await request.newContext({
          extraHTTPHeaders: { "X-Test-Private": "fixture-private-header" },
        });
        try {
          await expect(readSessionControls(context, origin)).rejects.toThrow(
            /^Session controls request failed after bounded transport retries\.$/,
          );
          expect(attempts).toBe(3);
        } finally {
          await context.dispose();
        }
      },
    );
  });
});
