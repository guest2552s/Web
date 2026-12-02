import { checkSameOrigin, json } from "../../lib/auth.js";
import { isAuthorized } from "../admin/access.mjs";
import { getDatabase } from "../../lib/auth.js";
import {
  getStoredProblem, listStoredProblems, removeStoredProblem, saveStoredProblem
} from "../../lib/problem-store.js";

const MAX_PDF_BYTES = 4 * 1024 * 1024;
const noStore = { "Cache-Control": "no-store" };

function isPanelAdmin(request) {
  try { return isAuthorized(request); } catch { return false; }
}

function publicProblem(problem, includePrivateTests = false) {
  const result = {
    id: problem.id,
    title: problem.title,
    description: problem.description || "",
    tags: problem.tags || [],
    createdAt: problem.createdAt,
    hasStatement: Boolean(problem.statementName)
  };
  if (includePrivateTests) {
    result.tests = (problem.tests || []).map((test) => ({
      input: test.input || "", expectedOutput: test.expectedOutput || ""
    }));
  }
  return result;
}

function parseTests(form) {
  let inputs = form.getAll("testInput");
  let outputs = form.getAll("testOutput");
  if (!inputs.length && form.has("input")) {
    inputs = [form.get("input")];
    outputs = [form.get("expectedOutput")];
  }
  if (!inputs.length || inputs.length > 30 || inputs.length !== outputs.length) {
    return { error: "Add between 1 and 30 complete test cases." };
  }
  const tests = [];
  for (let i = 0; i < inputs.length; i++) {
    const input = String(inputs[i] ?? "");
    const expectedOutput = String(outputs[i] ?? "");
    if (input.length > 20000 || expectedOutput.length > 20000 ||
        (!input.trim() && !expectedOutput.trim())) {
      return { error: "Each test case needs input or expected output, with each field up to 20,000 characters." };
    }
    tests.push({ input, expectedOutput });
  }
  return { tests };
}

function parseTags(rawTags) {
  const tags = [...new Set(rawTags.split(",").map((tag) => tag.trim()).filter(Boolean))];
  if (tags.length > 12 || tags.some((tag) => tag.length > 32)) return null;
  return tags;
}

function badRequest(message) { const error = new Error(message); error.status = 400; return error; }

function validatePdf(pdf) {
  return pdf instanceof File && pdf.size >= 8 && pdf.size <= MAX_PDF_BYTES && pdf.type === "application/pdf";
}

async function readFormProblem(form, existing = null) {
  const title = String(form.get("title") || "").trim();
  const description = String(form.get("description") || "").trim();
  const tags = parseTags(String(form.get("tags") || ""));
  const parsed = parseTests(form);
  const pdf = form.get("statement");
  if (title.length < 1 || title.length > 100) throw badRequest("Title must be 1–100 characters.");
  if (description.length > 1200) throw badRequest("Description must be 1,200 characters or less.");
  if (parsed.error) throw badRequest(parsed.error);
  if (!tags) throw badRequest("Use up to 12 tags, each 32 characters or less.");
  let statementBytes = null;
  if (pdf instanceof File && pdf.size > 0) {
    if (!validatePdf(pdf)) throw badRequest("Choose a PDF statement up to 4 MB.");
    statementBytes = Buffer.from(await pdf.arrayBuffer());
    if (statementBytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw badRequest("The uploaded file is not a valid PDF.");
  } else if (!existing?.statementName) {
    throw new Error("Choose a PDF statement up to 4 MB.");
  }
  return {
    problem: {
      id: existing?.id || undefined,
      title, description, tags, tests: parsed.tests,
      createdAt: existing?.createdAt
    },
    statementBytes
  };
}

export async function GET(request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    const admin = isPanelAdmin(request);
    if (id) {
      const problem = await getStoredProblem(id);
      if (!problem) return json({ error: "Problem was not found." }, 404, noStore);
      return json({ problem: publicProblem(problem, admin) }, 200, noStore);
    }
    const problems = admin ? await listStoredProblems(true) : await listStoredProblems(false);
    return json({ problems: problems.map((problem) => publicProblem(problem, admin)) }, 200, noStore);
  } catch (error) {
    console.error("Problem list read failed:", error);
    return json({ error: "Could not load problems. Check GitHub problem database configuration." }, 500, noStore);
  }
}

export async function POST(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403, noStore);
  if (!isAuthorized(request)) return json({ error: "Unlock ThePanel to add problems." }, 401, noStore);
  try {
    const form = await request.formData();
    const { problem, statementBytes } = await readFormProblem(form);
    const saved = await saveStoredProblem(problem, statementBytes);
    return json({ problem: publicProblem(saved) }, 201, noStore);
  } catch (error) {
    console.error("Problem create failed:", error);
    return json({ error: error.message || "Could not save this problem to GitHub." }, error.status || 500, noStore);
  }
}

export async function PUT(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403, noStore);
  if (!isAuthorized(request)) return json({ error: "Unlock ThePanel to edit problems." }, 401, noStore);
  try {
    const form = await request.formData();
    const id = String(form.get("id") || "");
    const existing = await getStoredProblem(id);
    if (!existing) return json({ error: "Problem was not found." }, 404, noStore);
    const { problem, statementBytes } = await readFormProblem(form, existing);
    const saved = await saveStoredProblem({ ...problem, id }, statementBytes);
    return json({ problem: publicProblem(saved, true) }, 200, noStore);
  } catch (error) {
    console.error("Problem update failed:", error);
    return json({ error: error.message || "Could not update this problem in GitHub." }, error.status || 500, noStore);
  }
}

export async function DELETE(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403, noStore);
  if (!isAuthorized(request)) return json({ error: "Unlock ThePanel to remove problems." }, 401, noStore);
  try {
    const id = new URL(request.url).searchParams.get("id");
    const deleted = await removeStoredProblem(id || "");
    return deleted ? json({ deleted: true }, 200, noStore) : json({ error: "Problem was not found." }, 404, noStore);
  } catch (error) {
    console.error("Problem delete failed:", error);
    return json({ error: error.message || "Could not remove this problem." }, 500, noStore);
  }
}
