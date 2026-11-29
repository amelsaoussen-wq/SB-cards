import assert from "node:assert/strict";
import { RESIDANAT_SPECIALTIES } from "@/lib/residanat-model";
import e2021 from "@/data/residanat/constantine-2021-03.json";
import e2022f from "@/data/residanat/constantine-2022-02.json";
import e2022d from "@/data/residanat/constantine-2022-12.json";
import e2023 from "@/data/residanat/constantine-2023.json";
import e2024 from "@/data/residanat/constantine-2024-10.json";
import e2025 from "@/data/residanat/constantine-2025.json";
import e2026 from "@/data/residanat/constantine-2026.json";
import nativeKeys from "./fixtures/residanat-2024-keys.json";

const registry = [
  { exam: e2026, reference: "Constantine — 17/10/2026" },
  { exam: e2025, reference: "Constantine — 25/10/2025" },
  { exam: e2021, reference: "Constantine — 27/03/2021" },
  { exam: e2022f, reference: "Constantine — 19/02/2022" },
  { exam: e2022d, reference: "Constantine — 10/12/2022" },
  { exam: e2023, reference: "Constantine — 28/10/2023" },
  { exam: e2024, reference: "Constantine — 12/10/2024" },
];

/** Source guard for the 12/10/2024 Constantine paper: registry uniqueness, keys, structure, lessons. */
async function main() {
  const keys = nativeKeys as Record<string, string>;
  assert.equal(e2024.id, "constantine-2024-10-12");
  assert.equal(e2024.examDate, "2024-10-12");
  assert.equal(e2024.sourceUrl, "https://www.ency-education.net/_files/ugd/414868_50609e804d8f48fd96de995ea1a5ed29.pdf?index=true");
  assert.equal(e2024.sourceSha256, "8d858a829e984aa3b75cf4a5c4153e8943504456970f813e77532bf11b64586e");
  assert.equal(e2024.pageCount, 22);
  assert.equal(e2024.questionCount, 150);
  assert.equal(e2024.questions.length, 150);
  assert.deepEqual(e2024.answerPages, [21, 22]);
  assert.deepEqual(e2024.answerSections, [{ first: 1, last: 100, page: 21 }, { first: 101, last: 150, page: 22 }]);

  // Seven distinct collections: no duplicated id and no duplicated source fingerprint.
  assert.equal(registry.length, 7);
  assert.equal(new Set(registry.map(({ exam }) => exam.id)).size, 7);
  assert.equal(new Set(registry.map(({ exam }) => exam.sourceSha256)).size, 7);
  assert.equal(new Set(registry.map(({ exam }) => exam.sourceUrl)).size, 7);
  assert.equal(registry.reduce((n, { exam }) => n + exam.questions.length, 0), 960);
  // The six previously imported papers keep their exact question counts.
  assert.deepEqual(registry.map(({ exam }) => exam.questions.length), [150, 150, 120, 120, 120, 150, 150]);

  // Every key must equal the « Corrigé Type » text layer read from pages 21 and 22.
  assert.equal(Object.keys(keys).length, 150);
  for (const [index, question] of e2024.questions.entries()) {
    assert.equal(question.number, index + 1, "questions must stay in paper order");
    const expected = keys[String(question.number)];
    assert.ok(expected, `missing correction key for question ${question.number}`);
    assert.deepEqual([...question.correctOptionIds].sort(), [...expected].sort(), `key mismatch on question ${question.number}`);
    assert.deepEqual(question.options.map((option) => option.id), ["A", "B", "C", "D", "E"]);
    assert.equal(new Set(question.options.map((option) => option.text.toLowerCase())).size, 5, `duplicate option text in Q${question.number}`);
    for (const option of question.options) {
      assert.ok(option.text.trim().length > 0 && option.text.length <= 600, `option ${option.id} of Q${question.number} is empty or too long`);
    }
    assert.ok(question.prompt.trim().length >= 3 && question.prompt.length <= 3000, `prompt length of Q${question.number}`);
    assert.ok(RESIDANAT_SPECIALTIES.includes(question.specialty as typeof RESIDANAT_SPECIALTIES[number]), `unknown specialty in Q${question.number}`);
    assert.ok(question.page >= 1 && question.page <= 20, `statement page out of range in Q${question.number}`);
    const section = e2024.answerSections.find((s) => question.number >= s.first && question.number <= s.last);
    assert.ok(section && e2024.answerPages.includes(section.page) && section.page <= e2024.pageCount, `answer page missing for Q${question.number}`);
  }

  // Spécialité → Cours: every question must resolve to a lesson, so the private workspace can group it.
  const { inferResidanatLesson } = await import("@/lib/residanat-course-map");
  const lessons = new Map<string, Set<string>>();
  for (const question of e2024.questions) {
    const lesson = inferResidanatLesson(question.specialty, question.prompt);
    assert.ok(lesson && lesson.length > 0 && lesson.length <= 120, `no lesson for Q${question.number}`);
    if (!lessons.has(question.specialty)) lessons.set(question.specialty, new Set());
    lessons.get(question.specialty)!.add(lesson);
  }
  const grouped = [...lessons.values()].reduce((n, set) => n + set.size, 0);
  console.log(`PASS 2024: 150 questions, ${lessons.size} specialties, ${grouped} lessons, all 150 keys match the PDF text layer; 7 historical collections / 960 source questions preserved`);
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
