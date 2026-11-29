import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { residanatDocumentImports, residanatQuestions } from "@/db/schema";
import { REVIEWED_DOCUMENTS } from "@/lib/residanat-document-data";
import { inferResidanatLesson } from "@/lib/residanat-course-map";
import type { PersonalImportBatch } from "@/lib/residanat-user-import-model";

export type PersonalImportResult = { status: "created" | "exists" | "known"; documentKey: string; title: string; count: number };

/** A known published source is not re-imported under a different ID. */
export async function findPersonalImport(userId: string, fingerprint: string): Promise<PersonalImportResult | null> {
  const known = REVIEWED_DOCUMENTS.find(item => item.sourceSha256 === fingerprint);
  if (known) return { status: "known", documentKey: known.id, title: known.title, count: known.questionCount };
  const [row] = await db.select().from(residanatDocumentImports)
    .where(and(eq(residanatDocumentImports.userId, userId), eq(residanatDocumentImports.sourceSha256, fingerprint))).limit(1);
  return row ? { status: "exists", documentKey: row.documentKey, title: row.title, count: row.questionCount } : null;
}

/** Owner authorization is checked by the API before calling this transactional operation. */
export async function savePersonalImport(userId: string, input: PersonalImportBatch): Promise<PersonalImportResult> {
  const known = REVIEWED_DOCUMENTS.find(item => item.sourceSha256 === input.fingerprint);
  if (known) return { status: "known", documentKey: known.id, title: known.title, count: known.questionCount };
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`sb-personal-import:${userId}:${input.fingerprint}`}, 0))`);
    const [existing] = await tx.select().from(residanatDocumentImports)
      .where(and(eq(residanatDocumentImports.userId, userId), eq(residanatDocumentImports.sourceSha256, input.fingerprint))).limit(1);
    if (existing) return { status: "exists", documentKey: existing.documentKey, title: existing.title, count: existing.questionCount };
    const documentKey = `upload-${input.fingerprint}`;
    const marker = await tx.insert(residanatDocumentImports).values({ userId, documentKey, title: input.title,
      sourceUrl: "", sourceSha256: input.fingerprint, questionCount: input.questions.length,
    }).onConflictDoNothing().returning({ documentKey: residanatDocumentImports.documentKey });
    if (!marker.length) {
      const [receipt] = await tx.select().from(residanatDocumentImports)
        .where(and(eq(residanatDocumentImports.userId, userId), eq(residanatDocumentImports.documentKey, documentKey))).limit(1);
      if (!receipt) throw new Error("Import receipt unavailable");
      return { status: "exists", documentKey: receipt.documentKey, title: receipt.title, count: receipt.questionCount };
    }
    await tx.insert(residanatQuestions).values(input.questions.map(question => ({
      userId, documentKey, sourceNumber: question.sourceNumber, sourcePage: question.sourcePage,
      specialty: question.specialty, lesson: question.lesson ?? inferResidanatLesson(question.specialty, question.prompt),
      clinicalCase: question.clinicalCase ?? null, prompt: question.prompt, options: question.options,
      correctOptionIds: question.correctOptionIds, explanation: question.explanation, source: question.source,
    })));
    return { status: "created", documentKey, title: input.title, count: input.questions.length };
  });
}
