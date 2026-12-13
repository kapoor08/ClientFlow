import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
const mocks = vi.hoisted(() => ({ home: vi.fn(), detail: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("@/server/auth/session", () => ({
  getServerSession: async () => ({ user: { id: "actor-a" } }),
}));
vi.mock("@/server/organization-settings", () => ({
  getOrganizationSettingsContextForUser: async () => ({ roleKey: "client" }),
}));
vi.mock("@/server/client-portal", () => ({
  getPortalHomeForUser: mocks.home,
  getPortalProjectDetailForUser: mocks.detail,
}));
import PortalHome from "@/app/(protected)/client-portal/page";
import PortalProject from "@/app/(protected)/client-portal/projects/[projectId]/page";

describe("CF-011: portal widgets obey read visibility", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  it.each([
    { projects: false, tasks: false, files: false },
    { projects: true, tasks: false, files: false },
    { projects: false, tasks: true, files: false },
    { projects: false, tasks: false, files: true },
  ])("home stats show only granted modules: %j", async (visibility) => {
    mocks.home.mockResolvedValue({
      visibility,
      orgName: "Agency",
      clientName: "Client A",
      totalProjects: 0,
      activeProjects: 0,
      openTasks: 0,
      overdueTasks: 0,
      totalFiles: 0,
      recentProjects: [],
    });
    render(await PortalHome());
    expect(!!screen.queryByText("Total Projects")).toBe(visibility.projects);
    expect(!!screen.queryByText("Open Tasks")).toBe(visibility.tasks);
    expect(!!screen.queryByText("Files Shared")).toBe(visibility.files);
  });
  it.each([
    { tasks: false, files: false },
    { tasks: true, files: false },
    { tasks: false, files: true },
    { tasks: true, files: true },
  ])("project tabs show only granted modules: %j", async (visibility) => {
    mocks.detail.mockResolvedValue({
      visibility,
      project: {
        id: "project-a",
        name: "Project A",
        status: "planning",
        description: "",
        dueDate: null,
        clientName: "Client A",
      },
      tasks: [],
      files: [],
    });
    render(await PortalProject({ params: Promise.resolve({ projectId: "project-a" }) }));
    expect(!!screen.queryByRole("heading", { name: "Tasks" })).toBe(visibility.tasks);
    expect(!!screen.queryByRole("heading", { name: "Files" })).toBe(visibility.files);
  });
});
