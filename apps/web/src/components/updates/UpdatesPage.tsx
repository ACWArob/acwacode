import { useNavigate, useSearch } from "@tanstack/react-router";
import { CheckCheckIcon, MaximizeIcon, Undo2Icon, InboxIcon } from "lucide-react";
import { useRef } from "react";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { isFinishedUpdate } from "./updates.logic";
import { UpdatesCards } from "./UpdatesCards";
import { UpdatesFeed } from "./UpdatesFeed";
import { UpdatesInbox } from "./UpdatesInbox";
import { Pressable, slideAway } from "./UpdatesMotion";
import { useUpdates, useUpdatesState } from "./useUpdates";

const summaryParts = [
  ["Needs you", "need you"],
  ["Failed", "failed"],
  ["Done", "finished"],
  ["Running", "running"],
] as const;

export function UpdatesPage() {
  const updates = useUpdates();
  const undo = useUpdatesState((state) => state.undo);
  const restore = useUpdatesState((state) => state.restore);
  const dismiss = useUpdatesState((state) => state.dismiss);
  const view = useUpdatesState((state) => state.view);
  const setView = useUpdatesState((state) => state.setView);
  const page = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const fullScreen = useSearch({
    from: "/_chat/updates",
    select: (search) => search.focus ?? false,
  });
  const setFullScreen = (focus: boolean) =>
    void navigate({ to: "/updates", search: focus ? { focus } : {}, replace: !focus });
  const finished = updates.filter(isFinishedUpdate);
  const cards = view === "cards";
  const summary = summaryParts
    .map(([status, label]) => {
      const count = updates.filter((update) => update.status === status).length;
      return count > 0 ? `${count} ${label}` : "";
    })
    .filter(Boolean)
    .join(" · ");
  return (
    <main
      ref={page}
      className={`min-h-0 flex-1 overflow-x-hidden scrollbar-gutter-both ${
        cards ? "flex flex-col overflow-y-hidden" : "overflow-y-auto"
      }`}
    >
      <div
        className={
          cards
            ? "mx-auto w-full max-w-3xl px-3 pb-3 pt-4 sm:px-5 sm:pt-6"
            : "mx-auto max-w-2xl p-4 pt-8 sm:px-8 sm:pt-12"
        }
      >
        <header className={cards ? undefined : "mb-8 space-y-4"}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">Updates</h1>
              <p aria-live="polite" className="mt-1 text-sm tabular-nums text-muted-foreground">
                {summary || "Nothing waiting"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ToggleGroup
                aria-label="Updates view"
                value={[view]}
                onValueChange={(next) => {
                  if (next[0] === "cards" || next[0] === "feed" || next[0] === "inbox") {
                    setView(next[0]);
                  }
                }}
              >
                <Toggle value="cards">Cards</Toggle>
                <Toggle value="feed">Feed</Toggle>
                <Toggle value="inbox">Inbox</Toggle>
              </ToggleGroup>
              <Pressable>
                <Button variant="outline" size="sm" onClick={() => setFullScreen(true)}>
                  <MaximizeIcon /> Full screen
                  <kbd className="text-muted-foreground pointer-coarse:hidden">F</kbd>
                </Button>
              </Pressable>
            </div>
          </div>
          {!cards && (
            <div className="flex flex-wrap gap-2 border-t pt-4">
              <Pressable>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={finished.length === 0}
                  onClick={() =>
                    slideAway(
                      [
                        ...(page.current?.querySelectorAll<HTMLElement>("[data-update-finished]") ??
                          []),
                      ],
                      () => dismiss(...finished),
                    )
                  }
                >
                  <CheckCheckIcon /> Mark all finished as seen
                </Button>
              </Pressable>
              <Pressable>
                <Button variant="ghost" size="sm" disabled={!undo} onClick={restore}>
                  <Undo2Icon /> Undo seen
                </Button>
              </Pressable>
            </div>
          )}
        </header>
        {view === "inbox" && <UpdatesInbox entries={updates} />}
        {view === "feed" &&
          (updates.length === 0 ? (
            <div className="rounded-2xl border border-dashed p-8 text-center text-muted-foreground">
              <InboxIcon className="mx-auto mb-3 size-5" />
              <p>You’re caught up. New replies from your agents show up here.</p>
            </div>
          ) : (
            <UpdatesFeed entries={updates} />
          ))}
      </div>
      <UpdatesCards
        entries={updates}
        inline={cards}
        fullScreen={fullScreen}
        onFullScreenChange={setFullScreen}
      />
    </main>
  );
}
