import { BlockList, isIP } from "node:net";

/**
 * Which network destinations the capture browser may reach.
 *
 * The analysed URL comes from an untrusted user and the page itself is untrusted: without this
 * policy, the server could be made to call internal services (SSRF), e.g. cloud metadata at
 * 169.254.169.254 or an admin service on the private network. Checks always run on the
 * *resolved* addresses, so DNS names and unusual IP spellings cannot get around them.
 */

const BLOCKED_RANGES: ReadonlyArray<[address: string, prefix: number, type: "ipv4" | "ipv6"]> = [
  ["0.0.0.0", 8, "ipv4"], // "this network"
  ["10.0.0.0", 8, "ipv4"], // private
  ["100.64.0.0", 10, "ipv4"], // carrier-grade NAT
  ["127.0.0.0", 8, "ipv4"], // loopback
  ["169.254.0.0", 16, "ipv4"], // link-local, cloud metadata (169.254.169.254)
  ["172.16.0.0", 12, "ipv4"], // private
  ["192.0.0.0", 24, "ipv4"], // IETF protocol assignments
  ["192.0.2.0", 24, "ipv4"], // documentation
  ["192.168.0.0", 16, "ipv4"], // private
  ["198.18.0.0", 15, "ipv4"], // benchmarking
  ["198.51.100.0", 24, "ipv4"], // documentation
  ["203.0.113.0", 24, "ipv4"], // documentation
  ["224.0.0.0", 4, "ipv4"], // multicast
  ["240.0.0.0", 4, "ipv4"], // reserved, broadcast
  ["::", 96, "ipv6"], // unspecified, loopback, deprecated IPv4-compatible (::127.0.0.1)
  ["::ffff:0:0:0", 96, "ipv6"], // IPv4-translated (SIIT, embeds an IPv4 address)
  ["64:ff9b::", 96, "ipv6"], // NAT64 (embeds an IPv4 address)
  ["64:ff9b:1::", 48, "ipv6"], // local-use NAT64 (embeds an IPv4 address)
  ["100::", 64, "ipv6"], // discard
  ["2001::", 23, "ipv6"], // IETF protocol assignments (Teredo, …)
  ["2001:db8::", 32, "ipv6"], // documentation
  ["2002::", 16, "ipv6"], // 6to4 (embeds an IPv4 address)
  ["fc00::", 7, "ipv6"], // unique local (private)
  ["fe80::", 10, "ipv6"], // link-local
  ["fec0::", 10, "ipv6"], // deprecated site-local (private)
  ["ff00::", 8, "ipv6"], // multicast
];

const blockList = new BlockList();
for (const [address, prefix, type] of BLOCKED_RANGES) blockList.addSubnet(address, prefix, type);

/** True when the address is a public unicast address. Mapped IPv4 (::ffff:a.b.c.d) is covered. */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return false;
  return !blockList.check(address, version === 4 ? "ipv4" : "ipv6");
}

/** Ports a product page may legitimately use. Other ports are a port-scanning vector. */
export const ALLOWED_PORTS: ReadonlySet<number> = new Set([80, 443]);

export type DestinationCheck = { allowed: true } | { allowed: false; reason: string };

/** Production policy: standard web ports only, and every resolved address must be public. */
export function checkDestination(port: number, addresses: readonly string[]): DestinationCheck {
  if (!ALLOWED_PORTS.has(port)) return { allowed: false, reason: `port ${port} is not allowed` };
  if (addresses.length === 0) return { allowed: false, reason: "no address" };
  const blocked = addresses.find((address) => !isPublicAddress(address));
  return blocked
    ? { allowed: false, reason: `address ${blocked} is not public` }
    : { allowed: true };
}
