import "dotenv/config";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@/db";
import { users, sessions, courseLessons, coursePdfChunks, residanatQuestions, residanatAttempts } from "@/db/schema";
import type { CourseData } from "@/lib/courses-model";
import type { PracticeData } from "@/lib/residanat-model";
import oldExam from "@/data/residanat/constantine-2024-10.json";

const loopbacks = ["localhost", "127.0.0.1", "[::1]"];
const createdUsers: string[] = [];
function pdf(padding = 0): Buffer {
  const stream = `BT\n/F1 16 Tf\n50 740 Td\n(Cours de medecine) Tj\n%${"x".repeat(padding)}\nET\n`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`];
  let text = "%PDF-1.4\n"; const offsets = [0];
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(text)); text += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const start = Buffer.byteLength(text); text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(text);
}
async function browserCheck(origin: string, token: string, otherToken: string) {
  if (!process.env.PLAYWRIGHT_MODULE) return;
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    for (const [i, viewport] of [{ width: 390, height: 844 }, { width: 1440, height: 900 }].entries()) {
      const context = await browser.newContext({ viewport });
      try {
        await context.addCookies([{ name: "sb_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
        const page = await context.newPage(); const errors: string[] = [];
        page.on("pageerror", (error: Error) => errors.push(error.message));
        assert.equal((await page.goto(`${origin}/dashboard/cours`))?.status(), 200);
        assert.equal(await page.getByTestId("course-year").count(), 6);
        if (!i) { await mkdir(".artifacts/cours", { recursive: true }); await page.screenshot({ path: ".artifacts/cours/years-mobile.png" }); }
        await page.getByRole("button", { name: `Ouvrir ${i === 0 ? "4ᵉ" : "5ᵉ"} année`, exact: true }).click();
        await page.getByRole("button", { name: "+ Ajouter une spécialité", exact: true }).first().click();
        let dialog = page.getByRole("dialog"); const moduleName = `Anatomie ${i === 0 ? "mobile" : "bureau"}`;
        await dialog.getByLabel("Nom de la spécialité").fill(moduleName);
        await dialog.getByRole("button", { name: "Choisir 🫀", exact: true }).click();
        await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click(); await dialog.waitFor({ state: "hidden" });
        await page.getByRole("button", { name: `Ouvrir ${moduleName}`, exact: true }).click();
        await page.getByRole("button", { name: "+ Ajouter un cours", exact: true }).first().click();
        dialog = page.getByRole("dialog");
        await dialog.getByLabel("Titre du cours").fill("Le cœur — introduction");
        const bytes = pdf();
        await dialog.getByLabel(/PDF \(facultatif/).setInputFiles({ name: "coeur.pdf", mimeType: "application/pdf", buffer: bytes });
        await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click(); await dialog.waitFor({ state: "hidden" });
        const lesson = page.getByTestId("course-lesson"); await lesson.waitFor();
        assert.ok((await lesson.innerText()).includes("Le cœur — introduction"));
        const href = await lesson.getByRole("link", { name: /Ouvrir le PDF/ }).getAttribute("href"); assert.ok(href);
        const fileResponse = await context.request.get(origin + href); assert.equal(fileResponse.status(), 200); assert.deepEqual(await fileResponse.body(), bytes);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
        await page.reload(); await page.getByTestId("course-lesson").waitFor();
        assert.equal(new URL(page.url()).searchParams.get("annee"), String(i === 0 ? 4 : 5));
        if (!i) { await page.getByRole("button", { name: "Ouvrir le menu" }).click(); assert.equal(await page.getByRole("link", { name: "Cours · privé" }).count(), 1); }
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
    const outsider = await browser.newContext();
    try {
      await outsider.addCookies([{ name: "sb_session", value: otherToken, url: origin, httpOnly: true, sameSite: "Lax" }]);
      const page = await outsider.newPage(); const denied = await page.goto(`${origin}/dashboard/cours`);
      // A streamed Next.js not-found page may have already sent HTTP 200 headers.
      assert.ok(denied && [200, 404].includes(denied.status()));
      assert.equal(await page.getByTestId("course-year").count(), 0);
      assert.equal(await page.getByTestId("course-lesson").count(), 0);
      assert.equal(await page.getByRole("heading", { name: "Cours", exact: true }).count(), 0);
      assert.equal(await page.getByRole("link", { name: "Cours · privé" }).count(), 0);
    } finally { await outsider.close(); }
  } finally { await browser.close(); }
  console.log("PASS browser: six years, custom specialties, emoji, PDF and private access on phone/desktop");
}

async function main() {
  const database = new URL(process.env.DATABASE_URL ?? ""), server = new URL(process.env.COURSES_TEST_ORIGIN ?? "http://127.0.0.1:3314");
  assert.ok(loopbacks.includes(database.hostname) && /^\/sb_courses_test_[a-f0-9]+$/.test(database.pathname) && !database.search, "Only a disposable local course test database is allowed.");
  assert.ok(server.protocol === "http:" && loopbacks.includes(server.hostname));
  const ownerId = process.env.OWNER_USER_ID; assert.ok(ownerId && /^[0-9a-f-]{36}$/i.test(ownerId));
  const otherId = randomUUID(), ownerToken = randomBytes(32).toString("hex"), otherToken = randomBytes(32).toString("hex"), origin = server.origin;
  const request = (path: string, method = "GET", body?: unknown, auth = ownerToken, headers: Record<string, string> = {}) => fetch(origin + path, { method, redirect: "manual",
    headers: { ...(auth ? { Cookie: `sb_session=${auth}` } : {}), ...(body === undefined ? {} : Buffer.isBuffer(body) ? { "Content-Type": "application/octet-stream" } : { "Content-Type": "application/json" }), ...headers },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body as unknown as BodyInit : JSON.stringify(body),
  });
  const data = async () => { const r = await request("/api/cours"); assert.equal(r.status, 200); return await r.json() as CourseData; };
  assert.equal((await request("/api/health", "GET", undefined, "")).status, 200);
  await db.insert(users).values([{ id: ownerId, email: `${ownerId}@example.test`, name: "Synthetic owner", passwordHash: "disabled" }, { id: otherId, email: `${otherId}@example.test`, name: "susan", passwordHash: "disabled" }]);
  createdUsers.push(ownerId, otherId); const expiresAt = new Date(Date.now() + 3600_000);
  await db.insert(sessions).values([{ token: ownerToken, userId: ownerId, expiresAt }, { token: otherToken, userId: otherId, expiresAt }]);
  assert.equal((await request("/api/cours", "GET", undefined, "")).status, 401);
  assert.equal((await request("/api/cours", "GET", undefined, otherToken)).status, 403);
  assert.equal((await request("/api/cours", "POST", { type: "specialty", year: 1, name: "Test", emoji: "🩺" }, ownerToken, { Origin: "https://untrusted.example", "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.deepEqual(await data(), { specialties: [], lessons: [] });
  assert.equal((await request("/api/cours", "POST", { type: "specialty", year: 7, name: "Test", emoji: "🩺" })).status, 400);
  assert.equal((await request("/api/cours", "POST", { type: "specialty", year: 1, name: "Test", emoji: "texte" })).status, 400);
  const created = await request("/api/cours", "POST", { type: "specialty", year: 1, name: "Anatomie", emoji: "🫀" }); assert.equal(created.status, 201);
  const moduleId = (await created.json()).id as string;
  assert.equal((await request("/api/cours", "POST", { type: "specialty", year: 1, name: "anatomie", emoji: "🩺" })).status, 409);
  assert.equal((await request("/api/cours", "POST", { type: "specialty", year: 6, name: "Anatomie", emoji: "🧠" })).status, 201);
  assert.equal((await request("/api/cours", "POST", { type: "specialty", year: 1, name: "Biologie", emoji: "🧬" })).status, 201);
  const plain = await request("/api/cours", "POST", { type: "lesson", specialtyId: moduleId, title: "Cours sans PDF" }); assert.equal(plain.status, 201);
  const plainId = (await plain.json()).id as string;

  const old = await (await request(`/api/residanat?document=${oldExam.id}`)).json() as PracticeData;
  const oldQ = old.questions.find(q => q.sourceNumber === 1)!;
  assert.equal((await request(`/api/residanat/${oldQ.id}/answer`, "POST", { attemptId: randomUUID(), version: oldQ.version, selectedOptionIds: oldExam.questions[0].correctOptionIds })).status, 200);
  const previousRows: (typeof residanatQuestions.$inferSelect)[] = await db.select().from(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), eq(residanatQuestions.documentKey, oldExam.id))).orderBy(residanatQuestions.id);
  const previousAttempts = await db.select().from(residanatAttempts).where(eq(residanatAttempts.userId, ownerId)).orderBy(residanatAttempts.id);

  const big = pdf(5 * 1024 * 1024 + 137), hash = createHash("sha256").update(big).digest("hex");
  const start = await request("/api/cours", "POST", { type: "upload", specialtyId: moduleId, title: "Physiologie", fileName: "physiologie.pdf", fileSize: big.length, sha256: hash }); assert.equal(start.status, 201);
  const upload = await start.json() as { id: string; chunkSize: number; chunkCount: number }; assert.ok(upload.chunkCount >= 5);
  assert.equal((await (await request(`/api/cours/uploads/${upload.id}`)).json()).status, "pending");
  assert.equal((await request(`/api/cours/uploads/${upload.id}`, "GET", undefined, otherToken)).status, 403);
  assert.equal((await request(`/api/cours/uploads/${upload.id}`, "POST")).status, 409);
  const first = big.subarray(0, upload.chunkSize);
  assert.equal((await request(`/api/cours/uploads/${upload.id}/0`, "PUT", first)).status, 200);
  assert.equal((await request(`/api/cours/uploads/${upload.id}/0`, "PUT", first)).status, 200);
  const altered = Buffer.from(first); altered[20] ^= 1;
  assert.equal((await request(`/api/cours/uploads/${upload.id}/0`, "PUT", altered)).status, 409);
  assert.equal((await request(`/api/cours/uploads/${upload.id}/1`, "PUT", Buffer.alloc(5))).status, 400);
  assert.equal((await request(`/api/cours/uploads/${upload.id}/1`, "PUT", big.subarray(upload.chunkSize, 2 * upload.chunkSize), otherToken)).status, 403);
  for (let i = 1; i < upload.chunkCount; i++) assert.equal((await request(`/api/cours/uploads/${upload.id}/${i}`, "PUT", big.subarray(i * upload.chunkSize, Math.min(big.length, (i + 1) * upload.chunkSize)))).status, 200);
  const completed = await request(`/api/cours/uploads/${upload.id}`, "POST"); assert.equal(completed.status, 200); const lessonId = (await completed.json()).id as string;
  assert.deepEqual(await (await request(`/api/cours/uploads/${upload.id}`)).json(), { status: "complete", lessonId });
  assert.equal((await (await request(`/api/cours/uploads/${upload.id}`, "POST")).json()).id, lessonId);
  const file = await request(`/api/cours/files/${lessonId}`); assert.equal(file.status, 200); assert.match(file.headers.get("cache-control") ?? "", /private, no-store/); assert.match(file.headers.get("content-type") ?? "", /application\/pdf/);
  assert.equal(createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex"), hash);
  assert.match((await request(`/api/cours/files/${lessonId}?download=1`)).headers.get("content-disposition") ?? "", /^attachment/);
  assert.equal((await request(`/api/cours/files/${lessonId}`, "GET", undefined, "")).status, 401);
  assert.equal((await request(`/api/cours/files/${lessonId}`, "GET", undefined, otherToken)).status, 403);
  const small = pdf(), smallHash = createHash("sha256").update(small).digest("hex");
  const attach = await (await request("/api/cours", "POST", { type: "upload", specialtyId: moduleId, lessonId: plainId, title: "Cours sans PDF", fileName: "cours.pdf", fileSize: small.length, sha256: smallHash })).json();
  assert.equal((await request(`/api/cours/uploads/${attach.id}/0`, "PUT", small)).status, 200);
  assert.equal((await (await request(`/api/cours/uploads/${attach.id}`, "POST")).json()).id, plainId);
  assert.deepEqual(Buffer.from(await (await request(`/api/cours/files/${plainId}`)).arrayBuffer()), small);
  const bad = await (await request("/api/cours", "POST", { type: "upload", specialtyId: moduleId, lessonId: plainId, title: "Cours sans PDF", fileName: "mauvais.pdf", fileSize: small.length, sha256: "0".repeat(64) })).json();
  assert.equal((await request(`/api/cours/uploads/${bad.id}/0`, "PUT", small)).status, 200);
  assert.equal((await request(`/api/cours/uploads/${bad.id}`, "POST")).status, 400);
  assert.deepEqual(Buffer.from(await (await request(`/api/cours/files/${plainId}`)).arrayBuffer()), small);
  assert.equal((await request(`/api/cours/uploads/${bad.id}`, "DELETE")).status, 200);
  assert.equal((await request("/api/cours", "PATCH", { type: "lesson", id: plainId, title: "Cours renommé" })).status, 200);
  assert.equal((await data()).lessons.find(item => item.id === plainId)?.title, "Cours renommé");
  assert.deepEqual(await db.select().from(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), eq(residanatQuestions.documentKey, oldExam.id))).orderBy(residanatQuestions.id), previousRows);
  assert.deepEqual(await db.select().from(residanatAttempts).where(eq(residanatAttempts.userId, ownerId)).orderBy(residanatAttempts.id), previousAttempts);
  console.log("PASS API: private years, specialties, chunked PDF >4.5 MB, retry, integrity and old Résidanat data");
  await browserCheck(origin, ownerToken, otherToken);
  assert.equal((await request("/api/cours", "DELETE", { type: "specialty", id: moduleId })).status, 200);
  assert.equal((await db.select().from(courseLessons).where(eq(courseLessons.specialtyId, moduleId))).length, 0);
  assert.equal((await db.select().from(coursePdfChunks).where(inArray(coursePdfChunks.lessonId, [lessonId, plainId]))).length, 0);
  console.log("PASS cleanup: deleting a specialty removes only its own courses and PDF chunks");
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try { if (createdUsers.length) await db.delete(users).where(inArray(users.id, createdUsers)); }
  finally { await pool.end(); }
});
