import assert from "node:assert/strict";
import { gradeSelection, validateQcm, type ClinicalCase, type QcmOption } from "@/lib/residanat-model";
import medecine from "@/data/residanat/constantine-2019-medecine.json";
import chirurgie from "@/data/residanat/constantine-2019-chirurgie.json";
import biologie from "@/data/residanat/constantine-2019-biologie.json";
import previous2024 from "@/data/residanat/constantine-2024-10.json";
import keys from "./fixtures/residanat-2019-keys.json";

type Exam = {
  id: string; sourceUrl: string; sourceSha256: string; pageCount: number; questionCount: number;
  answerPages: number[]; answerSections: { first: number; last: number; page: number }[];
  correctionNote: string; clinicalCases: ClinicalCase[];
  questions: { number: number; page: number; specialty: string; lesson?: string; caseId?: string; prompt: string; options: QcmOption[]; correctOptionIds: string[] }[];
};
const exams: { name: keyof typeof keys; exam: Exam; hash: string; caseCount: number; caseQuestions: number }[] = [
  { name: "medecine", exam: medecine, hash: "3903a2a315b47401d6b622958f8b33772c404f0d403b2d96833415e14fd0f5db", caseCount: 16, caseQuestions: 81 },
  { name: "chirurgie", exam: chirurgie, hash: "355bf1c05d60a70cbb1f34d952be8a2fd826eacdef6eb1d6829dc242c76feea7", caseCount: 17, caseQuestions: 94 },
  { name: "biologie", exam: biologie, hash: "1399a91ae4782d387aa5204e45df94c606c4e5648f3f0df1a3cdf3f338e91ccc", caseCount: 0, caseQuestions: 0 },
];
for (const { name, exam, hash, caseCount, caseQuestions } of exams) {
  assert.equal(exam.sourceSha256, hash);
  assert.equal(exam.questionCount, 100);
  assert.equal(exam.questions.length, 100);
  assert.equal(exam.clinicalCases.length, caseCount);
  assert.equal(exam.questions.filter(q => q.caseId).length, caseQuestions);
  assert.deepEqual(exam.answerPages, [exam.pageCount]);
  assert.deepEqual(exam.answerSections, [{ first: 1, last: 100, page: exam.pageCount }]);
  assert.equal(keys[name].length, 100);
  const cases = new Map(exam.clinicalCases.map(c => [c.id, c]));
  assert.equal(cases.size, caseCount);
  for (const [index, question] of exam.questions.entries()) {
    assert.equal(question.number, index + 1);
    assert.ok(question.page >= 1 && question.page < exam.pageCount);
    assert.deepEqual(question.options.map(option => option.id), [..."ABCDE"]);
    assert.equal(question.correctOptionIds.join(""), keys[name][index]);
    const clinicalCase = question.caseId ? cases.get(question.caseId) : undefined;
    if (question.caseId) {
      assert.ok(clinicalCase && question.lesson?.trim(), `${name} Q${question.number} missing case or course`);
      assert.ok(clinicalCase.sourcePage <= question.page);
    }
    const checked = validateQcm({ ...question, clinicalCase, source: exam.sourceUrl, explanation: "Grille jointe au document source, à vérifier." });
    assert.ok(!("error" in checked), `${name} Q${question.number}: ${"error" in checked ? checked.error : ""}`);
    assert.equal(gradeSelection(question.correctOptionIds, question.correctOptionIds), true);
  }
  for (const clinicalCase of exam.clinicalCases) {
    const numbers = exam.questions.filter(q => q.caseId === clinicalCase.id).map(q => q.number);
    assert.ok(numbers.length > 0 && numbers.every((n, i) => i === 0 || n === numbers[i - 1] + 1), clinicalCase.id);
    assert.ok(clinicalCase.context.length >= 10);
  }
  if (name !== "biologie") assert.match(exam.correctionNote, /logo institutionnel différent/);
}
assert.equal(new Set(exams.map(({ exam }) => exam.id)).size, 3);
assert.equal(new Set(exams.map(({ exam }) => exam.sourceSha256)).size, 3);
assert.equal(new Set(exams.map(({ exam }) => exam.sourceUrl)).size, 3);
assert.equal(previous2024.questions.length, 150);
assert.ok(medecine.questions.slice(0, 19).every(q => !("caseId" in q)));
assert.ok(chirurgie.questions.slice(0, 94).every(q => "caseId" in q));
assert.ok(chirurgie.questions.slice(94).every(q => !("caseId" in q)));
const case52 = medecine.clinicalCases[6];
assert.match(case52.context, /coups et blessures graves/);
assert.match(medecine.clinicalCases[4].note ?? "", /385°C/);
assert.ok("error" in validateQcm({ ...medecine.questions[0], clinicalCase: { id: "../invalid", title: "Test", context: "Contexte clinique de test", sourcePage: 1 }, source: "", explanation: "Grille du document d’origine." }));
console.log("PASS 2019 sources: 300 questions, 1,500 options, 300 source keys, 33 cases and 175 linked questions.");
