import { expect, it } from "vite-plus/test";

import { unsavedNoteInk } from "./noteSheetUnsaved";

it("keeps the newest unconfirmed ink in IndexedDB until it is cleared", async () => {
  const key = `test:${crypto.randomUUID()}`;
  const sheet = unsavedNoteInk(key);
  sheet.write("a");
  sheet.write("b");
  // The sheet mounted again (a reload) reads only after the earlier writes land.
  expect(await unsavedNoteInk(key).read()).toBe("b");
  sheet.write(null);
  expect(await sheet.read()).toBeNull();
});
