import { withCourses } from "@/lib/courses-api";
import { COURSE_UUID } from "@/lib/courses-model";
import { cancelCourseUpload, finishCourseUpload, getCourseUploadStatus } from "@/lib/courses";
import { QcmError } from "@/lib/residanat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
type Context = { params: Promise<{ id: string }> };

async function checked(context: Context) {
  const { id } = await context.params;
  if (!COURSE_UUID.test(id)) throw new QcmError("Transfert invalide.", 400);
  return id;
}
export async function GET(request: Request, context: Context) {
  return withCourses(request, async user => Response.json(await getCourseUploadStatus(user.id, await checked(context))));
}
export async function POST(request: Request, context: Context) {
  return withCourses(request, async user => Response.json({ id: await finishCourseUpload(user.id, await checked(context)) }));
}
export async function DELETE(request: Request, context: Context) {
  return withCourses(request, async user => { await cancelCourseUpload(user.id, await checked(context)); return Response.json({ cancelled: true }); });
}
