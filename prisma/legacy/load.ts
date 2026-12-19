/**
 * A `legacy:convert` által készített `legacy.json` betöltése az adatbázisba.
 *
 *   npm run legacy:load -- [fájl]                       # szárazon fut: csak ellenőriz és összesít
 *   npm run legacy:load -- [fájl] --apply               # lokális adatbázisra ír
 *   npm run legacy:load -- [fájl] --apply --confirm-host=<host>   # nem lokális (pl. éles) adatbázisra
 *   ... --wipe-existing   # előbb törli a meglévő adatot (események, jelentkezők, jelentkezések,
 *                         # visszajelzések, riportok, előzmények); User/Account/Session megmarad
 *
 * Nem üres jelentkező/esemény táblára `--wipe-existing` nélkül nem fut. Mindent
 * egyetlen tranzakcióban ír, hiba esetén semmi nem változik.
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { duplicateKey } from "../../src/lib/applicants/duplicate-flags";
import { logger } from "../../src/lib/logger";
import { dataFileSchema } from "../../src/lib/seed-data-schema";
import { formatValidationErrors } from "../../src/lib/validation";

const CHUNK = 1000;

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) =>
	args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const file = resolve(
	args.find((arg) => !arg.startsWith("--")) ?? "temp/legacy-out/legacy.json",
);
const apply = flag("apply");
const wipe = flag("wipe-existing");
const databaseUrl = process.env.DATABASE_URL ?? "";

function databaseHost(): string {
	try {
		return new URL(databaseUrl).hostname.toLowerCase();
	} catch {
		throw new Error("Load refused: DATABASE_URL is not a valid URL");
	}
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function assertAllowed(host: string) {
	if (LOCAL_HOSTS.has(host)) return;
	if (option("confirm-host") !== host) {
		throw new Error(
			`Load refused: "${host}" is not a local database. Re-run with --confirm-host=${host} to confirm the target.`,
		);
	}
}

function chunks<T>(list: T[]): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < list.length; i += CHUNK)
		out.push(list.slice(i, i + CHUNK));
	return out;
}

const prisma = new PrismaClient({
	adapter: new PrismaPg({ connectionString: databaseUrl }),
});

async function run() {
	const host = databaseHost();
	const parsed = dataFileSchema.safeParse(
		JSON.parse(readFileSync(file, "utf8")),
	);
	if (!parsed.success) {
		throw new Error(
			`Invalid data file: ${JSON.stringify(formatValidationErrors(parsed.error))}`,
		);
	}
	const { events, applicants, applications } = parsed.data;

	const keyCounts = new Map<string, number>();
	const keyOf = (a: (typeof applicants)[number]) =>
		a.email ? duplicateKey(a.lastName, a.firstName, a.email) : null;
	for (const applicant of applicants) {
		const key = keyOf(applicant);
		if (key) keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
	}
	const applicantRows = applicants.map((applicant) => {
		const key = keyOf(applicant);
		return {
			...applicant,
			duplicateKey: key,
			duplicateFlag: key !== null && (keyCounts.get(key) ?? 0) > 1,
		};
	});

	const existing = {
		events: await prisma.event.count(),
		applicants: await prisma.applicant.count(),
		applications: await prisma.application.count(),
	};

	console.log(`Cél adatbázis: ${host}  (${apply ? "ÍRÁS" : "szárazon"})`);
	console.log("Betöltendő:", {
		events: events.length,
		applicants: applicants.length,
		applications: applications.length,
		duplicateFlagged: applicantRows.filter((a) => a.duplicateFlag).length,
		newsletter: applicants.filter((a) => a.newsletter).length,
	});
	console.log(
		"Jelenleg az adatbázisban:",
		existing,
		wipe ? "(törlődik)" : "",
	);

	const nonEmpty =
		existing.events + existing.applicants + existing.applications > 0;
	if (nonEmpty && !wipe) {
		throw new Error(
			"Load refused: the database already has events/applicants/applications. Use --wipe-existing to replace them.",
		);
	}
	if (!apply) {
		console.log("\nSzáraz futás, nem történt írás. A betöltéshez: --apply");
		return;
	}
	assertAllowed(host);

	await prisma.$transaction(
		async (tx) => {
			if (wipe) {
				await tx.feedback.deleteMany();
				await tx.eventReportDocument.deleteMany();
				await tx.eventReport.deleteMany();
				await tx.duplicateDismissal.deleteMany();
				await tx.history.deleteMany();
				await tx.application.deleteMany();
				await tx.applicant.deleteMany();
				await tx.event.deleteMany();
			}
			for (const data of chunks(events))
				await tx.event.createMany({ data });
			for (const data of chunks(applicantRows)) {
				await tx.applicant.createMany({ data });
			}
			for (const data of chunks(applications)) {
				await tx.application.createMany({ data });
			}

			const counted = {
				events: await tx.event.count(),
				applicants: await tx.applicant.count(),
				applications: await tx.application.count(),
			};
			if (
				counted.events !== events.length ||
				counted.applicants !== applicants.length ||
				counted.applications !== applications.length
			) {
				throw new Error(
					`Count mismatch after load: ${JSON.stringify(counted)} (rolled back)`,
				);
			}
		},
		{ timeout: 600_000, maxWait: 30_000 },
	);

	logger.info(
		{
			host,
			events: events.length,
			applicants: applicants.length,
			applications: applications.length,
		},
		"Legacy data loaded",
	);
}

run()
	.catch((error: unknown) => {
		logger.error({ err: error }, "Legacy load failed");
		process.exitCode = 1;
	})
	.finally(async () => {
		await prisma.$disconnect();
	});
