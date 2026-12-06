import { getUsersCollection, json } from "../lib/auth.js";

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const requested = url.searchParams.get("category") || "overall";
    const category = ["overall", "problems", "lessons"].includes(requested) ? requested : "overall";
    const score = category === "problems"
      ? { $size: { $ifNull: ["$progress.completedProblems", []] } }
      : category === "lessons"
        ? { $size: { $ifNull: ["$progress.completedLessons", []] } }
        : { $ifNull: ["$progress.xp", 0] };

    const users = await getUsersCollection();
    const rows = await users.aggregate([
      { $project: { _id: 0, displayName: { $ifNull: ["$displayName", "$username"] }, score } },
      { $sort: { score: -1, displayName: 1 } },
      { $limit: 100 }
    ]).toArray();

    return json({
      category,
      leaderboard: rows.map((row, index) => ({
        rank: index + 1,
        displayName: row.displayName,
        score: row.score
      }))
    });
  } catch (error) {
    console.error("Leaderboard read failed:", error);
    return json({ error: error.message || "Could not load the leaderboard." }, 500);
  }
}
