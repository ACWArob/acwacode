type ProjectPosition = {
  readonly id: string;
  readonly environmentId: string;
  readonly pinnedAt?: string | null | undefined;
};

export function projectOrderGroup(project: ProjectPosition) {
  return JSON.stringify([project.environmentId, project.pinnedAt != null]);
}

export function moveProject<T extends ProjectPosition>(
  projects: readonly T[],
  source: T,
  target: T,
) {
  const group = projectOrderGroup(source);
  if (source.id === target.id || group !== projectOrderGroup(target)) return;
  const ordered = projects.filter((project) => project.environmentId === source.environmentId);
  const from = ordered.indexOf(source);
  const to = ordered.indexOf(target);
  if (from < 0 || to < 0) return;
  ordered.splice(from, 1);
  ordered.splice(to, 0, source);
  return ordered.map((project) => project.id);
}

export function applyProjectOrder<T>(
  items: readonly T[],
  positions: (item: T) => readonly ProjectPosition[],
  orders: ReadonlyMap<string, readonly string[]>,
  pinned: (item: T) => boolean,
): T[] {
  const ranks = new Map(
    [...orders].map(([environment, ids]) => [
      environment,
      new Map(ids.map((id, index) => [id, index])),
    ]),
  );
  const sorted = items.toSorted((left, right) => Number(pinned(right)) - Number(pinned(left)));
  const slots = new Map<string, Array<{ index: number; item: T; rank: number }>>();
  sorted.forEach((item, index) => {
    const project = positions(item).find((candidate) => ranks.has(candidate.environmentId));
    if (!project) return;
    const key = JSON.stringify([project.environmentId, pinned(item)]);
    const bucket = slots.get(key) ?? [];
    bucket.push({
      index,
      item,
      rank: ranks.get(project.environmentId)?.get(project.id) ?? Infinity,
    });
    slots.set(key, bucket);
  });
  for (const bucket of slots.values()) {
    const reordered = bucket.toSorted((left, right) => left.rank - right.rank);
    bucket.forEach(({ index }, offset) => {
      sorted[index] = reordered[offset]!.item;
    });
  }
  return sorted;
}
