import { getDatabase, json } from "../../lib/auth.js";
import { isAuthorized } from "../admin/access.mjs";
import { listStoredProblems, saveStoredProblem } from "../../lib/problem-store.js";

export async function POST(request) {
  if (!isAuthorized(request)) return json({ error: "Unlock ThePanel before migrating problems." }, 401, { "Cache-Control": "no-store" });
  try {
    const oldProblems = await (await getDatabase()).collection("casualProblems").find({}).sort({ createdAt: 1 }).toArray();
    const existing = new Set((await listStoredProblems(false)).map((problem) => problem.id));
    let migrated = 0;
    let skipped = 0;
    for (const old of oldProblems) {
      const id = old._id.toString();
      if (existing.has(id)) { skipped++; continue; }
      let statementBytes = null;
      if (old.statement?.bytes) {
        statementBytes = typeof old.statement.bytes.value === "function"
          ? Buffer.from(old.statement.bytes.value(true))
          : Buffer.from(old.statement.bytes);
      }
      await saveStoredProblem({
        id,
        title: old.title || "Untitled problem",
        description: old.description || "",
        tags: old.tags || [],
        tests: (old.tests || []).map((test) => ({
          input: test.input || "",
          expectedOutput: test.expectedOutput || ""
        })),
        createdAt: old.createdAt ? new Date(old.createdAt).toISOString() : undefined
      }, statementBytes);
      migrated++;
    }
    return json({
      success: true,
      total: oldProblems.length,
      migrated,
      skipped,
      message: migrated + " problem(s) migrated. MongoDB originals were kept unchanged."
    }, 200, { "Cache-Control": "no-store" });
  } catch (error) {
    console.error("Problem migration failed:", error);
    return json({ error: error.message || "Could not migrate existing problems." }, 500, { "Cache-Control": "no-store" });
  }
}
