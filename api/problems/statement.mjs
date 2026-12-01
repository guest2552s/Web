import { ObjectId } from "mongodb";
import { getDatabase, getCurrentUser, json } from "../../lib/auth.js";
import { isAuthorized } from "../admin/access.mjs";

export async function GET(request) {
  try {
    if (!isAuthorized(request) && !await getCurrentUser(request)) return json({ error: "Log in to view this statement." }, 401, { "Cache-Control": "no-store" });
    const id = new URL(request.url).searchParams.get("id");
    if (!ObjectId.isValid(id || "")) return json({ error: "Problem was not found." }, 404);
    const problem = await (await getDatabase()).collection("casualProblems").findOne({ _id: new ObjectId(id) }, { projection: { statement: 1, title: 1 } });
    if (!problem?.statement?.bytes) return json({ error: "Problem statement was not found." }, 404);
    const bytes = typeof problem.statement.bytes.value === "function"
      ? Buffer.from(problem.statement.bytes.value(true))
      : Buffer.from(problem.statement.bytes);
    return new Response(bytes, { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${problem.statement.name || "statement.pdf"}"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"
    }});
  } catch (error) {
    console.error("Statement read failed:", error);
    return json({ error: "Could not load the statement." }, 500);
  }
}
