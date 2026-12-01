import { getUsersCollection, verifyPassword, createSession, sessionCookie, publicUser, json, checkSameOrigin, assertAuthConfigured } from "../../lib/auth.js";

export async function POST(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403);
  try {
    assertAuthConfigured();
    const body = await request.json();
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!username || !password || password.length > 128) return json({ error: "Enter your username and password." }, 400);

    const users = await getUsersCollection();
    const user = await users.findOne({ username }, { collation: { locale: "en", strength: 2 } });
    if (!user || !(await verifyPassword(password, user.passwordSalt, user.passwordHash))) {
      return json({ error: "Username or password is incorrect." }, 401);
    }
    const now = new Date();
    await users.updateOne({ _id: user._id }, { $set: { lastLoginAt: now, updatedAt: now }, $unset: { email: "" } });
    user.lastLoginAt = now;
    return json({ user: publicUser(user) }, 200, { "Set-Cookie": sessionCookie(createSession(user._id.toString())) });
  } catch (error) {
    console.error("Login failed:", error);
    return json({ error: error.message || "Could not log in." }, 500);
  }
}
