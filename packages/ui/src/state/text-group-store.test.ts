import { expect, it } from "bun:test";
import { groupText, keepGroups, regroupText, textGroupsOf } from "./text-group-store";

it("records detected groups once and lets the user overrule them", () => {
  keepGroups("page", [["a", "b"]], ["c", "d"]);
  keepGroups("page", [["a", "b", "c"]], ["b", "e"]);
  expect(textGroupsOf("page")).toEqual({ apart: new Set(["c", "d", "e"]), joined: [["a", "b"]] });

  groupText("page", ["b", "c"], true);
  expect(textGroupsOf("page")).toEqual({ apart: new Set(["d", "e"]), joined: [["b", "c"]] });

  regroupText("page", ["c", "d"]);
  expect(textGroupsOf("page")).toEqual({ apart: new Set(["e"]), joined: [] });
  expect(textGroupsOf("other")).toEqual({ apart: new Set(), joined: [] });
});
