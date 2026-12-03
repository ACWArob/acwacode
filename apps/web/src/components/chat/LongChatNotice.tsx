import type { ScopedThreadRef } from "@t3tools/contracts";
import { ArchiveIcon } from "lucide-react";

import { openFileLink } from "../../cabinet/board/openFileLink";
import { TimelineSystemDivider } from "./TimelineSystemDivider";

export function EarlierContextDivider(props: { threadRef: ScopedThreadRef; filePath: string }) {
  return (
    <TimelineSystemDivider
      label="Earlier context saved"
      icon={ArchiveIcon}
      actionLabel="Open transcript"
      onAction={() => openFileLink(props.threadRef, props.filePath, 1)}
    />
  );
}
