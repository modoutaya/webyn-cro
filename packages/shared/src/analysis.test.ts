import { describe, expect, it } from "vitest";
import { AnalyzeRequest } from "./analysis";

describe("AnalyzeRequest", () => {
  it("accepts http and https URLs", () => {
    expect(AnalyzeRequest.safeParse({ url: "https://shop.example/products/a" }).success).toBe(true);
    expect(AnalyzeRequest.safeParse({ url: "http://shop.example/products/a" }).success).toBe(true);
  });

  it.each(["file:///etc/passwd", "javascript:alert(1)", "ftp://shop.example/a", "not a url", ""])(
    "rejects %s",
    (url) => {
      expect(AnalyzeRequest.safeParse({ url }).success).toBe(false);
    },
  );

  it.each(["http://user:pass@shop.example/p", "https://user@shop.example/p"])(
    "rejects credentials in %s",
    (url) => {
      expect(AnalyzeRequest.safeParse({ url }).success).toBe(false);
    },
  );

  it("trims and normalizes the URL", () => {
    expect(AnalyzeRequest.parse({ url: "  https://Shop.Example/products/a  " }).url).toBe(
      "https://shop.example/products/a",
    );
  });

  it("rejects a missing url", () => {
    expect(AnalyzeRequest.safeParse({}).success).toBe(false);
  });
});
