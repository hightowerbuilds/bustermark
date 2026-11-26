import { afterEach, expect, it, vi } from "vitest";
import { readRecentFiles, writeRecentFiles } from "./recent-files";
afterEach(() => vi.unstubAllGlobals());
it.each(["{", "null", "{}", '[{"path":1,"name":"file"}]', '[{"path":"/file"}]'])("recovers invalid preferences and preserves the original: %s", raw => {
  const setItem = vi.fn(); vi.stubGlobal("localStorage", { getItem: () => raw, setItem });
  expect(readRecentFiles()).toEqual([]);
  expect(setItem).toHaveBeenCalledWith("buster-recent-files-damaged", raw);
});
it("isolates denied reads and quota failures", () => {
  vi.stubGlobal("localStorage", { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("quota"); } });
  expect(readRecentFiles()).toEqual([]);
  expect(() => writeRecentFiles([{path: "/file", name: "file"}])).not.toThrow();
});
it("loads only bounded valid display records", () => {
  vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(Array.from({length: 30}, (_, i) => ({path: `/file${i}`, name: "file", extra: true}))) });
  expect(readRecentFiles()).toHaveLength(20);
  expect(readRecentFiles()[0]).toEqual({path: "/file0", name: "file"});
});
