import { describe, expect, it } from "vitest";
import { classifyEgressFailure, destinationKey } from "./capture";

describe("destinationKey", () => {
  it.each([
    ["https://shop.example/p", "shop.example:443"],
    ["http://shop.example/p", "shop.example:80"],
    ["http://127.0.0.1:8080/p", "127.0.0.1:8080"],
    ["http://[::1]:8080/p", "::1:8080"],
  ])("%s → %s", (url, key) => {
    expect(destinationKey(url)).toBe(key);
  });
});

describe("classifyEgressFailure", () => {
  const navigation = new Set(["shop.example:443"]);

  // The other outcomes are covered by the browser tests of capture.test.ts; a navigation whose
  // connection fails is not.
  it("returns UNREACHABLE when a navigation destination was unresolved or failed", () => {
    expect(
      classifyEgressFailure(
        [{ host: "shop.example", port: 443, outcome: "unresolved" }],
        navigation,
      ),
    ).toBe("UNREACHABLE");
    expect(
      classifyEgressFailure([{ host: "shop.example", port: 443, outcome: "failed" }], navigation),
    ).toBe("UNREACHABLE");
  });
});
