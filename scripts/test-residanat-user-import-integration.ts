import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@/db";
import { users, sessions, residanatQuestions, residanatDocumentImports, residanatAttempts } from "@/db/schema";
import oldExam from "@/data/residanat/constantine-2024-10.json";
import type { PracticeData } from "@/lib/residanat-model";

const loopbacks = ["localhost", "127.0.0.1", "[::1]"];
const createdUsers: string[] = [];

function samplePdf(includeAnswers = true): Buffer {
  const lines = ["1. Quelle exploration cardiaque ?", "A. ECG", "B. Bilan renal", "C. Echographie cardiaque", "D. Glycemie", "E. Radiographie", "2. Quel marqueur cardiaque ?", "A. Creatinine", "B. Troponine", "C. Uree", "D. Sodium", "E. Potassium"];
  if (includeAnswers) lines.push("Corrige Type", "1 AC  2 B");
  const stream = `BT\n/F1 16 Tf\n24 TL\n50 760 Td\n${lines.map(line => `(${line.replace(/[\\()]/g, "\\$&")}) Tj\nT*`).join("\n")}\nET\n`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`];
  let text = "%PDF-1.4\n"; const offsets = [0];
  for (const [i, object] of objects.entries()) { offsets.push(Buffer.byteLength(text)); text += `${i + 1} 0 obj\n${object}\nendobj\n`; }
  const start = Buffer.byteLength(text); text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(text);
}

async function browserCheck(origin: string, token: string) {
  if (!process.env.PLAYWRIGHT_MODULE) return;
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      await desktop.addCookies([{ name: "sb_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
      const page = await desktop.newPage(); page.setDefaultTimeout(120_000);
      assert.equal((await page.goto(`${origin}/dashboard/residanat`))?.status(), 200);
      await page.getByRole("button", { name: "Importer PDF / images" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByTestId("import-files").setInputFiles({ name: "annale-sans-corrige.pdf", mimeType: "application/pdf", buffer: samplePdf(false) });
      await dialog.getByRole("button", { name: "Lire les questions" }).click();
      await dialog.getByText("2 QCM détectés", { exact: true }).waitFor();
      const confirm = dialog.getByRole("checkbox", { name: /J’ai vérifié les énoncés/ });
      await confirm.check();
      assert.equal(await dialog.getByRole("button", { name: "Enregistrer 2 QCM" }).isDisabled(), true);
      await dialog.getByText("Ajouter ou corriger une grille de réponses", { exact: true }).click();
      await dialog.getByLabel("Grille de réponses").fill("1 AC\n2 B");
      await dialog.getByRole("button", { name: "Appliquer la grille" }).click();
      await confirm.check();
      assert.equal(await dialog.getByRole("button", { name: "Enregistrer 2 QCM" }).isEnabled(), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
    } finally { await desktop.close(); }
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      await context.addCookies([{ name: "sb_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
      const page = await context.newPage(); page.setDefaultTimeout(120_000);
      const errors: string[] = []; page.on("pageerror", (error: Error) => errors.push(error.message));
      assert.equal((await page.goto(`${origin}/dashboard/residanat`))?.status(), 200);
      await page.getByRole("button", { name: "Importer PDF / images" }).click();
      const dialog = page.getByRole("dialog");
      const pdf = samplePdf();
      await dialog.getByTestId("import-files").setInputFiles({ name: "annale-factice.pdf", mimeType: "application/pdf", buffer: pdf });
      await dialog.getByRole("button", { name: "Lire les questions" }).click();
      await dialog.getByText("2 QCM détectés", { exact: true }).waitFor();
      await mkdir(".artifacts/residanat-user-import", { recursive: true });
      await page.screenshot({ path: ".artifacts/residanat-user-import/review-mobile.png" });
      assert.equal(await dialog.getByTestId("import-candidate").count(), 2);
      await dialog.getByTestId("import-candidate").first().locator("summary").click();
      assert.equal(await dialog.getByLabel("Spécialité proposée").first().inputValue(), "Cardiologie");
      assert.equal(await dialog.getByRole("checkbox", { name: "A · réponse du document" }).first().isChecked(), true);
      await dialog.getByRole("checkbox", { name: /J’ai vérifié les énoncés/ }).check();
      const result = page.waitForResponse((r: { url: () => string; status: () => number; request: () => { method: () => string; postData: () => string | null } }) => {
        if (!r.url().endsWith("/api/residanat/import") || r.request().method() !== "POST" || r.status() !== 201) return false;
        const body = r.request().postData() ?? "";
        assert.ok(!body.includes("data:application/pdf") && !body.includes("data:image/"));
        return true;
      });
      await dialog.getByRole("button", { name: "Enregistrer 2 QCM" }).click(); await result;
      await dialog.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Importer PDF / images" }).click();
      const again = page.getByRole("dialog");
      await again.getByTestId("import-files").setInputFiles({ name: "annale-factice.pdf", mimeType: "application/pdf", buffer: pdf });
      await again.getByRole("button", { name: "Lire les questions" }).click();
      await again.getByText("Document déjà enregistré", { exact: true }).waitFor();
      await again.getByRole("button", { name: "Fermer l’import" }).click();

      const png = await page.evaluate(() => {
        const canvas = document.createElement("canvas"); canvas.width = 1800; canvas.height = 1200;
        const ctx = canvas.getContext("2d")!; ctx.fillStyle = "white"; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "black"; ctx.font = "bold 52px Arial";
        ["1. Quel examen etudie le coeur ?", "A. ECG", "B. Urine", "C. Toux", "D. Peau", "E. Os", "Corrige Type", "1 A"].forEach((line, index) => ctx.fillText(line, 70, 100 + index * 110));
        return canvas.toDataURL("image/png").split(",")[1];
      });
      await page.getByRole("button", { name: "Importer PDF / images" }).click();
      const imageDialog = page.getByRole("dialog");
      await imageDialog.getByTestId("import-files").setInputFiles({ name: "question-factice.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
      await imageDialog.getByRole("button", { name: "Lire les questions" }).click();
      await imageDialog.getByText("1 QCM détecté", { exact: true }).waitFor();
      const card = imageDialog.getByTestId("import-candidate").first(); await card.locator("summary").click();
      assert.ok((await card.innerText()).includes("Cardiologie"));
      const checkbox = card.getByRole("checkbox", { name: "A · réponse du document" });
      if (!(await checkbox.count())) {
        await imageDialog.locator("details").filter({ hasText: "Corriger le texte lu" }).locator("summary").click();
        throw new Error(`Synthetic image OCR did not find A. Recognized text:\n${await imageDialog.getByLabel("Texte reconnu", { exact: true }).inputValue()}`);
      }
      if (!(await checkbox.isChecked())) await checkbox.check();
      await imageDialog.getByRole("checkbox", { name: /J’ai vérifié les énoncés/ }).check();
      await imageDialog.getByRole("button", { name: "Enregistrer 1 QCM" }).click();
      await imageDialog.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
      const personalKey = `upload-${"c".repeat(64)}`;
      assert.equal((await page.goto(`${origin}/dashboard/residanat?mode=cases&view=questions&document=${personalKey}`))?.status(), 200);
      const personalCase = page.getByTestId("clinical-case"); await personalCase.waitFor();
      assert.ok((await personalCase.innerText()).includes("douleur thoracique"));
      assert.equal(await personalCase.getByRole("link", { name: /Voir la situation/ }).count(), 0);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  } finally { await browser.close(); }
  console.log("PASS browser: PDF text on desktop/mobile, local image OCR, review, duplicate detection and saving");
}

async function main() {
  const database = new URL(process.env.DATABASE_URL ?? "");
  const server = new URL(process.env.RESIDANAT_TEST_ORIGIN ?? "http://127.0.0.1:3314");
  assert.ok(loopbacks.includes(database.hostname) && /^\/sb_residanat_test_[a-f0-9]+$/.test(database.pathname) && !database.search, "Use only a disposable local test database.");
  assert.ok(server.protocol === "http:" && loopbacks.includes(server.hostname));
  const ownerId = process.env.OWNER_USER_ID; assert.ok(ownerId && /^[0-9a-f-]{36}$/i.test(ownerId));
  const otherId = randomUUID(), ownerToken = randomBytes(32).toString("hex"), otherToken = randomBytes(32).toString("hex");
  const origin = server.origin;
  const request = (path: string, method = "GET", body?: unknown, token = ownerToken, extra: Record<string, string> = {}) => fetch(origin + path, { method, redirect: "manual",
    headers: { ...(token ? { Cookie: `sb_session=${token}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body) });
  assert.equal((await request("/api/health", "GET", undefined, "")).status, 200);
  await db.insert(users).values([{ id: ownerId, email: `${ownerId}@example.test`, name: "Synthetic owner", passwordHash: "disabled" }, { id: otherId, email: `${otherId}@example.test`, name: "susan", passwordHash: "disabled" }]);
  createdUsers.push(ownerId, otherId);
  const expiresAt = new Date(Date.now() + 3600_000);
  await db.insert(sessions).values([{ token: ownerToken, userId: ownerId, expiresAt }, { token: otherToken, userId: otherId, expiresAt }]);
  const fingerprint = "c".repeat(64), clinicalCase = { id: `upload-${fingerprint.slice(0, 24)}-cas-1`, title: "Cas clinique 1", context: "Un patient consulte pour une douleur thoracique et un ECG anormal.", sourcePage: 1 };
  const q = { specialty: "Cardiologie", lesson: "Syndromes coronariens", prompt: "Quel examen demander ?", options: [{ id: "A", text: "ECG" }, { id: "B", text: "Troponine" }, { id: "C", text: "Urée" }], correctOptionIds: ["A", "B"], clinicalCase, sourceNumber: 1, sourcePage: 1 };
  const batch = { title: "Annale personnelle test", fingerprint, confirmed: true, questions: [q, { ...q, prompt: "Quelle surveillance choisir ?", sourceNumber: 2 }] };
  assert.equal((await request(`/api/residanat/import?fingerprint=${fingerprint}`, "GET", undefined, "")).status, 401);
  assert.equal((await request(`/api/residanat/import?fingerprint=${fingerprint}`, "GET", undefined, otherToken)).status, 403);
  assert.equal((await request("/api/residanat/import", "POST", batch, otherToken)).status, 403);
  assert.equal((await request("/api/residanat/import", "POST", batch, ownerToken, { Origin: "https://untrusted.example", "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await request("/api/residanat/import", "POST", { ...batch, confirmed: false })).status, 400);
  assert.equal((await request("/api/residanat/import", "POST", { ...batch, questions: [{ ...q, correctOptionIds: [] }] })).status, 400);
  assert.equal((await db.select().from(residanatDocumentImports).where(eq(residanatDocumentImports.userId, ownerId))).length, 0);
  const initial = await (await request(`/api/residanat?document=${oldExam.id}`)).json() as PracticeData;
  assert.equal(initial.questions.length, 150);
  const previousQuestion = initial.questions.find(item => item.sourceNumber === 1)!;
  assert.equal((await request(`/api/residanat/${previousQuestion.id}/answer`, "POST", { attemptId: randomUUID(), version: previousQuestion.version, selectedOptionIds: oldExam.questions[0].correctOptionIds })).status, 200);
  const previousRows: (typeof residanatQuestions.$inferSelect)[] = await db.select().from(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), eq(residanatQuestions.documentKey, oldExam.id))).orderBy(residanatQuestions.id);
  const previousAttempts = await db.select().from(residanatAttempts).where(eq(residanatAttempts.userId, ownerId)).orderBy(residanatAttempts.id);
  assert.equal(previousAttempts.length, 1);
  const submissions = await Promise.all([request("/api/residanat/import", "POST", batch), request("/api/residanat/import", "POST", batch), request("/api/residanat/import", "POST", batch)]);
  assert.equal(submissions.filter(r => r.status === 201).length, 1); assert.equal(submissions.filter(r => r.status === 200).length, 2);
  const docKey = `upload-${fingerprint}`;
  const rows = await db.select().from(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), eq(residanatQuestions.documentKey, docKey))).orderBy(residanatQuestions.sourceNumber);
  assert.equal(rows.length, 2); assert.deepEqual(rows[0].clinicalCase, clinicalCase);
  assert.deepEqual(await db.select().from(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), eq(residanatQuestions.documentKey, oldExam.id))).orderBy(residanatQuestions.id), previousRows);
  assert.deepEqual(await db.select().from(residanatAttempts).where(eq(residanatAttempts.userId, ownerId)).orderBy(residanatAttempts.id), previousAttempts);
  assert.equal((await db.select().from(residanatDocumentImports).where(and(eq(residanatDocumentImports.userId, ownerId), eq(residanatDocumentImports.documentKey, docKey)))).length, 1);
  assert.equal((await (await request(`/api/residanat/import?fingerprint=${fingerprint}`)).json()).import.status, "exists");
  assert.equal((await (await request(`/api/residanat/import?fingerprint=${oldExam.sourceSha256}`)).json()).import.status, "known");
  assert.equal((await request(`/api/residanat/${rows[0].id}`, "DELETE")).status, 200);
  assert.equal((await (await request("/api/residanat/import", "POST", batch)).json()).status, "exists");
  assert.equal((await db.select().from(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), eq(residanatQuestions.documentKey, docKey)))).length, 1);
  const data = await (await request(`/api/residanat?mode=cases&document=${docKey}`)).json() as PracticeData;
  assert.equal(data.questions.length, 1); assert.ok(!("correctOptionIds" in data.questions[0]));
  console.log("PASS API: owner-only, CSRF, no guessed answers, transactional idempotence, case grouping and deletion preservation");
  await browserCheck(origin, ownerToken);
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try { if (createdUsers.length) await db.delete(users).where(inArray(users.id, createdUsers)); }
  finally { await pool.end(); }
});
