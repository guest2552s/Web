import { getUsersCollection, verifyPassword, createSession, sessionCookie, publicUser, json, checkSameOrigin, assertAuthConfigured } from "../../lib/auth.js";

export async function POST(request) {
  if (!checkSameOrigin(request)) return json({ error: "Request origin is not allowed." }, 403);
  try {
    assertAuthConfigured();
    const body = await request.json();
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!email || !password || password.length > 128) return json({ error: "Enter your email and password." }, 400);

    const users = await getUsersCollection();
    const user = await users.findOne({ email });
    if (!user || !(await verifyPassword(password, user.passwordSalt, user.passwordHash))) {
      return json({ error: "Email or password is incorrect." }, 401);
    }
    const now = new Date();
    await users.updateOne({ _id: user._id }, { $set: { lastLoginAt: now, updatedAt: now } });
    user.lastLoginAt = now;
    return json({ user: publicUser(user) }, 200, { "Set-Cookie": sessionCookie(createSession(user._id.toString())) });
  } catch (error) {
    console.error("Login failed:", error);
    return json({ error: error.message || "Could not log in." }, 500);
  }
}
