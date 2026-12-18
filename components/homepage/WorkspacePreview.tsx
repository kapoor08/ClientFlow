"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useDesktopScrollTrigger } from "@/hooks/use-desktop-scroll-trigger";
import {
  Check,
  Layers3,
  Circle,
  FolderKanban,
  LayoutDashboard,
  ListTodo,
  Receipt,
  MousePointer2,
  Users,
} from "lucide-react";
import styles from "./Landing.module.css";
import RollingNumber from "./RollingNumber";

gsap.registerPlugin(useGSAP);

const tabs = [
  { name: "Overview", icon: LayoutDashboard },
  { name: "Projects", icon: FolderKanban },
  { name: "Clients", icon: Users },
  { name: "Invoices", icon: Receipt },
] as const;
type Tab = (typeof tabs)[number]["name"];
const projects = [
  {
    name: "Brand identity",
    client: "Orbit Creative",
    tag: "Design",
    progress: 35,
    initials: "JL",
    color: "blue",
    task: "Explore visual directions",
    stage: "In progress",
  },
  {
    name: "Website relaunch",
    client: "Northstar Studio",
    tag: "Development",
    progress: 72,
    initials: "AM",
    color: "teal",
    task: "Build the landing page",
    stage: "In progress",
  },
  {
    name: "Summer campaign",
    client: "Bloom & Co.",
    tag: "Marketing",
    progress: 90,
    initials: "SK",
    color: "purple",
    task: "Review campaign assets",
    stage: "In review",
  },
  {
    name: "Client onboarding",
    client: "Forma Design",
    tag: "Strategy",
    progress: 100,
    initials: "JD",
    color: "amber",
    task: "Share the project brief",
    stage: "Complete",
  },
];

function ProjectCard({ project }: { project: (typeof projects)[number] }) {
  return (
    <div className={styles.projectCard}>
      <div className={styles.projectCardTop}>
        <span className={styles[project.color]}>{project.tag}</span>
      </div>
      <h4>{project.name}</h4>
      <p>{project.client}</p>
      <div className={styles.projectProgress}>
        <span>Progress</span>
        <span>
          <RollingNumber value={`${project.progress}%`} />
        </span>
      </div>
      <div className={styles.progressTrack}>
        <span data-progress-fill style={{ width: `${project.progress}%` }} />
      </div>
      <div className={styles.projectCardBottom}>
        <span className={`${styles.avatar} ${styles[project.color]}`}>{project.initials}</span>
        <span>
          <ListTodo size={14} /> {project.task}
        </span>
      </div>
    </div>
  );
}

export default function WorkspacePreview() {
  const [active, setActive] = useState<Tab>("Overview");
  const panel = useRef<HTMLDivElement>(null);
  const scrollTrigger = useDesktopScrollTrigger();
  useGSAP(
    () => {
      if (!scrollTrigger) return;
      const media = gsap.matchMedia();
      media.add("(min-width: 1000px) and (prefers-reduced-motion: no-preference)", () => {
        gsap.from(panel.current, {
          autoAlpha: 0,
          y: 8,
          duration: 0.35,
          ease: "power2.out",
          clearProps: "opacity,visibility,transform",
        });
        gsap.from(panel.current?.querySelectorAll("[data-progress-fill]") ?? [], {
          scaleX: 0,
          transformOrigin: "left center",
          duration: 1.15,
          stagger: 0.08,
          ease: "power3.out",
          scrollTrigger: { trigger: panel.current, start: "top 90%", once: true },
        });
      });
      return () => media.revert();
    },
    { scope: panel, dependencies: [active, scrollTrigger], revertOnUpdate: true },
  );
  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : (index + direction + tabs.length) % tabs.length;
    if (!direction && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    setActive(tabs[next].name);
    document.getElementById(`preview-tab-${tabs[next].name}`)?.focus();
  }
  return (
    <div id="workspace-preview" className={styles.previewSection}>
      <div className={styles.previewCaption}>
        <span>
          <span className={styles.tinyMark} /> Explore an example workspace
        </span>
        <span>INTERACTIVE PRODUCT PREVIEW</span>
      </div>
      <div className={styles.previewWindow} data-product-frame>
        <div className={styles.previewChrome}>
          <div>
            <i />
            <i />
            <i />
          </div>
          <span>
            Northstar Studio <span className={styles.demoLabel}>Example workspace</span>
          </span>
          <span className={styles.previewChromeRight}>clientflow / workspace</span>
        </div>
        <div className={styles.previewToolbar}>
          <div
            className={styles.previewTabs}
            role="tablist"
            aria-label="Explore the example workspace"
          >
            {tabs.map(({ name, icon: Icon }, index) => (
              <button
                key={name}
                id={`preview-tab-${name}`}
                role="tab"
                aria-selected={active === name}
                aria-controls="preview-panel"
                tabIndex={active === name ? 0 : -1}
                onClick={() => setActive(name)}
                onKeyDown={(event) => onTabKey(event, index)}
              >
                <Icon size={16} />
                {name}
              </button>
            ))}
          </div>
          <div className={styles.previewUser}>
            <span className={styles.avatar}>JD</span>
          </div>
        </div>
        <div
          ref={panel}
          className={styles.previewContent}
          role="tabpanel"
          id="preview-panel"
          aria-labelledby={`preview-tab-${active}`}
          tabIndex={0}
        >
          <div className={styles.previewHeading}>
            <div>
              <span className={styles.previewBreadcrumb}>Workspace / {active}</span>
              <h2>
                {active === "Overview"
                  ? "A good day to do great work."
                  : active === "Projects"
                    ? "Everything moving forward."
                    : active === "Clients"
                      ? "Good relationships. Great work."
                      : "Your work, accounted for."}
              </h2>
              <p>
                {active === "Overview"
                  ? "Here’s what’s happening at your studio."
                  : active === "Projects"
                    ? "One shared view of every project, from start to finish."
                    : active === "Clients"
                      ? "Keep your client details and their work together."
                      : "Keep track of what’s paid and what’s next."}
              </p>
            </div>
            <span className={styles.previewWorkspaceBadge}>
              Northstar Studio <Layers3 size={14} aria-hidden="true" />
            </span>
          </div>
          {active === "Overview" && (
            <>
              <div className={styles.previewMetrics}>
                {[
                  {
                    label: "Active projects",
                    value: "12",
                    note: "Across your workspace",
                    icon: FolderKanban,
                  },
                  {
                    label: "Client relationships",
                    value: "24",
                    note: "All in one place",
                    icon: Users,
                  },
                  { label: "Tasks completed", value: "86", note: "This month", icon: Check },
                  {
                    label: "Revenue received",
                    value: "$18,640",
                    note: "Paid invoices this month",
                    icon: Receipt,
                  },
                ].map(({ label, value, note, icon: Icon }) => (
                  <div key={label}>
                    <span>
                      {label}
                      <Icon size={16} />
                    </span>
                    <strong>
                      <RollingNumber value={value} />
                    </strong>
                    <small>{note}</small>
                  </div>
                ))}
              </div>
              <div className={styles.overviewGrid}>
                <div className={styles.overviewProjects}>
                  <div className={styles.panelHeading}>
                    <h3>Projects in motion</h3>
                    <button onClick={() => setActive("Projects")}>View projects</button>
                  </div>
                  {projects.slice(0, 3).map((project) => (
                    <div className={styles.projectRow} key={project.name}>
                      <span className={`${styles.projectSymbol} ${styles[project.color]}`}>
                        <FolderKanban size={19} />
                      </span>
                      <div>
                        <strong>{project.name}</strong>
                        <small>{project.client}</small>
                      </div>
                      <span className={styles.rowProgress}>
                        <span className={styles.progressTrack}>
                          <span data-progress-fill style={{ width: `${project.progress}%` }} />
                        </span>
                        <small>
                          <RollingNumber value={`${project.progress}%`} />
                        </small>
                      </span>
                      <span className={`${styles.avatar} ${styles[project.color]}`}>
                        {project.initials}
                      </span>
                    </div>
                  ))}
                </div>
                <div className={styles.activityPanel}>
                  <h3>The little wins add up.</h3>
                  <div className={styles.activityItem}>
                    <span>
                      <Check size={15} />
                    </span>
                    <div>
                      <strong>Homepage designs approved</strong>
                      <small>Website relaunch · Client review</small>
                    </div>
                  </div>
                  <div className={styles.activityItem}>
                    <span>
                      <Receipt size={15} />
                    </span>
                    <div>
                      <strong>Invoice marked as paid</strong>
                      <small>
                        Brand identity · <RollingNumber value="$2,400.00" />
                      </small>
                    </div>
                  </div>
                  <div className={styles.activityItem}>
                    <span>
                      <Users size={15} />
                    </span>
                    <div>
                      <strong>A new project, together</strong>
                      <small>Summer campaign · Team assigned</small>
                    </div>
                  </div>
                  <span className={styles.activityFootnote}>
                    A clearer view of your team’s progress.
                  </span>
                </div>
              </div>
            </>
          )}
          {active === "Projects" && (
            <div className={styles.projectBoard}>
              {["In progress", "In review", "Complete"].map((stage) => (
                <div className={styles.boardColumn} key={stage}>
                  <h3>
                    <Circle size={11} /> {stage}
                    <span>
                      <RollingNumber
                        value={projects.filter((project) => project.stage === stage).length}
                      />
                    </span>
                  </h3>
                  {projects
                    .filter((project) => project.stage === stage)
                    .map((project) => (
                      <ProjectCard key={project.name} project={project} />
                    ))}
                </div>
              ))}
            </div>
          )}
          {active === "Clients" && (
            <div>
              <p className={styles.tableScrollHint}>Swipe or scroll to see all columns.</p>
              <div
                className={styles.previewTableWrap}
                role="region"
                aria-label="Example client table"
                tabIndex={0}
              >
                <table className={styles.previewTable}>
                  <caption className="sr-only">Example client relationships</caption>
                  <thead>
                    <tr>
                      <th scope="col">Client</th>
                      <th scope="col">Project</th>
                      <th scope="col">Service</th>
                      <th scope="col">Relationship</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projects.map((project) => (
                      <tr key={project.client}>
                        <td>
                          <span className={`${styles.projectSymbol} ${styles[project.color]}`}>
                            <Users size={17} />
                          </span>
                          <strong>{project.client}</strong>
                        </td>
                        <td>{project.name}</td>
                        <td>{project.tag}</td>
                        <td>
                          <span className={styles.tableBadge}>Active</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {active === "Invoices" && (
            <div>
              <p className={styles.tableScrollHint}>Swipe or scroll to see all columns.</p>
              <div
                className={styles.previewTableWrap}
                role="region"
                aria-label="Example invoice table"
                tabIndex={0}
              >
                <table className={styles.previewTable}>
                  <caption className="sr-only">
                    Illustrative invoices, not actual transactions
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Invoice</th>
                      <th scope="col">Client</th>
                      <th scope="col">Amount</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projects.map((project, index) => (
                      <tr key={project.client}>
                        <td>
                          <span className={`${styles.projectSymbol} ${styles.blue}`}>
                            <Receipt size={17} />
                          </span>
                          <strong>CF-102{index + 1}</strong>
                        </td>
                        <td>{project.client}</td>
                        <td>
                          <RollingNumber
                            value={["$2,400.00", "$4,800.00", "$1,650.00", "$900.00"][index]}
                          />
                        </td>
                        <td>
                          <span
                            className={index === 1 ? styles.tableBadgePending : styles.tableBadge}
                          >
                            {index === 1 ? "Sent" : "Paid"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        <div className={styles.previewFootnote}>
          <span>
            <MousePointer2 size={13} /> Sample data. Try the tabs to explore.
          </span>
          <span>Illustrative data</span>
        </div>
      </div>
    </div>
  );
}
