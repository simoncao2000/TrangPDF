import { expect, test } from "bun:test";
import { fileToRecord, recordToFile } from "./handoff";

test("handoff records round-trip file metadata and bytes", async () => {
  const original = new File(["payload"], "payload.pdf", {
    type: "application/pdf",
    lastModified: 123456,
  });
  const restored = recordToFile(await fileToRecord(original));

  expect(restored.name).toBe(original.name);
  expect(restored.type).toBe(original.type);
  expect(restored.lastModified).toBe(original.lastModified);
  expect(await restored.text()).toBe(await original.text());
});
