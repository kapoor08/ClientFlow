// @vitest-environment node
import { resolve } from "node:path";
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const eslint = new ESLint();
const browser = "components/tables/ClientsTable.tsx";
const contract = "shared/contracts/clients.ts";
const rule = "clientflow-layers/client-contracts";

// Load the actual Next/TypeScript ESLint config once; cold filesystem setup is
// separate from the bounded per-case rule assertions below.
beforeAll(async () => {
  await eslint.calculateConfigForFile(resolve(browser));
}, 90000);

describe("CF-097 actual ESLint layer enforcement", () => {
  it.each([
    [
      browser,
      'import type { ClientListItem } from "@/server/clients"; export type Row = ClientListItem;',
    ],
    ["core/clients/entity.ts", 'export type { ClientListItem } from "../../server/clients";'],
    [
      "core/clients/entity.ts",
      'import type { clients } from "../../db/schema"; export type Row = typeof clients;',
    ],
    [browser, 'export type Row = import("@/server/clients").ClientListItem;'],
    [browser, 'export const load = () => import("@/server/clients");'],
    [browser, 'export const load = () => require("@/db/schema");'],
    [browser, 'const name = "@/server/clients"; export const load = () => import(name);'],
    [contract, 'import type { ReactNode } from "react"; export type Row = ReactNode;'],
    [contract, 'export type { ClientListItem } from "../../server/clients";'],
    [contract, 'export { clientFormSchema } from "@/schemas/clients";'],
    [contract, 'export type { ClientListItem } from "@/shared/contracts/../../server/clients";'],
    [browser, 'export type { ClientListItem } from "@/core/../server/clients";'],
    [
      "components/clients/ClientNotesSection.tsx",
      'import type { ClientNoteRecord } from "@/server/client-notes"; export type Note = ClientNoteRecord;',
    ],
    ["components/clients/ClientDetailCard.tsx", 'export { db } from "@/server/db/client";'],
    [
      "components/clients/ClientLinkedProjects.tsx",
      'export { addClientNoteAction } from "@/server/actions/client-notes";',
    ],
    ["core/clients/entity.ts", 'export { readFile } from "fs/promises";'],
    ["core/clients/entity.ts", 'export { Pool } from "pg/lib/index";'],
    ["core/clients/entity.ts", 'export { sql } from "../../node_modules/drizzle-orm";'],
  ])(
    "rejects persistence/framework bypasses in %s",
    async (file, code) => {
      const [result] = await eslint.lintText(code, { filePath: resolve(file) });
      expect(result.messages.some((message) => message.fatal)).toBe(false);
      expect(
        result.messages.some((message) => message.ruleId === rule && message.severity === 2),
      ).toBe(true);
    },
    30000,
  );
  it.each([
    [
      browser,
      'import type { ClientListItemDto } from "@/shared/contracts/clients"; export type Row = ClientListItemDto;',
    ],
    [browser, 'export { loadMoreClientsAction } from "@/server/actions/clients";'],
    [
      "components/clients/ClientNotesSection.tsx",
      'export { addClientNoteAction } from "@/server/actions/client-notes";',
    ],
    [
      "components/clients/ClientNotesSection.tsx",
      'import type { ClientNoteDto } from "@/shared/contracts/clients"; export type Note = ClientNoteDto;',
    ],
    [
      contract,
      'import type { ClientStatus } from "./clients"; export type Row = { status: ClientStatus; createdAt: string };',
    ],
    [contract, 'export type Row = import("./clients").ClientStatus;'],
    ["app/(protected)/clients/index.tsx", 'export { listClientsForUser } from "@/server/clients";'],
  ])(
    "permits reviewed dependencies in %s",
    async (file, code) => {
      const [result] = await eslint.lintText(code, { filePath: resolve(file) });
      expect(result.messages.some((message) => message.fatal)).toBe(false);
      expect(result.messages.filter((message) => message.ruleId === rule)).toEqual([]);
    },
    30000,
  );
});
