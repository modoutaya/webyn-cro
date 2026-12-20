import { once } from "node:events";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { parseConnectTarget, startEgressProxy, type EgressProxy } from "./egress-proxy";

/** Local upstream server standing in for a website; counts the requests it receives. */
let upstream: http.Server;
let upstreamPort = 0;
let upstreamHits = 0;

beforeAll(async () => {
  upstream = http.createServer((request, response) => {
    upstreamHits += 1;
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(`upstream saw host=${request.headers.host} path=${request.url}`);
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  upstreamPort = (upstream.address() as AddressInfo).port;
});
afterAll(async () => {
  upstream.close();
  await once(upstream, "close");
});

let proxy: EgressProxy | undefined;
afterEach(async () => {
  await proxy?.close();
  proxy = undefined;
  upstreamHits = 0;
});

/** Test policy: only the upstream port is allowed (all fixtures live on 127.0.0.1). */
const allowUpstreamOnly = (port: number) =>
  port === upstreamPort
    ? ({ allowed: true } as const)
    : ({ allowed: false, reason: `port ${port} blocked` } as const);

const proxyPort = (p: EgressProxy) => Number(new URL(p.url).port);

/** Plain HTTP through the proxy: absolute URL in the request line. "cut": connection cut. */
const httpViaProxy = (p: EgressProxy, url: string) =>
  new Promise<{ status: number | "cut"; body: string }>((resolve) => {
    const request = http.request(
      { host: "127.0.0.1", port: proxyPort(p), path: url, headers: { host: new URL(url).host } },
      (response) => {
        let body = "";
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    request.on("error", () => resolve({ status: "cut", body: "" }));
    request.end();
  });

/** CONNECT tunnel request; resolves with the proxy's status code, or "cut". */
const connectViaProxy = (p: EgressProxy, target: string) =>
  new Promise<number | "cut">((resolve) => {
    const request = http.request({
      host: "127.0.0.1",
      port: proxyPort(p),
      method: "CONNECT",
      path: target,
    });
    request.on("connect", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode ?? 0);
    });
    request.on("response", (response) => resolve(response.statusCode ?? 0));
    request.on("error", () => resolve("cut"));
    request.end();
  });

describe("startEgressProxy", () => {
  it("relays an allowed plain HTTP request with the original Host header", async () => {
    proxy = await startEgressProxy({ check: allowUpstreamOnly });
    const result = await httpViaProxy(proxy, `http://127.0.0.1:${upstreamPort}/products/a?x=1`);
    expect(result.status).toBe(200);
    expect(result.body).toBe(`upstream saw host=127.0.0.1:${upstreamPort} path=/products/a?x=1`);
    expect(proxy.events).toEqual([{ host: "127.0.0.1", port: upstreamPort, outcome: "allowed" }]);
  });

  it("refuses a blocked destination by cutting the connection, without contacting it", async () => {
    proxy = await startEgressProxy({ check: allowUpstreamOnly });
    const result = await httpViaProxy(proxy, `http://127.0.0.1:1/internal`);
    expect(result.status).toBe("cut");
    expect(upstreamHits).toBe(0);
    expect(proxy.events[0]).toMatchObject({ outcome: "blocked", port: 1 });
  });

  it("opens a CONNECT tunnel only to allowed destinations", async () => {
    proxy = await startEgressProxy({ check: allowUpstreamOnly });
    expect(await connectViaProxy(proxy, `127.0.0.1:${upstreamPort}`)).toBe(200);
    expect(await connectViaProxy(proxy, "127.0.0.1:22")).toBe("cut");
    expect(proxy.events.map((event) => event.outcome)).toEqual(["allowed", "blocked"]);
  });

  it("does not record a normally closed tunnel as failed", async () => {
    proxy = await startEgressProxy({ check: allowUpstreamOnly });
    expect(await connectViaProxy(proxy, `127.0.0.1:${upstreamPort}`)).toBe(200);
    await wait(50); // let the close propagate
    expect(proxy.events.map((event) => event.outcome)).toEqual(["allowed"]);
  });

  it("records a destination that refuses the connection as failed", async () => {
    // Allowed by the test policy, but nothing listens on port 1.
    proxy = await startEgressProxy({ check: () => ({ allowed: true }) });
    expect(await connectViaProxy(proxy, "127.0.0.1:1")).toBe("cut");
    expect(proxy.events.map((event) => event.outcome)).toEqual(["allowed", "failed"]);
  });

  it("checks the resolved addresses, not the hostname", async () => {
    // A public-looking name resolving to an internal address (the classic SSRF trick).
    proxy = await startEgressProxy({
      resolve: async () => ["169.254.169.254"],
    });
    const result = await httpViaProxy(proxy, "http://metadata.attacker.example/latest");
    expect(result.status).toBe("cut");
    expect(proxy.events[0]).toMatchObject({
      host: "metadata.attacker.example",
      outcome: "blocked",
      reason: "address 169.254.169.254 is not public",
    });
  });

  it("connects to the address it checked (no second DNS lookup)", async () => {
    let lookups = 0;
    proxy = await startEgressProxy({
      check: allowUpstreamOnly,
      resolve: async () => {
        lookups += 1;
        return ["127.0.0.1"];
      },
    });
    const result = await httpViaProxy(proxy, `http://shop.example:${upstreamPort}/p`);
    expect(result.status).toBe(200);
    expect(result.body).toContain(`host=shop.example:${upstreamPort}`);
    expect(lookups).toBe(1);
  });

  it("reports an unresolvable host", async () => {
    proxy = await startEgressProxy({
      resolve: async () => {
        throw new Error("getaddrinfo ENOTFOUND nowhere.invalid");
      },
    });
    const result = await httpViaProxy(proxy, "http://nowhere.invalid/");
    expect(result.status).toBe("cut");
    expect(proxy.events[0]).toMatchObject({ host: "nowhere.invalid", outcome: "unresolved" });
  });

  it("relays a plain HTTP body that pauses longer than the connect timeout", async () => {
    const slow = http.createServer((_request, response) => {
      response.writeHead(200);
      response.write("part1");
      setTimeout(() => response.end("part2"), 300);
    });
    slow.listen(0, "127.0.0.1");
    await once(slow, "listening");
    const slowPort = (slow.address() as AddressInfo).port;
    proxy = await startEgressProxy({ check: () => ({ allowed: true }), connectTimeoutMs: 100 });
    const result = await httpViaProxy(proxy, `http://127.0.0.1:${slowPort}/`);
    expect(result.body).toBe("part1part2");
    slow.close();
    await once(slow, "close");
  });

  it("connects to the IPv4 address when DNS answers IPv6 first", async () => {
    // Many servers (Docker by default) have no IPv6: trying "::1" first would fail.
    proxy = await startEgressProxy({
      check: allowUpstreamOnly,
      resolve: async () => ["::1", "127.0.0.1"],
    });
    const result = await httpViaProxy(proxy, `http://dual.example:${upstreamPort}/`);
    expect(result.status).toBe(200);
  });

  it("opens no connection when close() happens while resolving", async () => {
    let dials = 0;
    const target = net.createServer((socket) => {
      dials += 1;
      socket.destroy();
    });
    target.listen(0, "127.0.0.1");
    await once(target, "listening");
    proxy = await startEgressProxy({
      check: () => ({ allowed: true }),
      resolve: async () => {
        await wait(200);
        return ["127.0.0.1"];
      },
    });
    const client = net.connect(proxyPort(proxy), "127.0.0.1");
    client.on("error", () => undefined);
    await once(client, "connect");
    client.write(`CONNECT slow.example:${(target.address() as AddressInfo).port} HTTP/1.1\r\n\r\n`);
    await wait(50);
    await proxy.close();
    await wait(300);
    expect(dials).toBe(0);
    target.close();
    await once(target, "close");
  });

  it("uses the production policy by default (blocks loopback)", async () => {
    proxy = await startEgressProxy();
    const result = await httpViaProxy(proxy, `http://127.0.0.1:${upstreamPort}/`);
    expect(result.status).toBe("cut");
    expect(upstreamHits).toBe(0);
  });
});

describe("parseConnectTarget", () => {
  it.each([
    ["shop.example:443", { host: "shop.example", port: 443 }],
    // Regression: parsing "http://shop.example:80" as a URL drops port 80 (default port).
    ["shop.example:80", { host: "shop.example", port: 80 }],
    ["shop.example:8080", { host: "shop.example", port: 8080 }],
    ["93.184.215.14:443", { host: "93.184.215.14", port: 443 }],
    ["[2606:4700::6810:84e5]:443", { host: "2606:4700::6810:84e5", port: 443 }],
  ])("parses %s", (target, expected) => {
    expect(parseConnectTarget(target)).toEqual(expected);
  });

  it.each([
    "shop.example",
    "shop.example:",
    ":443",
    "shop.example:0",
    "shop.example:70000",
    "a:b:443",
    "",
  ])("rejects %j", (target) => {
    expect(parseConnectTarget(target)).toBeNull();
  });
});

describe("CONNECT tunnel closing", () => {
  /** Opens a tunnel through the proxy to a raw TCP server; returns both ends. */
  const openTunnel = async () => {
    let websiteSide: net.Socket | undefined;
    const closed = { chromium: false, website: false };
    const website = net.createServer((socket) => {
      websiteSide = socket;
      socket.on("error", () => undefined);
      socket.on("close", () => (closed.website = true));
      socket.resume();
    });
    website.listen(0, "127.0.0.1");
    await once(website, "listening");
    const websitePort = (website.address() as AddressInfo).port;
    const tunnelProxy = await startEgressProxy({ check: () => ({ allowed: true }) });
    const chromiumSide = net.connect(Number(new URL(tunnelProxy.url).port), "127.0.0.1");
    chromiumSide.on("error", () => undefined);
    chromiumSide.on("close", () => (closed.chromium = true));
    chromiumSide.resume();
    await once(chromiumSide, "connect");
    chromiumSide.write(`CONNECT 127.0.0.1:${websitePort} HTTP/1.1\r\n\r\n`);
    await wait(100);
    chromiumSide.write("hello");
    await wait(50);
    const cleanup = async () => {
      chromiumSide.destroy();
      await tunnelProxy.close();
      website.close();
      await once(website, "close");
    };
    return { chromiumSide, websiteSide: () => websiteSide, closed, cleanup, proxy: tunnelProxy };
  };

  it.each([
    [
      "Chromium ends the tunnel",
      (t: Awaited<ReturnType<typeof openTunnel>>) => t.chromiumSide.end(),
    ],
    [
      "Chromium drops the tunnel",
      (t: Awaited<ReturnType<typeof openTunnel>>) => t.chromiumSide.destroy(),
    ],
    [
      "the website ends the tunnel",
      (t: Awaited<ReturnType<typeof openTunnel>>) => t.websiteSide()?.end(),
    ],
    [
      "the website drops the tunnel",
      (t: Awaited<ReturnType<typeof openTunnel>>) => t.websiteSide()?.destroy(),
    ],
  ])("closes both sides when %s", async (_case, close) => {
    const tunnel = await openTunnel();
    expect(tunnel.websiteSide()).toBeDefined();
    close(tunnel);
    await wait(300);
    expect(tunnel.closed).toEqual({ chromium: true, website: true });
    await tunnel.cleanup();
  });

  it("close() cuts a tunnel that is still open", async () => {
    const tunnel = await openTunnel();
    expect(tunnel.websiteSide()).toBeDefined();
    const closing = tunnel.proxy.close();
    const outcome = await Promise.race([
      closing.then(() => "closed"),
      wait(1000).then(() => "stuck"),
    ]);
    expect(outcome).toBe("closed");
    await wait(100);
    expect(tunnel.closed).toEqual({ chromium: true, website: true });
    await tunnel.cleanup();
  });
});
