import { getAdminSession } from "@/lib/admin-auth";
import {
  donationsToCsv,
  parseDonationMonth,
  parseDonationQuery,
  parseDonationStatus,
} from "@/lib/donations";
import {
  DonationRegisterUnavailableError,
  isMissingDonationSchema,
  listDonationsForExport,
} from "@/lib/donation-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getAdminSession();
  if (!session) {
    return new Response("Please sign in to the admin studio.", { status: 401 });
  }

  const url = new URL(request.url);
  const filters = {
    status: parseDonationStatus(url.searchParams.get("dstatus")),
    month: parseDonationMonth(url.searchParams.get("dmonth")),
    query: parseDonationQuery(url.searchParams.get("dq")),
    page: 1,
  };

  try {
    const records = await listDonationsForExport(filters);
    const filename = `ashram-donations-${filters.month || "all"}.csv`;

    return new Response(donationsToCsv(records), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (
      error instanceof DonationRegisterUnavailableError ||
      isMissingDonationSchema(error)
    ) {
      return new Response("The donation register is not available right now.", {
        status: 503,
      });
    }

    console.error("Admin donations: export failed", error);
    return new Response("The register could not be exported right now.", {
      status: 500,
    });
  }
}
