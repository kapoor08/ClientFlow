import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), reply: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => mocks }));
vi.mock("@/server/actions/support", () => ({ replyToTicketAction: mocks.reply }));
vi.mock("@/core/infrastructure/workspace-fetch", () => ({
  bindWorkspaceAction: (fn: unknown) => fn,
  workspaceUrl: (url: string) => url,
}));
import { TicketThread } from "@/components/support/TicketThread";
import type { PortalTicketMessage } from "@/server/support";
const streams: Stream[] = [];
class Stream {
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(readonly url: string) {
    streams.push(this);
  }
}
const message = (id: string): PortalTicketMessage => ({
  id,
  authorName: "Ada",
  authorRole: "client",
  body: `Message ${id}`,
  createdAt: new Date("2026-01-01T00:00:00.123Z"),
});
beforeEach(() => {
  streams.length = 0;
  vi.clearAllMocks();
  vi.stubGlobal("EventSource", Stream);
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
describe("support history controls", () => {
  it("resumes after the exact database position and preserves drafts across windows", () => {
    const props = {
      ticketId: "ticket",
      initialMessages: [message("latest")],
      isClosed: false,
      streamPosition: { at: "2026-01-01T00:00:00.123456", id: "latest" },
    };
    const view = render(<TicketThread {...props} />);
    const url = new URL(streams[0].url, "http://localhost");
    expect(url.searchParams.get("afterAt")).toBe(props.streamPosition.at);
    expect(url.searchParams.get("afterId")).toBe("latest");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Draft reply" } });
    view.rerender(
      <TicketThread {...props} historyCursor="older" initialMessages={[message("older")]} />,
    );
    expect(streams).toHaveLength(1);
    expect(streams[0].close).toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("Draft reply");
    expect(screen.queryByText("Message latest")).not.toBeInTheDocument();
    expect(screen.getByText("Message older")).toBeInTheDocument();
    view.unmount();
  });
  it("bounds live messages, deduplicates events and offers an explicit refresh", () => {
    const initial = Array.from({ length: 50 }, (_, i) => message(`initial-${i}`));
    const view = render(<TicketThread ticketId="ticket" initialMessages={initial} isClosed />);
    act(() => {
      streams[0].onmessage?.({ data: JSON.stringify(initial[0]) });
      for (let i = 0; i < 51; i++)
        streams[0].onmessage?.({ data: JSON.stringify(message(`live-${i}`)) });
    });
    expect(screen.getAllByText(/^Message /)).toHaveLength(100);
    expect(screen.queryByText("Message live-50")).not.toBeInTheDocument();
    expect(streams[0].close).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh messages" }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    view.rerender(
      <TicketThread ticketId="ticket" initialMessages={[message("refreshed")]} isClosed />,
    );
    expect(screen.getAllByText(/^Message /)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Refresh messages" })).not.toBeInTheDocument();
    view.unmount();
  });
});
