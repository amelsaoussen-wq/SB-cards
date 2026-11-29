import "server-only";

import exam2026 from "@/data/residanat/constantine-2026.json";
import exam2025 from "@/data/residanat/constantine-2025.json";
import exam2021 from "@/data/residanat/constantine-2021-03.json";
import exam2022February from "@/data/residanat/constantine-2022-02.json";
import exam2022December from "@/data/residanat/constantine-2022-12.json";
import exam2023 from "@/data/residanat/constantine-2023.json";
import exam2024 from "@/data/residanat/constantine-2024-10.json";
import exam2019Medicine from "@/data/residanat/constantine-2019-medecine.json";
import exam2019Surgery from "@/data/residanat/constantine-2019-chirurgie.json";
import exam2019Biology from "@/data/residanat/constantine-2019-biologie.json";
import { validateQcm, type ClinicalCase, type QcmInput, type QcmOption } from "@/lib/residanat-model";

type SourceExam = {
  id: string;
  title: string;
  sourceUrl: string;
  sourceSha256: string;
  pageCount: number;
  questionCount: number;
  answerPages: number[];
  correctionNote?: string;
  clinicalCases?: ClinicalCase[];
  questions: Array<{
    number: number;
    page: number;
    specialty: string;
    lesson?: string;
    caseId?: string;
    prompt: string;
    options: QcmOption[];
    correctOptionIds: string[];
    transcriptionNote?: string;
  }>;
};
type RegisteredExam = {
  exam: SourceExam;
  reference: string;
  answerSections: Array<{ first: number; last: number; page: number }>;
};
const registry: RegisteredExam[] = [
  { exam: exam2026, reference: "Constantine — 17/10/2026", answerSections: [{ first: 1, last: 100, page: 20 }, { first: 101, last: 150, page: 21 }] },
  { exam: exam2025, reference: "Constantine — 25/10/2025", answerSections: [{ first: 1, last: 100, page: 21 }, { first: 101, last: 150, page: 22 }] },
  { exam: exam2021, reference: "Constantine — 27/03/2021", answerSections: exam2021.answerSections },
  { exam: exam2022February, reference: "Constantine — 19/02/2022", answerSections: exam2022February.answerSections },
  { exam: exam2022December, reference: "Constantine — 10/12/2022", answerSections: exam2022December.answerSections },
  { exam: exam2023, reference: "Constantine — 28/10/2023", answerSections: exam2023.answerSections },
  { exam: exam2024, reference: "Constantine — 12/10/2024", answerSections: exam2024.answerSections },
  { exam: exam2019Medicine, reference: "Constantine — 26/10/2019 · Médecine", answerSections: exam2019Medicine.answerSections },
  { exam: exam2019Surgery, reference: "Constantine — 26/10/2019 · Chirurgie", answerSections: exam2019Surgery.answerSections },
  { exam: exam2019Biology, reference: "Constantine — 27/10/2019 · Biologie", answerSections: exam2019Biology.answerSections },
];

if (new Set(registry.map(({ exam }) => exam.id)).size !== registry.length ||
    new Set(registry.map(({ exam }) => exam.sourceSha256)).size !== registry.length) {
  throw new Error("Duplicate reviewed source document");
}

export const REVIEWED_DOCUMENTS = registry.map(({ exam }) => ({
  id: exam.id,
  title: exam.title,
  sourceUrl: exam.sourceUrl,
  sourceSha256: exam.sourceSha256,
  questionCount: exam.questionCount,
}));
// Kept for compatibility with the original single-document import.
export const CONSTANTINE_DOCUMENT = REVIEWED_DOCUMENTS[0];

type ReviewedQuestion = QcmInput & { sourceNumber: number; sourcePage: number };
const reviewed = new Map<string, ReviewedQuestion[]>();

/** Only server modules load this registry. Unattempted answer keys never reach the browser. */
export function reviewedDocumentQuestions(documentKey: string): ReviewedQuestion[] {
  const cached = reviewed.get(documentKey);
  if (cached) return cached;
  const registered = registry.find(({ exam }) => exam.id === documentKey);
  if (!registered) throw new Error("Unknown reviewed source document");
  const { exam } = registered;
  if (!Number.isInteger(exam.questionCount) || exam.questionCount < 1 || exam.questionCount > 5000 || exam.questions.length !== exam.questionCount) throw new Error("Invalid reviewed document length");
  const cases = new Map((exam.clinicalCases ?? []).map((item) => [item.id, item]));
  if (cases.size !== (exam.clinicalCases ?? []).length || [...cases.values()].some((item) => !item.id.startsWith(`${exam.id}-cas-`) || !Number.isInteger(item.sourcePage) || item.sourcePage < 1 || item.sourcePage >= Math.min(...exam.answerPages) || !exam.questions.some((q) => q.caseId === item.id))) {
    throw new Error("Invalid reviewed clinical case structure");
  }
  const result = exam.questions.map((question, index) => {
    const answerPage = registered.answerSections.find((section) => question.number >= section.first && question.number <= section.last)?.page;
    const clinicalCase = question.caseId ? cases.get(question.caseId) : undefined;
    if (question.caseId && !clinicalCase) throw new Error(`Missing clinical case at question ${index + 1}`);
    if (question.number !== index + 1 || question.options.length !== 5 || question.options.map((option) => option.id).join("") !== "ABCDE" ||
        !Number.isInteger(question.page) || question.page < 1 || question.page >= Math.min(...exam.answerPages) ||
        !answerPage || !exam.answerPages.includes(answerPage) || answerPage > exam.pageCount) {
      throw new Error(`Invalid source structure at question ${index + 1}`);
    }
    const input: QcmInput = {
      specialty: question.specialty,
      lesson: question.lesson,
      clinicalCase,
      prompt: question.prompt,
      options: question.options,
      correctOptionIds: question.correctOptionIds,
      explanation: [
        `Corrigé type du PDF fourni — question ${question.number} : ${question.correctOptionIds.join(", ")}.`,
        `Grille de correction : page ${answerPage} du PDF. Énoncé : page ${question.page}.`,
        "Le fichier donne les lettres des réponses, sans justification médicale détaillée. Cette grille est reproduite telle quelle et peut contenir des coquilles ; vérifiez avec votre référentiel à jour.",
        exam.correctionNote,
        question.transcriptionNote,
      ].filter(Boolean).join("\n\n"),
      source: `${registered.reference} · Q. ${question.number} · p. ${question.page} · corrigé p. ${answerPage} · ${exam.sourceUrl}`,
    };
    const validation = validateQcm(input);
    if ("error" in validation) throw new Error(`Invalid reviewed question ${question.number}: ${validation.error}`);
    return { ...validation.data, sourceNumber: question.number, sourcePage: question.page };
  });
  reviewed.set(documentKey, result);
  return result;
}

export function reviewedConstantineQuestions(): ReviewedQuestion[] {
  return reviewedDocumentQuestions(exam2026.id);
}
