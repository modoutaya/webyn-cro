import { describe, expect, it } from "vitest";
import { checkDestination, isPublicAddress } from "./address-policy";

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "64:ff9b::a9fe:a9fe",
    "fd00::1",
    "fe80::1",
    "ff02::1",
    "2001:db8::1",
    // Deprecated or translated IPv6 forms that embed an internal IPv4 address, and site-local.
    "::127.0.0.1",
    "::7f00:1",
    "::ffff:0:7f00:1",
    "64:ff9b:1::7f00:1",
    "fec0::1",
  ])("blocks %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["93.184.215.14", "8.8.8.8", "172.32.0.1", "2606:4700::6810:84e5", "2a01:4f8::1"])(
    "allows %s",
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );

  it.each(["localhost", "2130706433", "0x7f.0.0.1", ""])(
    "rejects %j, which is not an IP address",
    (value) => {
      expect(isPublicAddress(value)).toBe(false);
    },
  );
});

describe("checkDestination", () => {
  it("allows a public address on a web port", () => {
    expect(checkDestination(443, ["93.184.215.14"])).toEqual({ allowed: true });
  });

  it("refuses non-web ports", () => {
    expect(checkDestination(22, ["93.184.215.14"])).toMatchObject({ allowed: false });
    expect(checkDestination(6379, ["93.184.215.14"])).toMatchObject({ allowed: false });
  });

  it("refuses when any resolved address is private (DNS answering both)", () => {
    expect(checkDestination(443, ["93.184.215.14", "10.0.0.5"])).toEqual({
      allowed: false,
      reason: "address 10.0.0.5 is not public",
    });
  });

  it("refuses when nothing was resolved", () => {
    expect(checkDestination(443, [])).toMatchObject({ allowed: false });
  });
});
