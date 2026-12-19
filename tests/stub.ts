/** A local stand-in for the RemoteDraw API. Loopback only; it never forwards
 * anything. It imitates the answer of `POST /v1/sessions` and just enough of
 * the receiver reads for the panel to show its pairing code. */
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface StubRequest { method: string; path: string; authorization: string | undefined; body: unknown }
export interface StubResponse { status: number; body: unknown; headers?: Record<string, string> }
export interface Stub {
  origin: string;
  requests: StubRequest[];
  /** Answer the next `POST /v1/sessions` with this instead of a new session. */
  failNext(response: StubResponse): void;
  close(): Promise<void>;
}

export const STUB_KEY = "rd_sk_test_0000000000000000localstub";
/** `.invalid` never resolves (RFC 2606), so a scanned stub code leads nowhere. */
const JOIN_HOST = "https://phone.remotedraw.invalid";

export async function startStub(options: { apiKey?: string; port?: number } = {}): Promise<Stub> {
  const apiKey = options.apiKey ?? STUB_KEY;
  const requests: StubRequest[] = [], queued: StubResponse[] = [];
  let sessions = 0;
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", chunk => chunks.push(chunk as Buffer));
    request.on("end", () => {
      const path = new URL(request.url ?? "/", "http://stub").pathname;
      const send = ({ status, body, headers }: StubResponse) => {
        response.writeHead(status, {
          "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
          // The real API is called from the page's origin, so it answers CORS as well.
          "Access-Control-Allow-Origin": request.headers.origin ?? "*",
          "Access-Control-Allow-Headers": request.headers["access-control-request-headers"] ?? "authorization, content-type",
          "Access-Control-Allow-Methods": "POST, GET, OPTIONS", ...headers,
        });
        response.end(body === undefined ? "" : JSON.stringify(body));
      };
      if (request.method === "OPTIONS") return send({ status: 204, body: undefined });
      let body: unknown;
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined; } catch { body = "<unparseable>"; }
      requests.push({ method: request.method ?? "", path, authorization: request.headers.authorization, body });
      const now = Date.now();
      if (path === "/v1/sessions") {
        if (request.headers.authorization !== `Bearer ${apiKey}`) return send({ status: 401, body: { error: { code: "invalid_api_key", message: "The API key is not valid." } } });
        const next = queued.shift();
        if (next) return send(next);
        const id = `stub_session_${++sessions}`;
        return send({ status: 201, body: {
          session: { id, status: "active", createdAt: now, expiresAt: now + 30 * 60_000 },
          receiverToken: `rd_recv_stub_${sessions}`, joinToken: `stub_join_${sessions}`, joinTokenId: `stub_join_id_${sessions}`, joinTokenUse: "single",
          joinUrl: `${JOIN_HOST}/j/stub-${sessions}`, joinUrls: {}, joinTokenExpiresAt: now + 10 * 60_000,
        } });
      }
      if (path === "/v1/sessions/end") return send({ status: 200, body: { success: true, ended: true } });
      if (path === "/v1/receiver/end") return send({ status: 200, body: { success: true, ended: true } });
      // Any other read: the board exists and is empty. Enough for the pairing code to stay up.
      if (path.startsWith("/v1/receiver/")) return send({ status: 200, body: receiverRead(path, now) });
      return send({ status: 404, body: { error: { code: "resource_not_found", message: "Not part of the stub." } } });
    });
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(options.port ?? 0, "127.0.0.1", resolve); });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    failNext(response) { queued.push(response); },
    close: () => new Promise(resolve => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

function receiverRead(path: string, now: number): unknown {
  const session = { id: "stub_session_1", status: "active", createdAt: now, expiresAt: now + 30 * 60_000 };
  switch (path) {
    case "/v1/receiver/session": return session;
    case "/v1/receiver/drawings": return { drawings: [], revision: "0" };
    case "/v1/receiver/drafts": return { drafts: [] };
    case "/v1/receiver/senders": return { senders: [] };
    case "/v1/receiver/join-token": return { joinToken: "stub_join_refreshed", joinUrl: `${JOIN_HOST}/j/stub-refreshed`, joinUrls: {}, joinTokenExpiresAt: now + 10 * 60_000 };
    default: return { session, drawings: [], drafts: [], senders: [], revision: "0", changed: false };
  }
}
