import { lookup } from "node:dns/promises";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { pipeline } from "node:stream";
import { checkDestination, type DestinationCheck } from "./address-policy";

/**
 * Local forward proxy through which ALL browser traffic goes (navigation, redirects, iframes,
 * subresources, WebSockets). Chromium is launched with this proxy (see capture.ts).
 *
 * Why a proxy and not Playwright request interception: tested, redirects of the main navigation
 * are followed by Chromium without going back through `page.route`, so a public page could
 * redirect the browser to an internal address. A proxy sees every connection, redirect hops
 * included.
 *
 * For every destination the proxy:
 *   1. resolves the host itself (DNS),
 *   2. applies the destination policy to the resolved addresses,
 *   3. connects to the exact address it checked.
 * Step 3 prevents DNS rebinding: there is a single DNS answer, used for both check and connection.
 *
 * How a refusal reaches Chromium: the proxy cuts the connection instead of answering 403/502.
 * Tested: with an HTTP error answer, chrome-headless-shell (Playwright's default) displays the
 * proxy's answer as if it were the page, while the full Chromium fails the navigation. A cut
 * connection fails the navigation in both, so capture.ts sees the same "requestfailed" event.
 *
 * Why not Node's `lookup` connect option for step 3: tested, Node skips it when the host is an IP
 * literal and calls it in a special `all: true` form. Passing the checked
 * address explicitly is simpler and has no such gap.
 */

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

export type Resolve = (host: string) => Promise<string[]>;
export type CheckDestination = (port: number, addresses: readonly string[]) => DestinationCheck;

/**
 * One entry of the proxy journal: a destination the browser tried to reach.
 * - "allowed": the destination passed the policy; the proxy connected to it (or tried to).
 * - "blocked": refused by the policy (private address, port other than 80/443);
 *   the destination is never contacted.
 * - "unresolved": the host name could not be resolved (DNS failure, e.g. unknown domain).
 * - "failed": allowed, but the connection could not be opened (refused, timeout). Recorded in
 *   addition to the earlier "allowed" entry. A tunnel closed after it was opened is NOT
 *   "failed".
 */
export type EgressEvent = {
  host: string;
  port: number;
  outcome: "allowed" | "blocked" | "unresolved" | "failed";
  /** Why the destination was blocked, unresolved or failed; absent for "allowed". */
  reason?: string;
};

export type EgressProxyOptions = {
  /** DNS resolution. Default: the system resolver, all addresses. */
  resolve?: Resolve;
  /** Destination policy. Default: public addresses on ports 80/443 (address-policy.ts). */
  check?: CheckDestination;
  /** Time allowed to open a connection to a website. */
  connectTimeoutMs?: number;
};

export type EgressProxy = {
  /** Proxy URL to give to the browser, e.g. http://127.0.0.1:41234 */
  url: string;
  /** Every destination the browser tried to reach, in order. */
  events: EgressEvent[];
  close: () => Promise<void>;
};

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

const defaultResolve: Resolve = async (host) =>
  (await lookup(host, { all: true })).map((entry) => entry.address);

/** "[::1]" → "::1"; other hosts unchanged. */
export const unbracket = (host: string) => host.replace(/^\[(.*)\]$/, "$1");

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Parses the target of a CONNECT request, "host:port" or "[ipv6]:port".
 * Deliberately not parsed as an `http://` URL: that would drop port 80 as a default port.
 */
export function parseConnectTarget(target: string): { host: string; port: number } | null {
  const match = /^(\[[^\]]+\]|[^:[\]]+):(\d{1,5})$/.exec(target);
  const [, host, portText] = match ?? [];
  if (host === undefined || portText === undefined) return null;
  const port = Number(portText);
  if (port < 1 || port > 65_535) return null;
  return { host: unbracket(host), port };
}

// ---------------------------------------------------------------------------------------------
// Proxy
// ---------------------------------------------------------------------------------------------

export async function startEgressProxy(options: EgressProxyOptions = {}): Promise<EgressProxy> {
  const resolve = options.resolve ?? defaultResolve;
  const check = options.check ?? checkDestination;
  const connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
  const events: EgressEvent[] = [];

  /** Open connections (browser side and website side), so that close() can cut them all. */
  const openSockets = new Set<net.Socket>();
  const track = (socket: net.Socket) => {
    openSockets.add(socket);
    socket.on("close", () => openSockets.delete(socket));
  };

  /**
   * Decides whether the browser may reach host:port. Returns the checked IP address to connect
   * to, or null when the destination is refused. Every decision goes to the journal.
   */
  const authorize = async (host: string, port: number): Promise<string | null> => {
    let addresses: string[];
    try {
      addresses = await resolve(host);
    } catch (error) {
      events.push({ host, port, outcome: "unresolved", reason: errorMessage(error) });
      return null;
    }
    const decision = check(port, addresses);
    if (!decision.allowed) {
      events.push({ host, port, outcome: "blocked", reason: decision.reason });
      return null;
    }
    events.push({ host, port, outcome: "allowed" });
    // All addresses passed the policy; prefer IPv4, since many servers (Docker by default) have no
    // IPv6 connectivity and only this one address is tried.
    return addresses.find((address) => net.isIPv4(address)) ?? addresses[0] ?? null;
  };

  /**
   * HTTPS (and secure WebSockets): the browser sends "CONNECT host:port" to ask for a tunnel.
   * Once the tunnel is open, encrypted bytes flow through it unread; the only control point is
   * before opening it.
   */
  const handleConnect = async (target: string, browserSocket: net.Socket, head: Buffer) => {
    // Required: an unhandled "error" event would crash the process. Node already destroys the
    // socket on error (tested).
    browserSocket.on("error", () => undefined);
    const destination = parseConnectTarget(target);
    if (!destination) {
      browserSocket.end("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const { host, port } = destination;

    const address = await authorize(host, port);
    if (browserSocket.destroyed) return; // closed while resolving, e.g. by proxy.close()
    if (!address) {
      browserSocket.destroy(); // refusal = cut connection (see "How a refusal reaches Chromium")
      return;
    }

    const websiteSocket = net.connect({ host: address, port, timeout: connectTimeoutMs });
    track(websiteSocket);
    let connected = false;
    websiteSocket.once("timeout", () => websiteSocket.destroy(new Error("connect timeout")));
    websiteSocket.on("error", (error) => {
      // Only a failure to OPEN the connection is a "failed" destination. Once the tunnel is up,
      // an error just means one side closed it (normal end of a page load).
      if (connected) return;
      events.push({ host, port, outcome: "failed", reason: error.message });
      browserSocket.destroy();
    });
    websiteSocket.once("connect", () => {
      connected = true;
      websiteSocket.setTimeout(0); // the timeout only applied to opening the connection
      browserSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length > 0) websiteSocket.write(head); // bytes the browser already sent
      // The tunnel: one pipeline per direction. pipeline closes both sockets itself, on errors and
      // on normal end (tested); the callback is empty because pipeline requires one.
      pipeline(browserSocket, websiteSocket, () => undefined);
      pipeline(websiteSocket, browserSocket, () => undefined);
    });
  };

  /**
   * Plain HTTP: the browser sends the full URL ("GET http://host/path"). The proxy checks it,
   * then makes the same request itself to the checked address.
   */
  const handleHttpRequest = async (
    browserRequest: http.IncomingMessage,
    browserResponse: http.ServerResponse,
  ) => {
    const url = URL.parse(browserRequest.url ?? ""); // null when not a valid absolute URL
    if (url?.protocol !== "http:") {
      browserResponse.writeHead(400).end();
      return;
    }
    const host = unbracket(url.hostname);
    const port = Number(url.port || 80); // correct here: for http:// an empty port means 80

    const address = await authorize(host, port);
    if (!address) {
      browserResponse.destroy();
      return;
    }

    // Same headers as the browser's, except proxy-only ones; Host keeps the website's name
    // because we connect to an IP address.
    const headers: http.OutgoingHttpHeaders = { ...browserRequest.headers, host: url.host };
    delete headers["proxy-connection"];
    delete headers["proxy-authorization"];

    const websiteRequest = http.request(
      {
        host: address,
        port,
        method: browserRequest.method,
        path: `${url.pathname}${url.search}`,
        headers,
        setHost: false,
        timeout: connectTimeoutMs,
      },
      (websiteResponse) => {
        websiteRequest.setTimeout(0); // the timeout only applied to getting an answer
        browserResponse.writeHead(websiteResponse.statusCode ?? 502, websiteResponse.headers);
        pipeline(websiteResponse, browserResponse, () => undefined);
      },
    );
    websiteRequest.once("timeout", () => websiteRequest.destroy(new Error("connect timeout")));
    websiteRequest.on("error", (error) => {
      // Same rule as for tunnels: once the website has answered, an error is a closed connection,
      // not a failed destination.
      if (browserResponse.headersSent) return;
      events.push({ host, port, outcome: "failed", reason: error.message });
      browserResponse.destroy();
    });
    pipeline(browserRequest, websiteRequest, () => undefined); // request body, e.g. a POST form
  };

  const server = http.createServer();
  server.on("connection", track);
  server.on("connect", (request, socket: net.Socket, head: Buffer) => {
    void handleConnect(request.url ?? "", socket, head);
  });
  server.on("request", (request, response) => {
    void handleHttpRequest(request, response);
  });

  // Port 0: any free port. 127.0.0.1: reachable from this machine only.
  server.listen(0, "127.0.0.1");
  await once(server, "listening"); // rejects if listen fails, instead of waiting forever
  const { port } = server.address() as net.AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    events,
    // server.close() alone would wait for open tunnels and requests in progress to end by
    // themselves, possibly forever (tested): cut them first. Node's closeAllConnections() does
    // not cut CONNECT tunnels (tested), hence our own openSockets list.
    close: async () => {
      for (const socket of openSockets) socket.destroy();
      server.close();
      await once(server, "close");
    },
  };
}
