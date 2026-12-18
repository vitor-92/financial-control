import { describe, expect, it } from "vitest";
import { intersectAccounts, parseScope, scopeKey } from "./scope";

describe("parseScope", () => {
  it("round-trips every kind", () => {
    for (const key of ["all", "manual", "conn:9f1c-item", "acc:acc_1"]) expect(scopeKey(parseScope(key))).toBe(key);
  });

  it("falls back to the consolidated view for anything unknown or malformed", () => {
    for (const raw of [undefined, null, "", "everything", "conn:", "acc:", "conn:a b", "acc:x;drop", `acc:${"x".repeat(101)}`]) {
      expect(parseScope(raw)).toEqual({ kind: "all" });
    }
  });
});

describe("intersectAccounts", () => {
  it("no filter keeps the scope", () => {
    expect(intersectAccounts(null, undefined)).toBeNull();
    expect(intersectAccounts(["a", "b"], undefined)).toEqual(["a", "b"]);
  });

  it("a filter inside the scope narrows to that account", () => {
    expect(intersectAccounts(null, "a")).toEqual(["a"]);
    expect(intersectAccounts(["a", "b"], "b")).toEqual(["b"]);
  });

  it("a filter outside the scope never widens it", () => {
    expect(intersectAccounts(["a"], "z")).toEqual([]);
  });
});
