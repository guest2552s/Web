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

export async function POST(request) {
  try {
    const body = await request.json();
    const sourceCode = body?.source_code;

    if (typeof sourceCode !== "string" || sourceCode.length === 0 || sourceCode.length > 20000) {
      return Response.json({ error: "Send code up to 20,000 characters." }, { status: 400 });
    }

    const testCases = JSON.parse(process.env.TEST_CASES_JSON || "[]");
    if (!Array.isArray(testCases) || testCases.length === 0) {
      throw new Error("No test cases are configured.");
    }

    const results = [];

    for (const test of testCases) {
      const response = await fetch(
        "https://ce.judge0.com/submissions?base64_encoded=true&wait=true",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source_code: encodeBase64(sourceCode),
            language_id: 54,
            stdin: encodeBase64(test.input)
          })
        }
      );

      if (!response.ok) {
        throw new Error("Judge0 could not run a test.");
      }

      const result = await response.json();
      const actual = decodeBase64(result.stdout);

      if (result.status?.id === 3) {
        const passed = normalizeOutput(actual) === normalizeOutput(test.expected);
        results.push({ status: passed ? "Passed" : "Wrong Answer" });
      } else {
        results.push({ status: result.status?.description || "Run failed" });
      }
    }

    const passed = results.filter((result) => result.status === "Passed").length;
    return Response.json({ passed, total: results.length, results });
  } catch (error) {
    console.error("Playground run failed:", error);
    return Response.json({ error: "Could not run the tests. Please try again." }, { status: 500 });
  }
}
