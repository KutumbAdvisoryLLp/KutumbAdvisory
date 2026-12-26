import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { sendReportEmail } from "@/lib/email";

export const runtime = "nodejs";

const MAX_PDF_SIZE = 25 * 1024 * 1024;
const emailSchema = z.string().trim().email();

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const contentLength = Number(request.headers.get("content-length"));
  if (contentLength > MAX_PDF_SIZE + 64 * 1024) {
    return NextResponse.json({ error: "The report PDF is too large to email." }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid report upload." }, { status: 400 });
  }

  const parsedEmail = emailSchema.safeParse(form.get("email"));
  const file = form.get("report");
  if (!parsedEmail.success) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (!(file instanceof File) || file.type !== "application/pdf") {
    return NextResponse.json({ error: "A PDF report is required." }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_PDF_SIZE) {
    return NextResponse.json({ error: "The report PDF must be smaller than 25 MB." }, { status: 413 });
  }

  const pdf = Buffer.from(await file.arrayBuffer());
  if (pdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
    return NextResponse.json({ error: "The uploaded report is not a valid PDF." }, { status: 400 });
  }

  try {
    const result = await sendReportEmail(parsedEmail.data, pdf);
    if (result.error) {
      console.error("[reports.send] Email provider rejected report:", result.error);
      return NextResponse.json({ error: "Could not send the report email. Please try again." }, { status: 502 });
    }
  } catch (error) {
    console.error("[reports.send] Failed to send report email:", error);
    return NextResponse.json({ error: "Could not send the report email. Please try again." }, { status: 502 });
  }

  return NextResponse.json({ ok: true });
}
