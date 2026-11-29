import "server-only";

import { createHash } from "node:crypto";
import { and, asc, eq, gt, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { courseLessons, coursePdfChunks, courseSpecialties, courseUploadChunks, courseUploads } from "@/db/schema";
import { COURSE_MAX_PDF_BYTES, COURSE_PDF_CHUNK_SIZE, type CourseData, type CourseUploadInfo } from "@/lib/courses-model";
import { QcmError } from "@/lib/residanat";

function conflict(error: unknown): boolean {
  const value = error as { code?: string; cause?: { code?: string } };
  return value?.code === "23505" || value?.cause?.code === "23505";
}

export async function getCourseData(userId: string): Promise<CourseData> {
  const [specialties, lessons] = await Promise.all([
    db.select({ id: courseSpecialties.id, year: courseSpecialties.year, name: courseSpecialties.name, emoji: courseSpecialties.emoji, createdAt: courseSpecialties.createdAt })
      .from(courseSpecialties).where(eq(courseSpecialties.userId, userId)).orderBy(asc(courseSpecialties.year), asc(courseSpecialties.name)),
    db.select({ id: courseLessons.id, specialtyId: courseLessons.specialtyId, title: courseLessons.title, pdfName: courseLessons.pdfName,
      pdfSize: courseLessons.pdfSize, pdfSha256: courseLessons.pdfSha256, createdAt: courseLessons.createdAt, updatedAt: courseLessons.updatedAt })
      .from(courseLessons).where(eq(courseLessons.userId, userId)).orderBy(asc(courseLessons.createdAt), asc(courseLessons.id)),
  ]);
  const counts = new Map<string, number>();
  for (const lesson of lessons) counts.set(lesson.specialtyId, (counts.get(lesson.specialtyId) ?? 0) + 1);
  return { specialties: specialties.map(item => ({ ...item, lessonCount: counts.get(item.id) ?? 0, createdAt: item.createdAt.toISOString() })),
    lessons: lessons.map(item => ({ ...item, createdAt: item.createdAt.toISOString(), updatedAt: item.updatedAt.toISOString() })) };
}

async function ownSpecialty(userId: string, id: string) {
  const [item] = await db.select().from(courseSpecialties).where(and(eq(courseSpecialties.id, id), eq(courseSpecialties.userId, userId))).limit(1);
  if (!item) throw new QcmError("Spécialité introuvable.", 404);
  return item;
}

export async function createCourseSpecialty(userId: string, year: number, name: string, emoji: string) {
  try {
    const [item] = await db.insert(courseSpecialties).values({ userId, year, name, emoji }).returning({ id: courseSpecialties.id });
    return item.id;
  } catch (error) {
    if (conflict(error)) throw new QcmError("Cette spécialité existe déjà dans cette année.", 409);
    throw error;
  }
}
export async function renameCourseSpecialty(userId: string, id: string, name: string, emoji: string) {
  try {
    const [item] = await db.update(courseSpecialties).set({ name, emoji, updatedAt: new Date() })
      .where(and(eq(courseSpecialties.id, id), eq(courseSpecialties.userId, userId))).returning({ id: courseSpecialties.id });
    if (!item) throw new QcmError("Spécialité introuvable.", 404);
  } catch (error) {
    if (conflict(error)) throw new QcmError("Cette spécialité existe déjà dans cette année.", 409);
    throw error;
  }
}
export async function deleteCourseSpecialty(userId: string, id: string) {
  const [item] = await db.delete(courseSpecialties).where(and(eq(courseSpecialties.id, id), eq(courseSpecialties.userId, userId))).returning({ id: courseSpecialties.id });
  if (!item) throw new QcmError("Spécialité introuvable.", 404);
}
export async function createCourseLesson(userId: string, specialtyId: string, title: string) {
  await ownSpecialty(userId, specialtyId);
  const [item] = await db.insert(courseLessons).values({ userId, specialtyId, title }).returning({ id: courseLessons.id });
  return item.id;
}
export async function renameCourseLesson(userId: string, id: string, title: string) {
  const [item] = await db.update(courseLessons).set({ title, updatedAt: new Date() })
    .where(and(eq(courseLessons.id, id), eq(courseLessons.userId, userId))).returning({ id: courseLessons.id });
  if (!item) throw new QcmError("Cours introuvable.", 404);
}
export async function deleteCourseLesson(userId: string, id: string) {
  const [item] = await db.delete(courseLessons).where(and(eq(courseLessons.id, id), eq(courseLessons.userId, userId))).returning({ id: courseLessons.id });
  if (!item) throw new QcmError("Cours introuvable.", 404);
}

export async function beginCourseUpload(userId: string, input: { specialtyId: string; lessonId?: string; title: string; fileName: string; fileSize: number; sha256: string }): Promise<CourseUploadInfo> {
  if (input.fileSize < 1 || input.fileSize > COURSE_MAX_PDF_BYTES) throw new QcmError("Le PDF doit peser au maximum 25 Mo.", 400);
  const chunkCount = Math.ceil(input.fileSize / COURSE_PDF_CHUNK_SIZE);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`sb-course-upload:${userId}`}, 0))`);
    await tx.delete(courseUploads).where(and(eq(courseUploads.userId, userId), lt(courseUploads.expiresAt, new Date())));
    const [specialty] = await tx.select({ id: courseSpecialties.id }).from(courseSpecialties)
      .where(and(eq(courseSpecialties.id, input.specialtyId), eq(courseSpecialties.userId, userId))).limit(1);
    if (!specialty) throw new QcmError("Spécialité introuvable.", 404);
    let title = input.title;
    if (input.lessonId) {
      const [lesson] = await tx.select({ title: courseLessons.title }).from(courseLessons)
        .where(and(eq(courseLessons.id, input.lessonId), eq(courseLessons.userId, userId), eq(courseLessons.specialtyId, input.specialtyId))).limit(1);
      if (!lesson) throw new QcmError("Cours introuvable.", 404);
      title = lesson.title;
    }
    const pending = await tx.select({ id: courseUploads.id }).from(courseUploads)
      .where(and(eq(courseUploads.userId, userId), eq(courseUploads.status, "pending"), gt(courseUploads.expiresAt, new Date()))).limit(6);
    if (pending.length >= 5) throw new QcmError("Trop de transferts en cours. Réessayez plus tard.", 409);
    const [upload] = await tx.insert(courseUploads).values({ userId, specialtyId: input.specialtyId, lessonId: input.lessonId,
      title, fileName: input.fileName, fileSize: input.fileSize, fileSha256: input.sha256, chunkCount, expiresAt }).returning({ id: courseUploads.id });
    return { id: upload.id, chunkSize: COURSE_PDF_CHUNK_SIZE, chunkCount };
  });
}

export async function putCourseUploadChunk(userId: string, uploadId: string, position: number, bytes: Buffer): Promise<void> {
  await db.transaction(async tx => {
    const [upload] = await tx.select().from(courseUploads).where(and(eq(courseUploads.id, uploadId), eq(courseUploads.userId, userId))).for("update");
    if (!upload) throw new QcmError("Transfert introuvable.", 404);
    if (upload.status !== "pending" || upload.expiresAt <= new Date()) throw new QcmError("Ce transfert n’est plus disponible.", 409);
    if (!Number.isSafeInteger(position) || position < 0 || position >= upload.chunkCount) throw new QcmError("Numéro de partie invalide.", 400);
    const expected = Math.min(COURSE_PDF_CHUNK_SIZE, upload.fileSize - position * COURSE_PDF_CHUNK_SIZE);
    if (bytes.length !== expected) throw new QcmError("Taille de partie incorrecte.", 400);
    if (position === 0 && !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new QcmError("Le fichier ne semble pas être un PDF valide.", 400);
    const inserted = await tx.insert(courseUploadChunks).values({ uploadId, position, bytes }).onConflictDoNothing().returning({ position: courseUploadChunks.position });
    if (!inserted.length) {
      const [existing] = await tx.select({ bytes: courseUploadChunks.bytes }).from(courseUploadChunks)
        .where(and(eq(courseUploadChunks.uploadId, uploadId), eq(courseUploadChunks.position, position))).limit(1);
      if (!existing || !Buffer.from(existing.bytes).equals(bytes)) throw new QcmError("Cette partie a déjà été envoyée avec un contenu différent.", 409);
    }
  });
}

export async function finishCourseUpload(userId: string, uploadId: string): Promise<string> {
  return db.transaction(async tx => {
    const [upload] = await tx.select().from(courseUploads).where(and(eq(courseUploads.id, uploadId), eq(courseUploads.userId, userId))).for("update");
    if (!upload) throw new QcmError("Transfert introuvable.", 404);
    if (upload.status === "complete" && upload.lessonId) return upload.lessonId;
    if (upload.status !== "pending" || upload.expiresAt <= new Date()) throw new QcmError("Ce transfert a expiré.", 409);
    const chunks = await tx.select().from(courseUploadChunks).where(eq(courseUploadChunks.uploadId, uploadId)).orderBy(asc(courseUploadChunks.position));
    if (chunks.length !== upload.chunkCount || chunks.some((chunk, i) => chunk.position !== i || chunk.bytes.length !== Math.min(COURSE_PDF_CHUNK_SIZE, upload.fileSize - i * COURSE_PDF_CHUNK_SIZE))) throw new QcmError("Le PDF est incomplet. Réessayez le transfert.", 409);
    const digest = createHash("sha256"); for (const chunk of chunks) digest.update(chunk.bytes);
    if (digest.digest("hex") !== upload.fileSha256) throw new QcmError("Le PDF a été modifié pendant le transfert. Réessayez.", 400);
    const last = Buffer.from(chunks[chunks.length - 1].bytes);
    if (!last.subarray(Math.max(0, last.length - 4096)).includes(Buffer.from("%%EOF"))) throw new QcmError("La fin du PDF semble incomplète. Vérifiez le fichier.", 400);
    let lessonId = upload.lessonId;
    if (lessonId) {
      const [lesson] = await tx.select({ id: courseLessons.id }).from(courseLessons)
        .where(and(eq(courseLessons.id, lessonId), eq(courseLessons.userId, userId), eq(courseLessons.specialtyId, upload.specialtyId))).for("update");
      if (!lesson) throw new QcmError("Cours introuvable.", 404);
      await tx.delete(coursePdfChunks).where(eq(coursePdfChunks.lessonId, lessonId));
    } else {
      const [lesson] = await tx.insert(courseLessons).values({ userId, specialtyId: upload.specialtyId, title: upload.title }).returning({ id: courseLessons.id });
      lessonId = lesson.id;
    }
    await tx.insert(coursePdfChunks).values(chunks.map(chunk => ({ lessonId: lessonId!, position: chunk.position, bytes: chunk.bytes })));
    await tx.update(courseLessons).set({ pdfName: upload.fileName, pdfSize: upload.fileSize, pdfSha256: upload.fileSha256, pdfChunks: upload.chunkCount, updatedAt: new Date() })
      .where(and(eq(courseLessons.id, lessonId), eq(courseLessons.userId, userId)));
    await tx.delete(courseUploadChunks).where(eq(courseUploadChunks.uploadId, uploadId));
    await tx.update(courseUploads).set({ status: "complete", lessonId, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) }).where(eq(courseUploads.id, uploadId));
    return lessonId;
  });
}
export async function getCourseUploadStatus(userId: string, uploadId: string) {
  const [upload] = await db.select({ status: courseUploads.status, lessonId: courseUploads.lessonId }).from(courseUploads)
    .where(and(eq(courseUploads.id, uploadId), eq(courseUploads.userId, userId))).limit(1);
  if (!upload) throw new QcmError("Transfert introuvable.", 404);
  return upload;
}
export async function cancelCourseUpload(userId: string, uploadId: string): Promise<void> {
  await db.delete(courseUploads).where(and(eq(courseUploads.id, uploadId), eq(courseUploads.userId, userId), eq(courseUploads.status, "pending")));
}
export async function getCoursePdf(userId: string, lessonId: string) {
  return db.transaction(async tx => {
    const [lesson] = await tx.select({ id: courseLessons.id, pdfName: courseLessons.pdfName, pdfSize: courseLessons.pdfSize, pdfChunks: courseLessons.pdfChunks })
      .from(courseLessons).where(and(eq(courseLessons.id, lessonId), eq(courseLessons.userId, userId))).for("share");
    if (!lesson || !lesson.pdfSize || !lesson.pdfChunks) throw new QcmError("PDF introuvable.", 404);
    const rows = await tx.select({ position: coursePdfChunks.position, bytes: coursePdfChunks.bytes }).from(coursePdfChunks)
      .where(eq(coursePdfChunks.lessonId, lessonId)).orderBy(asc(coursePdfChunks.position));
    if (rows.length !== lesson.pdfChunks || rows.some((row, index) => row.position !== index) || rows.reduce((total, row) => total + row.bytes.length, 0) !== lesson.pdfSize) throw new Error("Incomplete private PDF");
    return { ...lesson, chunks: rows.map(row => Buffer.from(row.bytes)) };
  });
}
