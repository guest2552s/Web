import { getCurrentUser, getUsersCollection, publicUser, json, checkSameOrigin } from "../../lib/auth.js";

export async function GET(request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) return json({ error: "Please log in first." }, 401);
    return json({ user: publicUser(user), savedCode: user.savedCode || "" });
  } catch (error) {
    console.error("User data read failed:", error);
    return json({ error: error.message || "Could not load saved data." }, 500);
  }
}

export async function PUT(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403);
  try {
    const user = await getCurrentUser(request);
    if (!user) return json({ error: "Please log in first." }, 401);
    const body = await request.json();
    const updates = { updatedAt: new Date() };

    if (typeof body.displayName === "string") {
      const displayName = body.displayName.trim();
      if (displayName.length < 1 || displayName.length > 40) return json({ error: "Display name must be 1–40 characters." }, 400);
      const users = await getUsersCollection();
      const sameName = await users.findOne({
        _id: { $ne: user._id },
        $or: [{ displayName }, { username: displayName }]
      }, { projection: { _id: 1 }, collation: { locale: "en", strength: 2 } });
      if (sameName) return json({ error: "That display name is already in use. Please choose a different name." }, 409);
      updates.displayName = displayName;
    }
    if (typeof body.savedCode === "string") {
      if (body.savedCode.length > 20000) return json({ error: "Saved code is too long." }, 400);
      updates.savedCode = body.savedCode;
    }
    if (body.progress && typeof body.progress === "object" && !Array.isArray(body.progress)) {
      const progress = body.progress;
      const current = user.progress || {};
      const completedLessons = Array.isArray(progress.completedLessons) ? progress.completedLessons : (current.completedLessons || []);
      const completedProblems = Array.isArray(progress.completedProblems) ? progress.completedProblems : (current.completedProblems || []);
      if (completedLessons.length > 200 || completedProblems.length > 500 ||
          !completedLessons.every((x) => typeof x === "string" && x.length <= 100) ||
          !completedProblems.every((x) => typeof x === "string" && x.length <= 120)) {
        return json({ error: "Progress data is invalid or too large." }, 400);
      }
      const xp = progress.xp === undefined ? (current.xp || 0) : progress.xp;
      if (!Number.isInteger(xp) || xp < 0 || xp > 10000000) return json({ error: "XP value is invalid." }, 400);
      const lastLesson = progress.lastLesson === undefined ? (current.lastLesson || "") : progress.lastLesson;
      if (typeof lastLesson !== "string" || lastLesson.length > 100) return json({ error: "Last lesson value is invalid." }, 400);
      updates.progress = { completedLessons: [...new Set(completedLessons)], completedProblems: [...new Set(completedProblems)], xp, lastLesson };
    }

    if (Object.keys(updates).length === 1) return json({ error: "No supported data was provided." }, 400);
    const users = await getUsersCollection();
    await users.updateOne({ _id: user._id }, { $set: updates });
    const updated = { ...user, ...updates };
    return json({ user: publicUser(updated), savedCode: updated.savedCode || "" });
  } catch (error) {
    console.error("User data save failed:", error);
    return json({ error: error.message || "Could not save your data." }, 500);
  }
}
