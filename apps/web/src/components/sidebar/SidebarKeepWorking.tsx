import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { RepeatIcon } from "lucide-react";
import { useId, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { environmentThreadShells } from "../../state/threads";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  KEEP_WORKING_DURATION_HOURS,
  KEEP_WORKING_NUDGE_CAP,
  KEEP_WORKING_WINDOW_HOURS,
  keepWorkingNudgeTotal,
  type KeepWorkingSession,
  latestTime,
  resolveKeepWorkingEnd,
  selectKeepWorkingThreads,
  startKeepWorkingSession,
} from "./keepWorking.logic";
import { stopKeepWorking } from "./keepWorkingRunner";
import { useKeepWorkingStore } from "./keepWorkingStore";

const CLOCK = "clock";

function useUntilLabel(endsAt: number): string {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return formatUpcomingTimestamp(new Date(endsAt).toISOString(), timestampFormat);
}

function KeepWorkingSetup({ onStarted }: { onStarted: () => void }) {
  const id = useId();
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const [windowHours, setWindowHours] = useState<number>(KEEP_WORKING_WINDOW_HOURS[0]);
  const [until, setUntil] = useState(String(KEEP_WORKING_DURATION_HOURS[0]));
  const [time, setTime] = useState("21:00");
  const [whenDone, setWhenDone] = useState<"stop" | "next">("stop");
  const [openedAt] = useState(() => new Date());
  const selectKeys = (now: number) =>
    selectKeepWorkingThreads(
      threads.map((thread) => ({
        key: threadKey({ environmentId: thread.environmentId, threadId: thread.id }),
        lastActiveAt: latestTime([
          thread.latestRun?.requestedAt,
          thread.latestRun?.startedAt,
          thread.latestRun?.completedAt,
          thread.latestUserMessageAt,
        ]),
      })),
      windowHours,
      now,
    );
  const resolveEnd = (now: Date) =>
    resolveKeepWorkingEnd(
      until === CLOCK ? { kind: "clock", time } : { kind: "hours", hours: Number(until) },
      now,
    );
  const count = selectKeys(openedAt.getTime()).length;
  const start = () => {
    const startedAt = new Date();
    const endsAt = resolveEnd(startedAt);
    const keys = selectKeys(startedAt.getTime());
    if (endsAt === null || keys.length === 0) return;
    useKeepWorkingStore.setState({
      session: startKeepWorkingSession(keys, windowHours, endsAt, whenDone === "next"),
    });
    onStarted();
  };

  return (
    <div className="flex flex-col gap-3">
      <PopoverTitle>Keep working</PopoverTitle>
      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground text-xs" id={`${id}-window`}>
          Threads active in the last
        </span>
        <ToggleGroup
          aria-labelledby={`${id}-window`}
          className="w-full *:flex-1"
          value={[String(windowHours)]}
          onValueChange={(next) => {
            const hours = KEEP_WORKING_WINDOW_HOURS.find((option) => String(option) === next[0]);
            if (hours !== undefined) setWindowHours(hours);
          }}
        >
          {KEEP_WORKING_WINDOW_HOURS.map((hours) => (
            <Toggle key={hours} value={String(hours)}>
              {hours} hours
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground text-xs" id={`${id}-until`}>
          Until
        </span>
        <ToggleGroup
          aria-labelledby={`${id}-until`}
          className="w-full *:flex-1"
          value={[until]}
          onValueChange={(next) => {
            if (next[0] !== undefined) setUntil(next[0]);
          }}
        >
          {KEEP_WORKING_DURATION_HOURS.map((hours) => (
            <Toggle key={hours} value={String(hours)}>
              {hours === 1 ? "1 hour" : `${hours} hours`}
            </Toggle>
          ))}
          <Toggle value={CLOCK}>A set time</Toggle>
        </ToggleGroup>
        {until === CLOCK ? (
          <Input
            nativeInput
            aria-label="Work until"
            size="compact"
            type="time"
            required
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-muted-foreground text-xs" id={`${id}-done`}>
          When an agent finishes
        </span>
        <ToggleGroup
          aria-labelledby={`${id}-done`}
          className="w-full *:flex-1"
          value={[whenDone]}
          onValueChange={(next) => {
            if (next[0] === "stop" || next[0] === "next") setWhenDone(next[0]);
          }}
        >
          <Toggle value="stop">Stop there</Toggle>
          <Toggle value="next">Take the next task</Toggle>
        </ToggleGroup>
      </div>
      <p className="text-muted-foreground text-xs">
        Each idle agent is asked once what is left, then told to continue while work remains, at
        most {KEEP_WORKING_NUDGE_CAP} times each. Approvals and questions still wait for you.
      </p>
      <Button size="sm" disabled={count === 0 || resolveEnd(openedAt) === null} onClick={start}>
        {count === 0
          ? "No threads to keep working"
          : `Start on ${count} ${count === 1 ? "thread" : "threads"}`}
      </Button>
    </div>
  );
}

function KeepWorkingStatus({ session }: { session: KeepWorkingSession }) {
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const until = useUntilLabel(session.endsAt);
  const titles = new Map(
    threads.map((thread) => [
      threadKey({ environmentId: thread.environmentId, threadId: thread.id }),
      thread.title,
    ]),
  );
  const total = keepWorkingNudgeTotal(session);

  return (
    <div className="flex flex-col gap-3">
      <PopoverTitle>Working until {until}</PopoverTitle>
      <p className="text-muted-foreground text-xs">
        {total === 1 ? "1 nudge" : `${total} nudges`} sent so far, at most {KEEP_WORKING_NUDGE_CAP}{" "}
        per thread.
      </p>
      <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-xs">
        {Object.entries(session.threads).map(([key, thread]) => (
          <li key={key} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate">{titles.get(key) ?? "Unavailable thread"}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {thread.note ?? "checking soon"} · {thread.nudges}/{KEEP_WORKING_NUDGE_CAP}
            </span>
          </li>
        ))}
      </ul>
      <Button size="sm" variant="outline" onClick={stopKeepWorking}>
        Stop
      </Button>
    </div>
  );
}

function KeepWorkingChipLabel({ endsAt }: { endsAt: number }) {
  return <span>Working until {useUntilLabel(endsAt)}</span>;
}

/** Sidebar footer control that keeps recently active agents going until a set time. */
export function SidebarKeepWorking() {
  const session = useKeepWorkingStore((state) => state.session);
  const [open, setOpen] = useState(false);

  return (
    <div className="flex items-center gap-1">
      <SidebarMenu className="min-w-0 flex-1">
        <SidebarMenuItem>
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger render={<SidebarMenuButton size="sm" />}>
              <RepeatIcon />
              {session === null ? (
                <span>Keep working</span>
              ) : (
                <KeepWorkingChipLabel endsAt={session.endsAt} />
              )}
            </PopoverTrigger>
            <PopoverPopup side="top" align="start" width="sm" padding="compact">
              {session === null ? (
                <KeepWorkingSetup onStarted={() => setOpen(false)} />
              ) : (
                <KeepWorkingStatus session={session} />
              )}
            </PopoverPopup>
          </Popover>
        </SidebarMenuItem>
      </SidebarMenu>
      {session === null ? null : (
        <span className="flex shrink-0 items-center gap-1 pr-1 text-2xs text-sidebar-muted-foreground">
          <span aria-hidden>·</span>
          <InlineButton tone="muted" onClick={stopKeepWorking}>
            Stop
          </InlineButton>
        </span>
      )}
    </div>
  );
}
