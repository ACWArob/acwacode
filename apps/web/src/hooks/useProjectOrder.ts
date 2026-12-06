import { useServerConfigs } from "../state/entities";

export function useProjectOrders() {
  const configs = useServerConfigs();
  return new Map(
    [...configs].flatMap(([environmentId, config]) =>
      config.settings?.projectOrder?.length
        ? [[environmentId, config.settings.projectOrder] as const]
        : [],
    ),
  );
}
