import { MongoClient, ObjectId } from "mongodb";
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const COOKIE_NAME = "gppgrader_session";
const SESSION_SECONDS = 60 * 60 * 24 * 7;
let clientPromise;

export async function getUsersCollection() {
  return (await getDatabase()).collection("users");
}

export async function getDatabase() {
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not configured in Vercel.");
  if (!clientPromise) {
    const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    clientPromise = client.connect().catch((error) => {
      clientPromise = null;
      throw error;
    });
  }
  const client = await clientPromise;
  const db = client.db(process.env.MONGODB_DB || "spkgrader");
  const users = db.collection("users");

  // Remove the old unique email index because accounts now use usernames only.
  const indexes = await users.listIndexes().toArray();
  if (indexes.some((index) => index.name === "email_1")) {
    await users.dropIndex("email_1");
  }

  await users.createIndex(
    { username: 1 },
    { unique: true, collation: { locale: "en", strength: 2 }, name: "username_unique_ci" }
  );
  await users.createIndex(
    { displayNameLower: 1 },
    { unique: true, sparse: true, name: "display_name_unique_ci" }
  );
  await users.createIndex(
    { identityKeys: 1 },
    { unique: true, sparse: true, name: "account_identity_unique" }
  );
  return db;
}

export function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers });
}

export function checkSameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function cookieValue(request) {
  const cookie = request.headers.get("cookie") || "";
  const entry = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(COOKIE_NAME + "="));
  return entry ? decodeURIComponent(entry.slice(COOKIE_NAME.length + 1)) : "";
}

function secret() {
  if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32) {
    throw new Error("AUTH_SECRET must be set to a random value of at least 32 characters.");
  }
  return process.env.AUTH_SECRET;
}

export function assertAuthConfigured() {
  secret();
}

function sign(value) {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

export function createSession(userId) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: userId, iat: now, exp: now + SESSION_SECONDS })).toString("base64url");
  const unsigned = header + "." + payload;
  return unsigned + "." + sign(unsigned);
}

function verifySession(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const unsigned = parts[0] + "." + parts[1];
  const expected = Buffer.from(sign(unsigned));
  const actual = Buffer.from(parts[2]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!payload.sub || !Number.isInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sessionCookie(token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return COOKIE_NAME + "=" + encodeURIComponent(token) + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + SESSION_SECONDS + secure;
}

export function clearSessionCookie() {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return COOKIE_NAME + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" + secure;
}

export async function getCurrentUser(request) {
  const token = cookieValue(request);
  const payload = token ? verifySession(token) : null;
  if (!payload || !ObjectId.isValid(payload.sub)) return null;
  const users = await getUsersCollection();
  const user = await users.findOne({ _id: new ObjectId(payload.sub) });
  return user || null;
}

export function publicUser(user) {
  return {
    id: user._id.toString(),
    username: user.username,
    displayName: user.displayName || user.username,
    createdAt: user.createdAt,
    progress: user.progress || { completedLessons: [], completedProblems: [], xp: 0, lastLesson: "" }
  };
}

export async function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = await scrypt(password, salt, 64);
  return { salt, hash: Buffer.from(hash).toString("hex") };
}

export async function verifyPassword(password, salt, expectedHash) {
  const actual = Buffer.from(await scrypt(password, salt, 64));
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function validPassword(value) {
  return typeof value === "string" && value.length >= 8 && value.length <= 128;
}
