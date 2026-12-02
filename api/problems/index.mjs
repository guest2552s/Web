import { ObjectId } from "mongodb";
import { getDatabase, getCurrentUser, checkSameOrigin, json } from "../../lib/auth.js";
import { isAuthorized } from "../admin/access.mjs";

const MAX_PDF_BYTES = 4 * 1024 * 1024;
const noStore = { "Cache-Control": "no-store" };

function isPanelAdmin(request) {
  try { return isAuthorized(request); } catch { return false; }
}

function publicProblem(problem, includePrivateTests = false) {
  const result = {
    id: problem._id.toString(), title: problem.title, description: problem.description,
    tags: problem.tags || [], createdAt: problem.createdAt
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

export async function GET(request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    const db = await getDatabase();
    if (id) {
      if (!ObjectId.isValid(id)) return json({ error: "Problem was not found." }, 404, noStore);
      const admin = isPanelAdmin(request);
      const projection = { title: 1, description: 1, tags: 1, createdAt: 1 };
      if (admin) projection.tests = 1;
      const problem = await db.collection("casualProblems").findOne({ _id: new ObjectId(id) }, { projection });
      return problem ? json({ problem: publicProblem(problem, admin) }, 200, noStore) : json({ error: "Problem was not found." }, 404, noStore);
    }
    const admin = isAuthorized(request);
    const projection = { title: 1, description: 1, tags: 1, createdAt: 1 };
    if (admin) projection.tests = 1;
    const problems = await db.collection("casualProblems").find({}, {
      projection
    }).sort({ createdAt: -1 }).limit(200).toArray();
    return json({ problems: problems.map((problem) => publicProblem(problem, admin)) }, 200, noStore);
  } catch (error) {
    console.error("Problem list read failed:", error);
    return json({ error: "Could not load problems. Check database setup." }, 500, noStore);
  }
}

export async function POST(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403, noStore);
  if (!isAuthorized(request)) return json({ error: "Unlock ThePanel to add problems." }, 401, noStore);
  try {
    const form = await request.formData();
    const title = String(form.get("title") || "").trim();
    const description = String(form.get("description") || "").trim();
    const rawTags = String(form.get("tags") || "");
    const pdf = form.get("statement");
    const parsed = parseTests(form);
    const tags = parseTags(rawTags);
    if (title.length < 1 || title.length > 100) return json({ error: "Title must be 1–100 characters." }, 400, noStore);
    if (description.length > 1200) return json({ error: "Description must be 1,200 characters or less." }, 400, noStore);
    if (parsed.error) return json({ error: parsed.error }, 400, noStore);
    if (!tags) return json({ error: "Use up to 12 tags, each 32 characters or less." }, 400, noStore);
    if (!(pdf instanceof File) || pdf.size < 8 || pdf.size > MAX_PDF_BYTES || pdf.type !== "application/pdf") {
      return json({ error: "Choose a PDF statement up to 4 MB." }, 400, noStore);
    }
    const bytes = Buffer.from(await pdf.arrayBuffer());
    if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") return json({ error: "The uploaded file is not a valid PDF." }, 400, noStore);
    const doc = {
      title, description, tags, tests: parsed.tests,
      statement: { name: pdf.name.replace(/[\\/\r\n"]/g, "_").slice(0, 120) || "statement.pdf", contentType: "application/pdf", bytes },
      createdAt: new Date()
    };
    const result = await (await getDatabase()).collection("casualProblems").insertOne(doc);
    return json({ problem: publicProblem({ ...doc, _id: result.insertedId }) }, 201, noStore);
  } catch (error) {
    console.error("Problem create failed:", error);
    return json({ error: "Could not save this problem. Check MongoDB setup and try again." }, 500, noStore);
  }
}

export async function PUT(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403, noStore);
  if (!isAuthorized(request)) return json({ error: "Unlock ThePanel to edit problems." }, 401, noStore);
  try {
    const form = await request.formData();
    const id = String(form.get("id") || "");
    if (!ObjectId.isValid(id)) return json({ error: "Problem was not found." }, 404, noStore);
    const title = String(form.get("title") || "").trim();
    const description = String(form.get("description") || "").trim();
    const rawTags = String(form.get("tags") || "");
    const parsed = parseTests(form);
    const tags = parseTags(rawTags);
    const pdf = form.get("statement");
    if (title.length < 1 || title.length > 100) return json({ error: "Title must be 1–100 characters." }, 400, noStore);
    if (description.length > 1200) return json({ error: "Description must be 1,200 characters or less." }, 400, noStore);
    if (parsed.error) return json({ error: parsed.error }, 400, noStore);
    if (!tags) return json({ error: "Use up to 12 tags, each 32 characters or less." }, 400, noStore);
    const update = { title, description, tags, tests: parsed.tests, updatedAt: new Date() };
    if (pdf instanceof File && pdf.size > 0) {
      if (pdf.size < 8 || pdf.size > MAX_PDF_BYTES || pdf.type !== "application/pdf") {
        return json({ error: "Choose a PDF statement up to 4 MB." }, 400, noStore);
      }
      const bytes = Buffer.from(await pdf.arrayBuffer());
      if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") return json({ error: "The uploaded file is not a valid PDF." }, 400, noStore);
      update.statement = {
        name: pdf.name.replace(/[\\/\r\n"]/g, "_").slice(0, 120) || "statement.pdf",
        contentType: "application/pdf", bytes
      };
    }
    const collection = (await getDatabase()).collection("casualProblems");
    const result = await collection.updateOne({ _id: new ObjectId(id) }, { $set: update });
    if (!result.matchedCount) return json({ error: "Problem was not found." }, 404, noStore);
    const saved = await collection.findOne({ _id: new ObjectId(id) }, {
      projection: { title: 1, description: 1, tags: 1, createdAt: 1, tests: 1 }
    });
    return json({ problem: publicProblem(saved, true) }, 200, noStore);
  } catch (error) {
    console.error("Problem update failed:", error);
    return json({ error: "Could not update this problem. Check MongoDB setup and try again." }, 500, noStore);
  }
}

export async function DELETE(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403, noStore);
  if (!isAuthorized(request)) return json({ error: "Unlock ThePanel to remove problems." }, 401, noStore);
  try {
    const id = new URL(request.url).searchParams.get("id");
    if (!ObjectId.isValid(id || "")) return json({ error: "Problem was not found." }, 404, noStore);
    const result = await (await getDatabase()).collection("casualProblems").deleteOne({ _id: new ObjectId(id) });
    return result.deletedCount ? json({ deleted: true }, 200, noStore) : json({ error: "Problem was not found." }, 404, noStore);
  } catch (error) {
    console.error("Problem delete failed:", error);
    return json({ error: "Could not remove this problem." }, 500, noStore);
  }
}
