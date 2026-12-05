/** kotrai's default theme as CSS variables, following the system's light or dark setting. */
import { ACWA_THEME } from "@t3tools/shared/themePalettes";

const variables = (colors: Readonly<Record<string, string>>) =>
  Object.entries(colors)
    .map(([role, value]) => `--${role.replace(/[A-Z]/g, "-$&").toLowerCase()}:${value}`)
    .join(";");

export const themeCss = `:root{${variables(ACWA_THEME.colors)}}@media (prefers-color-scheme:dark){:root{${variables({ ...ACWA_THEME.colors, ...ACWA_THEME.variants?.dark })}}}`;
