export const CLIENT_NOTE_TYPES = [
  { value: "general", label: "General" },
  { value: "meeting", label: "Meeting" },
  { value: "follow_up", label: "Follow-up" },
  { value: "internal", label: "Internal" },
  { value: "requirement", label: "Requirement" },
] as const;

export type ClientNoteTypeValue = (typeof CLIENT_NOTE_TYPES)[number]["value"];

// Compatibility export for presentation callers. Persistence records are
// server-owned and must pass through the explicit transport mapper.
export type { ClientNoteDto as ClientNote } from "@/shared/contracts/clients";
