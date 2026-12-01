import { createHmac, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "thepanel_session";
const SESSION_SECONDS = 60 * 60 * 8;
const attempts = new Map();

function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers });
}

function secret() {
  if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32) {
    throw new Error("AUTH_SECRET must be configured before ThePanel can be used.");
  }
  return process.env.AUTH_SECRET;
}

function sign(value) {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

function makeToken() {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ scope: "thepanel", exp: now + SESSION_SECONDS })).toString("base64url");
  const unsigned = "v1." + payload;
  return unsigned + "." + sign(unsigned);
}

export function isAuthorized(request) {
  const cookieHeader = request.headers.get("cookie") || "";
  const item = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(COOKIE_NAME + "="));
  if (!item) return false;
  let token = "";
  try { token = decodeURIComponent(item.slice(COOKIE_NAME.length + 1)); } catch { return false; }
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const unsigned = parts[0] + "." + parts[1];
  const expected = Buffer.from(sign(unsigned));
  const actual = Buffer.from(parts[2]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return payload.scope === "thepanel" && Number.isInteger(payload.exp) && payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

function cookie(token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return COOKIE_NAME + "=" + encodeURIComponent(token) + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + SESSION_SECONDS + secure;
}

export async function GET(request) {
  try {
    return json({ authorized: isAuthorized(request) });
  } catch (error) {
    console.error("ThePanel session check failed:", error);
    return json({ authorized: false, error: error.message }, 500);
  }
}

export async function POST(request) {
  try {
    if (!sameOrigin(request)) return json({ error: "Request origin was rejected." }, 403);
    if (!process.env.THEPANEL_PASSWORD || process.env.THEPANEL_PASSWORD.length < 12) {
      return json({ error: "ThePanel is not configured. Set THEPANEL_PASSWORD (at least 12 characters) in Vercel." }, 503);
    }
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const now = Date.now();
    const recent = (attempts.get(ip) || []).filter((time) => now - time < 10 * 60 * 1000);
    if (recent.length >= 8) {
      attempts.set(ip, recent);
      return json({ error: "Too many attempts. Wait 10 minutes and try again." }, 429);
    }
    const body = await request.json().catch(() => ({}));
    const supplied = typeof body.password === "string" ? body.password : "";
    const expected = Buffer.from(process.env.THEPANEL_PASSWORD);
    const actual = Buffer.from(supplied);
    const valid = actual.length === expected.length && timingSafeEqual(actual, expected);
    if (!valid) {
      recent.push(now);
      attempts.set(ip, recent);
      return json({ error: "Incorrect password." }, 401);
    }
    attempts.delete(ip);
    const token = makeToken();
    return json({ authorized: true }, 200, { "Set-Cookie": cookie(token), "Cache-Control": "no-store" });
  } catch (error) {
    console.error("ThePanel unlock failed:", error);
    return json({ error: error.message || "Could not unlock ThePanel." }, 500);
  }
}
