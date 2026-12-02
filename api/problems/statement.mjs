import { getCurrentUser, json } from "../../lib/auth.js";
import { isAuthorized } from "../admin/access.mjs";
import { getStoredProblem, getStoredStatement } from "../../lib/problem-store.js";

export async function GET(request) {
  try {
    if (!isAuthorized(request) && !await getCurrentUser(request)) {
      return json({ error: "Log in to view this statement." }, 401, { "Cache-Control": "no-store" });
    }
    const id = new URL(request.url).searchParams.get("id");
    if (!id || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return json({ error: "Problem was not found." }, 404);
    const problem = await getStoredProblem(id);
    if (!problem) return json({ error: "Problem was not found." }, 404);
    const statement = await getStoredStatement(id);
    if (!statement?.bytes) return json({ error: "Problem statement was not found." }, 404);
    const filename = (problem.title || "statement").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60) + ".pdf";
    return new Response(statement.bytes, { headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="' + filename + '"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    }});
  } catch (error) {
    console.error("Statement read failed:", error);
    return json({ error: "Could not load the statement." }, 500);
  }
}
