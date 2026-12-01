import { getCurrentUser, publicUser, json } from "../../lib/auth.js";

export async function GET(request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) return json({ user: null }, 200);
    return json({ user: publicUser(user) });
  } catch (error) {
    console.error("Session lookup failed:", error);
    return json({ error: error.message || "Could not check your session." }, 500);
  }
}
