export const COURSE_YEARS = [1, 2, 3, 4, 5, 6] as const;
export const COURSE_PDF_CHUNK_SIZE = 1024 * 1024;
export const COURSE_MAX_PDF_BYTES = 25 * 1024 * 1024;
export const COURSE_EMOJI_SUGGESTIONS = ["🩺", "🫀", "🧠", "🫁", "🦴", "🦷", "🧬", "🔬", "💊", "🩸", "👶", "📚"] as const;
export const COURSE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CourseSpecialty = { id: string; year: number; name: string; emoji: string; lessonCount: number; createdAt: string };
export type CourseLesson = { id: string; specialtyId: string; title: string; pdfName: string; pdfSize: number; pdfSha256: string; createdAt: string; updatedAt: string };
export type CourseData = { specialties: CourseSpecialty[]; lessons: CourseLesson[] };
export type CourseUploadInfo = { id: string; chunkSize: number; chunkCount: number };

export function cleanCourseText(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== "string" || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  const text = raw.normalize("NFC").trim().replace(/\s+/g, " ");
  return text && text.length <= maxLength ? text : null;
}
export function cleanCourseEmoji(raw: unknown): string | null {
  const emoji = cleanCourseText(raw, 32);
  if (!emoji || !/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(emoji)) return null;
  return emoji;
}
export function courseYear(raw: unknown): number | null {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 6 ? raw : null;
}
export function safePdfName(raw: unknown): string | null {
  const name = cleanCourseText(raw, 180);
  if (!name || /[\\/]/.test(name) || !/\.pdf$/i.test(name)) return null;
  return name;
}
export function formatCourseSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.ceil(bytes / 1024))} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo`;
}
