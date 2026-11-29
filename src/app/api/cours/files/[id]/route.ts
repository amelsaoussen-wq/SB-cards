import { withCourses } from "@/lib/courses-api";
import { COURSE_UUID } from "@/lib/courses-model";
import { getCoursePdf } from "@/lib/courses";
import { QcmError } from "@/lib/residanat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  return withCourses(request, async user => {
    const { id } = await params;
    if (!COURSE_UUID.test(id)) throw new QcmError("Cours introuvable.", 404);
    const lesson = await getCoursePdf(user.id, id);
    let position = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (position >= lesson.chunks.length) { controller.close(); return; }
        controller.enqueue(new Uint8Array(lesson.chunks[position++]));
      },
    });
    const name = encodeURIComponent(lesson.pdfName).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    const disposition = new URL(request.url).searchParams.get("download") === "1" ? "attachment" : "inline";
    return new Response(stream, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${disposition}; filename="cours.pdf"; filename*=UTF-8''${name}`,
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'", "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin" } });
  });
}
