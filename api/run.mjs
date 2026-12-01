import { ObjectId } from "mongodb";
import { getDatabase } from "../lib/auth.js";

const encodeBase64 = (value) => Buffer.from(value, "utf8").toString("base64");
const decodeBase64 = (value) =>
  value ? Buffer.from(value, "base64").toString("utf8") : "";

const normalizeOutput = (value) =>
  value
    .replace(/\r\n/g, "\n")
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .join("\n");

const getHint = (diagnostic) => {
  const message = diagnostic.toLowerCase();

  if (/expected ['"]?;|expected.*semicolon/.test(message)) {
    return "Possible mistake: You may have forgotten a semicolon (;) at the end of a statement.";
  }
  if (/was not declared in this scope|undeclared identifier/.test(message)) {
    return "Possible mistake: Check whether the variable or function name is spelled correctly and declared before use.";
  }
  if (/expected ['"]?\}|expected.*brace/.test(message)) {
    return "Possible mistake: Check for a missing closing brace (}).";
  }
  if (/expected ['"]?\)|expected.*parenthesis/.test(message)) {
    return "Possible mistake: Check for a missing closing parenthesis () or an extra one.";
  }
  if (/no matching function|no matching.*overload/.test(message)) {
    return "Possible mistake: Check the number and types of arguments passed to this function.";
  }
  if (/cannot convert|conversion.*invalid/.test(message)) {
    return "Possible mistake: Check whether the variable types are compatible.";
  }
  if (/redefinition|already defined/.test(message)) {
    return "Possible mistake: This variable or function may have been declared more than once.";
  }
  return "Check the compiler message above. It usually points to the location and type of the problem.";
};

async function runSingle(sourceCode, stdin) {
  const response = await fetch(
    "https://ce.judge0.com/submissions?base64_encoded=true&wait=true",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source_code: encodeBase64(sourceCode),
        language_id: 54,
        stdin: encodeBase64(stdin),
        cpu_time_limit: 5,
        cpu_extra_time: 2,
        wall_time_limit: 10,
        memory_limit: 128000
      })
    }
  );

  if (!response.ok) {
    throw new Error("The compiler service is unavailable. Please try again.");
  }

  const result = await response.json();
  const compileOutput = decodeBase64(result.compile_output);
  const stderr = decodeBase64(result.stderr);
  const stdout = decodeBase64(result.stdout);
  const status = result.status?.description || "Unknown status";

  if (result.status?.id === 6) {
    const diagnostic = compileOutput || stderr || "Compilation failed.";
    return {
      kind: "compile_error",
      status,
      diagnostic,
      hint: getHint(diagnostic)
    };
  }

  if (result.status?.id === 3) {
    return { kind: "success", status, stdout, stderr };
  }

  return {
    kind: "runtime_error",
    status,
    stdout,
    stderr,
    hint: stderr ? getHint(stderr) : "Check your program logic, input, and resource usage."
  };
}
async function runSubmission(sourceCode, testCases) {
  if (!Array.isArray(testCases) || testCases.length === 0) {
    throw new Error("No test cases are configured.");
  }

  const results = [];

  for (const test of testCases) {
    const result = await runSingle(sourceCode, test.input || "");

    if (result.kind === "success") {
      const passed = normalizeOutput(result.stdout) === normalizeOutput(String(test.expected ?? ""));
      results.push({ status: passed ? "Passed" : "Wrong Answer" });
    } else {
      results.push({ status: result.status });
    }
  }

  const passed = results.filter((result) => result.status === "Passed").length;
  return { passed, total: results.length, results };
}

export async function POST(request) {
  try {
    const body = await request.json();
    const sourceCode = body?.source_code;

    if (typeof sourceCode !== "string" || sourceCode.trim().length === 0 || sourceCode.length > 20000) {
      return Response.json({ error: "Send code up to 20,000 characters." }, { status: 400 });
    }

    if (body.mode === "run") {
      const stdin = typeof body.stdin === "string" ? body.stdin : "";
      if (stdin.length > 10000) {
        return Response.json({ error: "Input must be 10,000 characters or less." }, { status: 400 });
      }
      const result = await runSingle(sourceCode, stdin);
      return Response.json(result);
    }

    let testCases;
    if (typeof body.problem_id === "string") {
      if (!ObjectId.isValid(body.problem_id)) return Response.json({ error: "Problem was not found." }, { status: 404 });
      const problem = await (await getDatabase()).collection("casualProblems").findOne(
        { _id: new ObjectId(body.problem_id) }, { projection: { tests: 1 } }
      );
      if (!problem) return Response.json({ error: "Problem was not found." }, { status: 404 });
      testCases = (problem.tests || []).map((test) => ({ input: test.input, expected: test.expectedOutput }));
    } else {
      return Response.json({ error: "Select a problem before submitting." }, { status: 400 });
    }
    const result = await runSubmission(sourceCode, testCases);
    return Response.json(result);
  } catch (error) {
    console.error("Playground run failed:", error);
    return Response.json(
      { error: error.message || "Could not run the code. Please try again." },
      { status: 500 }
    );
  }
}
