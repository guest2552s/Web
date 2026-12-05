import { randomUUID } from "node:crypto";

const API_BASE = "https://api.github.com";
const INDEX_PATH = "problems/index.json";

function config() {
  const token = process.env.GITHUB_PROBLEM_DB_TOKEN;
  const owner = process.env.GITHUB_PROBLEM_DB_OWNER;
  const name = process.env.GITHUB_PROBLEM_DB_REPO;
  if (!token || !owner || !name) {
    throw new Error("GitHub problem database is not configured. Check the GITHUB_PROBLEM_DB_* environment variables.");
  }
  return { token, owner, name };
}

function headers(token, json = false) {
  return {
    "Accept": "application/vnd.github+json",
    "Authorization": "Bearer " + token,
    "X-GitHub-Api-Version": "2022-11-28",
    ...(json ? { "Content-Type": "application/json" } : {})
  };
}

function apiPath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

async function githubRequest(path, options = {}) {
  const { token, owner, name } = config();
  const response = await fetch(API_BASE + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(name) + "/contents/" + apiPath(path), {
    ...options,
    headers: { ...headers(token, true), ...(options.headers || {}) }
  });
  if (response.status === 404) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.message || "GitHub repository request failed.";
    throw new Error("Problem database: " + message);
  }
  return data;
}

export async function readProblemFile(path) {
  const result = await githubRequest(path, { method: "GET" });
  if (!result || result.type !== "file") return null;

  // GitHub's Contents API omits base64 content for files larger than 1 MB.
  // PDF statements can be up to 4 MB, so fetch those through the private
  // download URL using the same server-side token.
  if (typeof result.content === "string" && result.content.trim()) {
    return {
      sha: result.sha,
      bytes: Buffer.from(result.content.replace(/\s/g, ""), "base64")
    };
  }

  if (!result.download_url) {
    throw new Error("GitHub did not provide a download URL for " + path + ".");
  }

  const { token } = config();
  const response = await fetch(result.download_url, {
    method: "GET",
    headers: {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github.raw",
      "X-GitHub-Api-Version": "2022-11-28"
    }
  });
  if (!response.ok) {
    throw new Error("Could not download " + path + " from the private GitHub repository (HTTP " + response.status + ").");
  }

  return {
    sha: result.sha,
    bytes: Buffer.from(await response.arrayBuffer())
  };
}

export async function writeProblemFile(path, bytes, message) {
  const existing = await readProblemFile(path);
  const body = {
    message,
    content: Buffer.from(bytes).toString("base64"),
    branch: "main",
    ...(existing ? { sha: existing.sha } : {})
  };
  const result = await githubRequest(path, { method: "PUT", body: JSON.stringify(body) });
  if (!result?.content?.sha) throw new Error("GitHub did not confirm saving " + path + ".");
  return result.content.sha;
}

export async function deleteProblemFile(path, message) {
  const existing = await readProblemFile(path);
  if (!existing) return false;
  const result = await githubRequest(path, {
    method: "DELETE",
    body: JSON.stringify({ message, sha: existing.sha, branch: "main" })
  });
  return Boolean(result?.commit?.sha);
}

async function readIndex() {
  const file = await readProblemFile(INDEX_PATH);
  if (!file) return [];
  const parsed = JSON.parse(file.bytes.toString("utf8"));
  if (!Array.isArray(parsed)) throw new Error("Problem database index is invalid.");
  return parsed;
}

async function writeIndex(items, message) {
  await writeProblemFile(INDEX_PATH, Buffer.from(JSON.stringify(items, null, 2) + "\n"), message);
}

function safeId(value) {
  const id = String(value || "");
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error("Invalid problem ID.");
  return id;
}

export async function listStoredProblems(includeTests = false) {
  const index = await readIndex();
  const ordered = [...index].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  if (!includeTests) return ordered;
  const results = [];
  for (const item of ordered) {
    const problem = await getStoredProblem(item.id);
    if (problem) results.push(problem);
  }
  return results;
}

export async function getStoredProblem(value) {
  const id = safeId(value);
  const file = await readProblemFile("problems/" + id + "/problem.json");
  if (!file) return null;
  const problem = JSON.parse(file.bytes.toString("utf8"));
  return { ...problem, id };
}

export async function saveStoredProblem(problem, statementBytes = null) {
  const id = safeId(problem.id || randomUUID());
  const previous = await getStoredProblem(id);
  let statementName = previous?.statementName || null;
  if (statementBytes) {
    await writeProblemFile(
      "problems/" + id + "/statement.pdf",
      statementBytes,
      "Add or update statement for " + id
    );
    statementName = "statement.pdf";
  }
  const now = new Date().toISOString();
  const saved = {
    id,
    title: problem.title,
    description: problem.description || "",
    tags: Array.isArray(problem.tags) ? problem.tags : [],
    tests: Array.isArray(problem.tests) ? problem.tests : [],
    statementName,
    createdAt: previous?.createdAt || problem.createdAt || now,
    updatedAt: now
  };
  await writeProblemFile(
    "problems/" + id + "/problem.json",
    Buffer.from(JSON.stringify(saved, null, 2) + "\n"),
    (previous ? "Update" : "Add") + " problem " + id
  );
  const index = await readIndex();
  const metadata = {
    id: saved.id,
    title: saved.title,
    description: saved.description,
    tags: saved.tags,
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
    hasStatement: Boolean(saved.statementName)
  };
  await writeIndex([...index.filter((item) => item.id !== id), metadata], "Update GPPGrader problem index");
  return saved;
}

export async function removeStoredProblem(value) {
  const id = safeId(value);
  const index = await readIndex();
  const next = index.filter((item) => item.id !== id);
  if (next.length === index.length) return false;
  await writeIndex(next, "Remove problem " + id + " from index");
  await deleteProblemFile("problems/" + id + "/problem.json", "Delete problem data " + id);
  await deleteProblemFile("problems/" + id + "/statement.pdf", "Delete problem statement " + id);
  return true;
}

export async function getStoredStatement(value) {
  const id = safeId(value);
  const problem = await getStoredProblem(id);
  if (!problem?.statementName) return null;
  return readProblemFile("problems/" + id + "/statement.pdf");
}
