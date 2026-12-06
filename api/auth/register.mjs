import { getUsersCollection, hashPassword, createSession, sessionCookie, publicUser, json, checkSameOrigin, validPassword, assertAuthConfigured } from "../../lib/auth.js";

export async function POST(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403);
  try {
    assertAuthConfigured();
    const body = await request.json();
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
    const password = body.password;
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) return json({ error: "Username must be 3–24 characters using letters, numbers, or underscores." }, 400);
    if (displayName.length < 1 || displayName.length > 40) return json({ error: "Display name must be 1–40 characters." }, 400);
    if (!validPassword(password)) return json({ error: "Password must be 8–128 characters." }, 400);

    const users = await getUsersCollection();
    const existing = await users.findOne({
      $or: [{ username }, { displayName }, { displayNameLower: displayName.toLocaleLowerCase("en") }]
    }, { projection: { _id: 1 }, collation: { locale: "en", strength: 2 } });
    if (existing) return json({ error: "That username or display name is already in use. Please choose another." }, 409);
    const credentials = await hashPassword(password);
    const now = new Date();
    const user = {
      username, displayName, displayNameLower: displayName.toLocaleLowerCase("en"),
      identityKeys: [...new Set([username.toLocaleLowerCase("en"), displayName.toLocaleLowerCase("en")])],
      passwordSalt: credentials.salt, passwordHash: credentials.hash,
      createdAt: now, updatedAt: now, lastLoginAt: now,
      progress: { completedLessons: [], completedProblems: [], xp: 0, lastLesson: "" },
      savedCode: ""
    };
    const result = await users.insertOne(user);
    user._id = result.insertedId;
    return json({ user: publicUser(user) }, 201, { "Set-Cookie": sessionCookie(createSession(user._id.toString())) });
  } catch (error) {
    if (error?.code === 11000) return json({ error: "That username or display name is already in use. Please choose another." }, 409);
    console.error("Registration failed:", error);
    return json({ error: error.message || "Could not create your account." }, 500);
  }
}
