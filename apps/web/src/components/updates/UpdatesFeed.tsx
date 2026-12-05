import { useProject } from "../../state/entities";
import { groupByProject, type UpdateStatus } from "./updates.logic";
import { UpdateRow, type UpdateTone } from "./UpdateRow";
import type { UpdateEntry } from "./useUpdates";

function SectionTitle({ title, count, dot }: { title: string; count: number; dot: string }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
      <span aria-hidden="true" className={`size-2 rounded-full ${dot}`} />
      {title}
      <span className="font-normal tabular-nums text-muted-foreground">{count}</span>
    </h2>
  );
}

/** Updates that want a decision: each one its own card. */
function Attention({
  title,
  dot,
  tone,
  entries,
}: {
  title: string;
  dot: string;
  tone: UpdateTone;
  entries: readonly UpdateEntry[];
}) {
  if (entries.length === 0) return null;
  return (
    <section data-update-section aria-label={title}>
      <SectionTitle title={title} count={entries.length} dot={dot} />
      <ul className="space-y-3">
        {entries.map((entry) => (
          <UpdateRow key={entry.key} entry={entry} tone={tone} />
        ))}
      </ul>
    </section>
  );
}

function ProjectGroup({
  group,
}: {
  group: ReturnType<typeof groupByProject<UpdateEntry>>[number];
}) {
  const project = useProject({
    environmentId: group.environmentId,
    projectId: group.projectId,
  });
  return (
    <div data-update-group>
      <h3 className="mb-1.5 px-1 text-xs font-semibold text-muted-foreground">
        {project?.title ?? "Project"}
      </h3>
      <ul className="divide-y overflow-hidden rounded-xl border bg-card/60">
        {group.entries.map((entry) => (
          <UpdateRow key={entry.key} entry={entry} tone="calm" />
        ))}
      </ul>
    </div>
  );
}

/** Updates that are only news: calm rows, gathered by project. */
function ByProject({
  title,
  dot,
  finished = false,
  entries,
}: {
  title: string;
  dot: string;
  finished?: boolean;
  entries: readonly UpdateEntry[];
}) {
  if (entries.length === 0) return null;
  return (
    <section data-update-section data-update-finished={finished || undefined} aria-label={title}>
      <SectionTitle title={title} count={entries.length} dot={dot} />
      <div className="space-y-4">
        {groupByProject(entries).map((group) => (
          <ProjectGroup key={group.key} group={group} />
        ))}
      </div>
    </section>
  );
}

/** Every unseen update, whatever waits on the user first. */
export function UpdatesFeed({ entries }: { entries: readonly UpdateEntry[] }) {
  const of = (status: UpdateStatus) => entries.filter((entry) => entry.status === status);
  return (
    <div className="space-y-8">
      <Attention title="Needs you" dot="bg-warning" tone="needs" entries={of("Needs you")} />
      <Attention title="Failed" dot="bg-destructive" tone="failed" entries={of("Failed")} />
      <ByProject title="Finished" dot="bg-success" finished entries={of("Done")} />
      <ByProject title="Running" dot="bg-info" entries={of("Running")} />
      <ByProject title="Logged" dot="bg-muted-foreground/40" finished entries={of("Logged")} />
    </div>
  );
}
