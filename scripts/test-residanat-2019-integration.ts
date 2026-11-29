import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "@/db";
import { users, sessions, residanatQuestions, residanatAttempts, residanatDocumentImports } from "@/db/schema";
import type { PracticeData, PracticeQuestion } from "@/lib/residanat-model";
import medicine from "@/data/residanat/constantine-2019-medecine.json";
import surgery from "@/data/residanat/constantine-2019-chirurgie.json";
import biology from "@/data/residanat/constantine-2019-biologie.json";
import oldExam from "@/data/residanat/constantine-2024-10.json";

const exams = [medicine, surgery, biology];
const loopbacks = ["localhost", "127.0.0.1", "[::1]"];
const createdUsers: string[] = [];

async function browserCheck(origin: string, token: string) {
  if (!process.env.PLAYWRIGHT_MODULE) return;
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      const context = await browser.newContext({ viewport });
      try {
        await context.addCookies([{ name: "sb_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", (error: Error) => errors.push(error.message));
        assert.equal((await page.goto(`${origin}/dashboard/residanat`))?.status(), 200);
        await page.getByRole("button", { name: "Cas cliniques", exact: true }).click();
        await page.waitForURL((url: URL) => url.searchParams.get("mode") === "cases");
        await page.locator("#residanat-document-filter").selectOption(surgery.id);
        await page.waitForURL((url: URL) => url.searchParams.get("document") === surgery.id);
        await page.getByRole("button", { name: "Tous les cas cliniques", exact: true }).click();
        await page.getByTestId("clinical-case").first().waitFor();
        assert.equal(await page.getByTestId("clinical-case").count(), 3);
        await page.getByRole("navigation", { name: "Pagination des questions", exact: true }).getByRole("button", { name: "Suivant →", exact: true }).click();
        await page.waitForURL((url: URL) => url.searchParams.get("page") === "2");
        assert.equal(await page.getByTestId("clinical-case").count(), 3);
        await page.getByRole("button", { name: "1 · Spécialités", exact: true }).click();
        await page.getByRole("button", { name: "Ouvrir la spécialité Urgences", exact: true }).click();
        await page.getByRole("button", { name: "Ouvrir le cours Brûlures et accidents électriques", exact: true }).click();
        const group = page.getByTestId("clinical-case");
        await group.waitFor();
        assert.equal(await group.count(), 1);
        assert.ok((await group.innerText()).includes("Un homme de 65 ans est victime de brûlures"));
        assert.equal(await group.getByTestId("qcm-question").count(), 6);
        assert.ok((await group.innerText()).includes("logo différent"));
        if (viewport.width === 390) {
          await mkdir(".artifacts/residanat-2019", { recursive: true });
          await group.scrollIntoViewIfNeeded();
          await page.screenshot({ path: ".artifacts/residanat-2019/cases-mobile.png" });
        }
        const question = group.getByTestId("qcm-question").first();
        const retry = question.getByRole("button", { name: "Réessayer cette question", exact: true });
        if (await retry.count()) await retry.click();
        await question.getByRole("radio", { name: /Proposition E/ }).check();
        await question.getByRole("button", { name: "Valider ma réponse" }).click();
        await question.getByTestId("qcm-feedback").waitFor();
        assert.match(await question.getByTestId("qcm-feedback").innerText(), /correspond à la grille jointe.*à vérifier/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
        await page.reload();
        await page.getByTestId("clinical-case").waitFor();
        const url = new URL(page.url());
        assert.equal(url.searchParams.get("mode"), "cases");
        assert.equal(url.searchParams.get("document"), surgery.id);
        assert.equal(url.searchParams.get("specialty"), "Urgences");
        assert.equal(url.searchParams.get("lesson"), "Brûlures et accidents électriques");
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
  console.log("PASS browser: case mode, shared vignette, grading, reload, phone and desktop");
}

async function main() {
  const database = new URL(process.env.DATABASE_URL ?? "");
  const server = new URL(process.env.RESIDANAT_TEST_ORIGIN ?? "http://127.0.0.1:3314");
  assert.ok(loopbacks.includes(database.hostname) && /^\/sb_residanat_test_[a-f0-9]+$/.test(database.pathname) && !database.search,
    "Use only a disposable local database named sb_residanat_test_<hex>.");
  assert.ok(server.protocol === "http:" && loopbacks.includes(server.hostname) && !server.username && !server.password,
    "Use only a local server connected to the same disposable database.");
  const ownerId = process.env.OWNER_USER_ID;
  assert.ok(ownerId && /^[0-9a-f-]{36}$/i.test(ownerId));
  const normalId = randomUUID();
  const ownerToken = randomBytes(32).toString("hex");
  const normalToken = randomBytes(32).toString("hex");
  const { origin } = server;
  const request = (path: string, method = "GET", body?: unknown, auth = ownerToken) => fetch(origin + path, {
    method, redirect: "manual",
    headers: { ...(auth ? { Cookie: `sb_session=${auth}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const read = async (query = "") => {
    const response = await request(`/api/residanat?${query}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /private, no-store/);
    return await response.json() as PracticeData;
  };
  const grade = async (question: Pick<PracticeQuestion, "id" | "version">, selectedOptionIds: string[]) => {
    const response = await request(`/api/residanat/${question.id}/answer`, "POST", { attemptId: randomUUID(), version: question.version, selectedOptionIds });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await request("/api/health", "GET", undefined, "")).status, 200);
  await db.insert(users).values([
    { id: ownerId, email: `${ownerId}@example.test`, name: "Synthetic owner", passwordHash: "test-disabled" },
    { id: normalId, email: `${normalId}@example.test`, name: "susan", passwordHash: "test-disabled" },
  ]);
  createdUsers.push(ownerId, normalId);
  const expiresAt = new Date(Date.now() + 3600_000);
  await db.insert(sessions).values([{ token: ownerToken, userId: ownerId, expiresAt }, { token: normalToken, userId: normalId, expiresAt }]);
  assert.equal((await request(`/api/residanat?mode=cases`, "GET", undefined, "")).status, 401);
  assert.equal((await request(`/api/residanat?mode=cases`, "GET", undefined, normalToken)).status, 403);
  // Prime the runtime bootstrap and existing documents, only in this disposable DB.
  assert.equal((await read()).documents.length, 10);
  const historicalKeys = ["constantine-2021-03-27", "constantine-2022-02-19", "constantine-2022-12-10", "constantine-2023-10-28", "constantine-2025-10-25", "constantine-2026-10-17"];
  const historicalRows = await db.select().from(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), inArray(residanatQuestions.documentKey, historicalKeys))).orderBy(residanatQuestions.id);
  assert.equal(historicalRows.length, 810);
  await db.transaction(async tx => {
    await tx.delete(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), inArray(residanatQuestions.documentKey, [...exams.map(exam => exam.id), oldExam.id])));
    await tx.delete(residanatDocumentImports).where(and(eq(residanatDocumentImports.userId, ownerId), inArray(residanatDocumentImports.documentKey, exams.map(exam => exam.id))));
  });

  // One edited historical row and its attempt; missing old rows stand for deletions.
  const q = oldExam.questions[0];
  const [old] = await db.insert(residanatQuestions).values({ userId: ownerId, documentKey: oldExam.id, sourceNumber: q.number, sourcePage: q.page,
    specialty: q.specialty, lesson: "Cours personnel préservé", prompt: `${q.prompt} (personnalisé)`, options: q.options,
    correctOptionIds: q.correctOptionIds, source: oldExam.sourceUrl, explanation: "Ancien corrigé personnel conservé.", version: 3 }).returning();
  const oldAttempt = randomUUID();
  await db.insert(residanatAttempts).values({ id: oldAttempt, userId: ownerId, questionId: old.id, questionVersion: old.version,
    selectedOptionIds: q.correctOptionIds, isCorrect: true, feedback: { isCorrect: true, selectedOptionIds: q.correctOptionIds, correctOptionIds: q.correctOptionIds, explanation: old.explanation } });
  const previousAttempts = await db.select().from(residanatAttempts).where(eq(residanatAttempts.userId, ownerId)).orderBy(residanatAttempts.id);
  const lists = await Promise.all([read(), read(), read()]);
  for (const list of lists) assert.equal(list.documents.length, 10);
  for (const exam of exams) {
    const receipt = lists[0].documents.find(d => d.id === exam.id);
    assert.ok(receipt); assert.equal(receipt.questionCount, 100); assert.equal(receipt.remainingCount, 100);
    const receipts = await db.select().from(residanatDocumentImports).where(and(eq(residanatDocumentImports.userId, ownerId), eq(residanatDocumentImports.documentKey, exam.id)));
    assert.equal(receipts.length, 1); assert.equal(receipts[0].sourceSha256, exam.sourceSha256);
    const rows: (typeof residanatQuestions.$inferSelect)[] = await db.select().from(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), eq(residanatQuestions.documentKey, exam.id))).orderBy(residanatQuestions.sourceNumber);
    assert.equal(rows.length, 100);
    for (const [i, row] of rows.entries()) {
      const question = exam.questions[i];
      assert.equal(row.sourceNumber, question.number); assert.equal(row.sourcePage, question.page);
      assert.equal(row.prompt, question.prompt); assert.equal(row.specialty, question.specialty);
      assert.ok(row.lesson.trim()); assert.deepEqual(row.options, question.options); assert.deepEqual(row.correctOptionIds, question.correctOptionIds);
      assert.equal(row.clinicalCase?.id ?? null, "caseId" in question ? question.caseId : null);
      assert.ok(row.source.includes(exam.sourceUrl));
      assert.ok(row.explanation.includes(`page ${exam.pageCount}`));
    }
  }
  assert.deepEqual(await db.select().from(residanatQuestions).where(eq(residanatQuestions.id, old.id)), [old]);
  assert.deepEqual(await db.select().from(residanatQuestions).where(and(eq(residanatQuestions.userId, ownerId), inArray(residanatQuestions.documentKey, historicalKeys))).orderBy(residanatQuestions.id), historicalRows);
  assert.deepEqual(await db.select().from(residanatAttempts).where(eq(residanatAttempts.userId, ownerId)).orderBy(residanatAttempts.id), previousAttempts);
  assert.equal(lists[0].documents.find(d => d.id === oldExam.id)?.remainingCount, 1);
  console.log("PASS database: 300 imported once, source keys and prior edits/deletions/attempts preserved");

  const cases = await read("mode=cases");
  assert.equal(cases.questions.length, 175);
  assert.equal(new Set(cases.questions.map(item => item.clinicalCase?.id)).size, 33);
  assert.ok(cases.questions.every(item => item.clinicalCase && !("correctOptionIds" in item) && !("explanation" in item)));
  assert.equal(cases.specialties.reduce((sum, item) => sum + item.count, 0), 175);
  const params = new URLSearchParams({ mode: "cases", document: surgery.id, specialty: "Urgences", lesson: "Brûlures et accidents électriques" });
  const filtered = await read(params.toString());
  assert.deepEqual(filtered.questions.map(item => item.sourceNumber), [1, 2, 3, 4, 5, 6]);
  assert.equal(new Set(filtered.questions.map(item => item.clinicalCase?.id)).size, 1);
  assert.ok(filtered.questions.every(item => item.clinicalCase?.context.includes("Un homme de 65 ans")));
  const med52 = cases.questions.find(item => item.documentKey === medicine.id && item.sourceNumber === 52);
  const med54 = cases.questions.find(item => item.documentKey === medicine.id && item.sourceNumber === 54);
  assert.ok(med52 && med54 && med52.clinicalCase?.id === med54.clinicalCase?.id);
  assert.ok(med54.clinicalCase?.context.includes("coups et blessures graves"));
  assert.equal((await read(new URLSearchParams({ mode: "cases", document: biology.id }).toString())).questions.length, 0);
  console.log("PASS filters: 33 cases / 175 questions grouped with intact clinical histories");
  await browserCheck(origin, ownerToken);

  const before = await read(params.toString());
  const first = before.questions.find(item => item.sourceNumber === 1)!;
  const multi = before.questions.find(item => item.sourceNumber === 2)!;
  const correct = await grade(first, ["E"]); assert.equal(correct.feedback.isCorrect, true);
  assert.match(correct.feedback.explanation, /logo institutionnel différent/);
  assert.equal((await grade(first, ["A"])).feedback.isCorrect, false);
  assert.equal((await grade(multi, ["E", "C"])).feedback.isCorrect, true);
  const attemptsBefore = await db.select().from(residanatAttempts).where(and(eq(residanatAttempts.userId, ownerId), eq(residanatAttempts.questionId, first.id))).orderBy(residanatAttempts.id);
  const [beforeMove] = await db.select().from(residanatQuestions).where(eq(residanatQuestions.id, first.id));
  const lastResult = (await read(params.toString())).questions.find(item => item.id === first.id)?.lastResult;
  const moved = await request(`/api/residanat/${first.id}`, "PATCH", { version: first.version, previousLesson: first.lesson, lesson: "Cours personnel de cas clinique" });
  assert.equal(moved.status, 200);
  const [afterMove] = await db.select().from(residanatQuestions).where(eq(residanatQuestions.id, first.id));
  assert.deepEqual(afterMove, { ...beforeMove, lesson: "Cours personnel de cas clinique" });
  assert.deepEqual(await db.select().from(residanatAttempts).where(and(eq(residanatAttempts.userId, ownerId), eq(residanatAttempts.questionId, first.id))).orderBy(residanatAttempts.id), attemptsBefore);
  assert.deepEqual((await read(`mode=cases&document=${surgery.id}`)).questions.find(item => item.id === first.id)?.lastResult, lastResult);
  const edit = await (await request(`/api/residanat/${first.id}`)).json();
  const edited = await request(`/api/residanat/${first.id}`, "PUT", { ...edit, prompt: `${edit.prompt} (révision personnelle)` });
  assert.equal(edited.status, 200);
  const [afterEdit] = await db.select().from(residanatQuestions).where(eq(residanatQuestions.id, first.id));
  assert.deepEqual(afterEdit.clinicalCase, beforeMove.clinicalCase);
  assert.equal(afterEdit.version, beforeMove.version + 1);
  const legacyEdit = await (await request(`/api/residanat/${first.id}`)).json();
  delete legacyEdit.clinicalCase;
  legacyEdit.prompt += " (ancien client)";
  assert.equal((await request(`/api/residanat/${first.id}`, "PUT", legacyEdit)).status, 200);
  const [afterLegacyEdit] = await db.select().from(residanatQuestions).where(eq(residanatQuestions.id, first.id));
  assert.deepEqual(afterLegacyEdit.clinicalCase, beforeMove.clinicalCase);
  assert.equal(afterLegacyEdit.version, beforeMove.version + 2);
  const alone = (await read(`document=${surgery.id}&q=Q100`)).questions[0];
  assert.equal((await request(`/api/residanat/${alone.id}`, "DELETE")).status, 200);
  const refreshed = await read(`document=${surgery.id}`);
  assert.equal(refreshed.questions.length, 99);
  assert.equal(refreshed.documents.find(d => d.id === surgery.id)?.remainingCount, 99);
  assert.equal(refreshed.questions.some(item => item.sourceNumber === 100), false);
  assert.equal((await request(`/api/residanat/${first.id}`, "GET", undefined, normalToken)).status, 403);
  assert.equal((await db.select().from(residanatDocumentImports).where(eq(residanatDocumentImports.userId, normalId))).length, 0);
  console.log("PASS persistence: grading, lesson-only moves, edits, deletions and owner isolation");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try { if (createdUsers.length) await db.delete(users).where(inArray(users.id, createdUsers)); }
  finally { await pool.end(); }
});
