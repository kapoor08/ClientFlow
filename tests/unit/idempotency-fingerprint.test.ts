// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  createIdempotencyFingerprint as fingerprint,
  isIdempotencyFingerprint,
  V1_CREATE_OPERATIONS,
  type IdempotencyOperation,
} from "@/server/api/idempotency-fingerprint";
const operation = V1_CREATE_OPERATIONS.clients;
describe("operation-bound canonical JSON fingerprints", () => {
  it("canonicalizes object ordering, whitespace, escapes and JavaScript JSON number representations", () => {
    const first = '{"name":"Ada","meta":{"b":[{"y":true,"x":1.0}],"a":null}}';
    const second = ' { "meta": {"a":null,"b":[{"x":1e0,"y":true}]}, "name":"\\u0041da" } ';
    expect(fingerprint(operation, first)).toBe(fingerprint(operation, second));
    expect(fingerprint(operation, first)).toMatch(/^op1:[a-f0-9]{64}$/);
  });
  it.each([
    ["[1,2]", "[2,1]"],
    ['{"a":1}', '{"a":"1"}'],
    ['{"a":null}', "{}"],
    ['{"a":false}', '{"a":0}'],
    ['{"A":1}', '{"a":1}'],
    ['"é"', '"é"'],
  ])("preserves meaningful payload differences: %s versus %s", (first, second) => {
    expect(fingerprint(operation, first)).not.toBe(fingerprint(operation, second));
  });
  it.each([
    { ...operation, method: "PUT" },
    { ...operation, method: "PATCH" },
    { ...operation, method: "DELETE" },
    V1_CREATE_OPERATIONS.projects,
    V1_CREATE_OPERATIONS.tasks,
    { ...operation, apiVersion: "v2", path: "/api/v2/clients" },
  ] satisfies IdempotencyOperation[])("separates operation $method $path", (other) => {
    expect(fingerprint(other, '{"name":"Same"}')).not.toBe(
      fingerprint(operation, '{"name":"Same"}'),
    );
  });
  it("uses JSON.parse's duplicate-key semantics without mutating prototype keys", () => {
    expect(fingerprint(operation, '{"a":0,"a":1}')).toBe(fingerprint(operation, '{"a":1}'));
    expect(fingerprint(operation, '{"__proto__":{"polluted":true},"constructor":1}')).toBe(
      fingerprint(operation, '{"constructor":1,"__proto__":{"polluted":true}}'),
    );
    expect(Object.prototype).not.toHaveProperty("polluted");
  });
  it.each(["", "not JSON", '{"x":}', "1e400", "[".repeat(102) + "0" + "]".repeat(102)])(
    "rejects invalid or excessive JSON before storage: %s",
    (body) => {
      expect(() => fingerprint(operation, body)).toThrow();
    },
  );
  it.each([
    null,
    { ...operation, method: "GET" },
    { ...operation, apiVersion: "v01" },
    { ...operation, path: "/api/v2/clients" },
    { ...operation, path: "/api/v1/clients?x=1" },
    { ...operation, path: "/api/v1/clients#x" },
    { ...operation, path: "/api/v1/clients/" },
    { ...operation, path: "/api/v1//clients" },
    { ...operation, path: "/api/v1/../clients" },
    { ...operation, path: "/api/v1/cli\\ents" },
    { ...operation, path: "/api/v1/cli\0ents" },
  ])("rejects noncanonical server operation descriptors", (value) => {
    expect(() => fingerprint(value as IdempotencyOperation, "{}")).toThrow();
  });
  it.each([null, undefined, "a".repeat(64), "op2:" + "a".repeat(64), "op1:invalid"])(
    "does not accept legacy/unknown fingerprint format %s",
    (value) => {
      expect(isIdempotencyFingerprint(value)).toBe(false);
    },
  );
});
