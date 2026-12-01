import { clearSessionCookie, json, checkSameOrigin } from "../../lib/auth.js";

export async function POST(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403);
  return json({ success: true }, 200, { "Set-Cookie": clearSessionCookie() });
}
