// @ts-nocheck -- ported from the standalone context-dock host route.
/**
 * Host half of @local/dsh-context-dock.
 *
 * The browser half reads ACC compression records from ACC's own Remote service.
 * A checkpoint file lives on the Host filesystem, so this half exposes one
 * small, read-only, trust-fenced JSON route that stats the current session's
 * own `.acc-checkpoints/ACC_CHECKPOINT.<sessionId>.md` file. It never reads or
 * returns the Markdown contents.
 */
import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";

export const name = "dsh-context-dock";
export const inject = ["webServer", "sessions"];

const API_PREFIX = "/context-dock/api";
const CHECKPOINT_DIR = ".acc-checkpoints";
const SESSION_ID = /^session-[A-Za-z0-9-]+$/;

function headerValue(req, name) {
  const value = req?.headers?.[name];
  return Array.isArray(value) ? value[0] : value;
}

function parseAuthority(authority, scheme = "http:") {
  try { return new URL(`${scheme}//${authority}`); } catch { return undefined; }
}

function isLoopbackHostname(hostname) {
  if (hostname === "localhost" || hostname === "[::1]") return true;
  const parts = hostname.split(".");
  return parts.length === 4 && parts[0] === "127"
    && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function canonicalAuthority(entry, entryUrl) {
  const port = entryUrl.port !== "" ? entryUrl.port : new URL(`https://${entry}`).port;
  return port === "" ? entryUrl.hostname : `${entryUrl.hostname}:${port}`;
}

function isTrustedAuthority(hostUrl, trustedHosts, protocol) {
  return trustedHosts.some((entry) => {
    const entryUrl = parseAuthority(entry, protocol);
    if (entryUrl === undefined) return false;
    return canonicalAuthority(entry, entryUrl) === entryUrl.hostname
      ? entryUrl.hostname === hostUrl.hostname
      : entryUrl.host === hostUrl.host;
  });
}

function isBindAddressAuthority(hostUrl, bindHost) {
  if (typeof bindHost !== "string" || bindHost === "") return false;
  const zoneAt = bindHost.indexOf("%");
  const address = (zoneAt === -1 ? bindHost : bindHost.slice(0, zoneAt)).toLowerCase();
  if (address === "0.0.0.0" || address === "::" || address === "::ffff:0.0.0.0") return false;
  const bindUrl = parseAuthority(address.includes(":") ? `[${address}]` : address);
  return bindUrl !== undefined && bindUrl.hostname === hostUrl.hostname;
}

function isSameAuthorityOrigin(origin, host) {
  let originUrl;
  try { originUrl = new URL(origin); } catch { return false; }
  const scheme = originUrl.protocol === "https:" ? "https:"
    : originUrl.protocol === "http:" ? "http:" : undefined;
  if (scheme === undefined) return false;
  const hostUrl = parseAuthority(host, scheme);
  return hostUrl !== undefined && originUrl.host === hostUrl.host;
}

/** Same three browser-trust checks as the official /api gateway. */
export function isTrustedRequest(req, { trustedHosts = [], bindHost, protocol = "http:" } = {}) {
  const hostHeader = headerValue(req, "host");
  if (typeof hostHeader !== "string" || hostHeader.trim() === "") return false;
  const host = hostHeader.trim().toLowerCase();
  const hostUrl = parseAuthority(host, protocol);
  if (hostUrl === undefined) return false;
  if (!isLoopbackHostname(hostUrl.hostname)
    && !isTrustedAuthority(hostUrl, trustedHosts, protocol)
    && !isBindAddressAuthority(hostUrl, bindHost)) return false;
  if (headerValue(req, "sec-fetch-site") === "cross-site") return false;
  const origin = headerValue(req, "origin");
  return origin === undefined ? true : isSameAuthorityOrigin(origin, host);
}

function trustInputs(ctx) {
  let runtime;
  let startup;
  try { runtime = ctx.get("webRuntime"); } catch { runtime = undefined; }
  try { startup = ctx.get("webStartup"); } catch { startup = undefined; }
  return {
    trustedHosts: runtime?.trustedHosts ?? startup?.trustedHosts ?? [],
    bindHost: ctx.webServer?.host,
    protocol: ctx.webServer?.protocol ?? "http:",
  };
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": String(Buffer.byteLength(payload)),
  });
  res.end(payload);
}

function findLiveSession(ctx, sessionId) {
  for (const session of ctx.sessions.list()) {
    const id = session?.id ?? session?.header?.id;
    if (id === sessionId) return session;
  }
  return undefined;
}

function cwdOf(ctx, session) {
  try {
    const current = ctx.get("workingDirectory")?.get?.(session);
    if (typeof current === "string" && current !== "") return current;
  } catch {}
  const cwd = session?.header?.cwd ?? session?.cwd;
  return typeof cwd === "string" && cwd !== "" ? cwd : undefined;
}

export function checkpointRelativePath(sessionId) {
  return `${CHECKPOINT_DIR}/ACC_CHECKPOINT.${sessionId}.md`;
}

/** Read only the size/mtime metadata of the session's checkpoint file. */
export async function readCheckpointInfo(ctx, sessionId) {
  const relPath = checkpointRelativePath(sessionId);
  if (!SESSION_ID.test(sessionId)) return { exists: false, sizeBytes: 0, mtimeMs: null, path: relPath, reason: "invalid-session" };
  const session = findLiveSession(ctx, sessionId);
  if (session === undefined) return { exists: false, sizeBytes: 0, mtimeMs: null, path: relPath, reason: "session-not-found" };
  const cwd = cwdOf(ctx, session);
  if (cwd === undefined) return { exists: false, sizeBytes: 0, mtimeMs: null, path: relPath, reason: "cwd-unavailable" };
  const absolute = join(cwd, CHECKPOINT_DIR, `ACC_CHECKPOINT.${sessionId}.md`);
  try {
    const info = await stat(absolute);
    if (!info.isFile()) return { exists: false, sizeBytes: 0, mtimeMs: null, path: relPath, reason: "not-file" };
    return { exists: true, sizeBytes: info.size, mtimeMs: info.mtimeMs, path: relPath };
  } catch (error) {
    if (error?.code === "ENOENT") return { exists: false, sizeBytes: 0, mtimeMs: null, path: relPath, reason: "missing" };
    return { exists: false, sizeBytes: 0, mtimeMs: null, path: relPath, reason: "stat-failed" };
  }
}

/**
 * Open the current session's existing checkpoint with the OS default file
 * association. The path is derived exclusively from a live session and its
 * Host-side working directory; callers never supply a filesystem path.
 */
export function openCheckpointFile(ctx, sessionId, { platform = process.platform, spawnImpl = spawn, target = "file" } = {}) {
  const mode = target === "folder" ? "folder" : "file";
  return readCheckpointInfo(ctx, sessionId).then((info) => {
    if (info.exists !== true) return { ok: false, reason: info.reason ?? "missing", path: info.path };
    const session = findLiveSession(ctx, sessionId);
    const cwd = cwdOf(ctx, session);
    if (cwd === undefined) return { ok: false, reason: "cwd-unavailable", path: info.path };
    const absolute = join(cwd, CHECKPOINT_DIR, `ACC_CHECKPOINT.${sessionId}.md`);
    try {
      let command, args;
      if (platform === "win32") {
        command = "explorer.exe";
        args = [mode === "folder" ? `/select,${absolute}` : absolute];
      } else if (platform === "darwin") {
        command = "open";
        args = mode === "folder" ? ["-R", absolute] : [absolute];
      } else {
        command = "xdg-open";
        args = [mode === "folder" ? dirname(absolute) : absolute];
      }
      const child = spawnImpl(command, args, { detached: true, stdio: "ignore", windowsHide: true });
      child?.once?.("error", () => {});
      child?.unref?.();
      return { ok: true, path: info.path, target: mode };
    } catch {
      return { ok: false, reason: "spawn-failed", path: info.path };
    }
  });
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: "prefix",
    path: API_PREFIX,
    handler: async (req, res) => {
      if (!isTrustedRequest(req, trustInputs(ctx))) {
        sendJson(res, 403, { ok: false, error: { code: "forbidden", message: "untrusted host" } });
        return;
      }
      let url;
      try { url = new URL(req.url ?? "/", "http://context-dock.local"); } catch { url = undefined; }
      const method = req.method ?? "GET";
      const isCheckpoint = method === "GET" && url?.pathname === `${API_PREFIX}/checkpoint`;
      const isOpenCheckpoint = method === "POST" && url?.pathname === `${API_PREFIX}/open-checkpoint`;
      if (url === undefined || (!isCheckpoint && !isOpenCheckpoint)) {
        sendJson(res, 404, { ok: false, error: { code: "not_found", message: "unknown context-dock endpoint" } });
        return;
      }
      const sessionId = url.searchParams.get("sessionId") ?? "";
      if (!SESSION_ID.test(sessionId)) {
        sendJson(res, 400, { ok: false, error: { code: "bad_session", message: "invalid sessionId" } });
        return;
      }
      try {
        if (isOpenCheckpoint) {
          const target = url.searchParams.get("target") === "folder" ? "folder" : "file";
          const opened = await openCheckpointFile(ctx, sessionId, { target });
          if (!opened.ok) {
            sendJson(res, opened.reason === "missing" || opened.reason === "not-file" ? 409 : 500, {
              ok: false, error: { code: opened.reason, message: "checkpoint is not available to open" },
            });
            return;
          }
          sendJson(res, 200, { ok: true, value: { opened: true, target: opened.target, path: opened.path } });
          return;
        }
        const checkpoint = await readCheckpointInfo(ctx, sessionId);
        sendJson(res, 200, { ok: true, value: { sessionId, fetchedAt: Date.now(), checkpoint } });
      } catch {
        sendJson(res, 500, { ok: false, error: { code: "internal", message: "checkpoint metadata unavailable" } });
      }
    },
  }), "dsh-context-dock: checkpoint metadata route");
}

export const __test = { isTrustedRequest, readCheckpointInfo, openCheckpointFile, checkpointRelativePath, API_PREFIX };

export { apply as registerAccDockRoutes };
