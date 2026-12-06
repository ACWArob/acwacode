import { expect, it } from "vite-plus/test";
import { applyProjectOrder, moveProject } from "./projectOrder";

it("moves either direction only within one environment and pin group", () => {
  const projects = [
    { id: "p", environmentId: "mac", pinnedAt: "now" },
    { id: "a", environmentId: "mac" },
    { id: "r", environmentId: "remote" },
    { id: "b", environmentId: "mac" },
    { id: "c", environmentId: "mac" },
  ];
  expect(moveProject(projects, projects[1]!, projects[4]!)).toEqual(["p", "b", "c", "a"]);
  expect(moveProject(projects, projects[4]!, projects[1]!)).toEqual(["p", "c", "a", "b"]);
  expect(moveProject(projects, projects[1]!, projects[0]!)).toBeUndefined();
  expect(moveProject(projects, projects[1]!, projects[2]!)).toBeUndefined();
});

it("applies each server's order in its own slots and keeps pinned projects first", () => {
  const projects = [
    { id: "a", environmentId: "mac" },
    { id: "r", environmentId: "remote" },
    { id: "b", environmentId: "mac" },
    { id: "p", environmentId: "mac", pinned: true },
  ];
  const orders = new Map([
    ["mac", ["b", "p", "a"]],
    ["remote", ["r"]],
  ]);
  expect(
    applyProjectOrder(
      projects,
      (project) => [project],
      orders,
      (project) => project.pinned === true,
    ).map((project) => project.id),
  ).toEqual(["p", "b", "r", "a"]);
});
