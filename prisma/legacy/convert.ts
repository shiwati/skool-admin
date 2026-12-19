/**
 * A régi Google Sheet exportból (CSV-k) seed-formátumú `legacy.json`-t készít.
 *
 *   npm run legacy:convert -- [forrásmappa] [kimeneti mappa]
 *
 * Alapértelmezés: temp/migration-source → temp/legacy-out. A kimenet személyes
 * adatot tartalmaz (`legacy.json`), a `report.json` nem. A `temp/` gitignore-olt.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildLegacyData, fileKind } from "../../src/lib/legacy-import/build";
import { parseCsv } from "../../src/lib/legacy-import/csv";
import { dataFileSchema } from "../../src/lib/seed-data-schema";
import { formatValidationErrors } from "../../src/lib/validation";

const sourceDir = resolve(process.argv[2] ?? "temp/migration-source");
const outDir = resolve(process.argv[3] ?? "temp/legacy-out");

function sheetName(file: string): string {
	const base = file.replace(/\.csv$/i, "");
	const marker = base.indexOf("xlsx - ");
	return (
		marker >= 0 ? base.slice(marker + "xlsx - ".length) : base
	).normalize("NFC");
}

const files = readdirSync(sourceDir)
	.filter((file) => file.toLowerCase().endsWith(".csv"))
	.map((file) => ({
		name: sheetName(file),
		rows: parseCsv(readFileSync(join(sourceDir, file), "utf8")),
	}))
	.sort((a, b) => a.name.localeCompare(b.name));

console.log(`Források (${files.length}):`);
for (const file of files) {
	console.log(
		`  ${file.name} [${fileKind(file.name) ?? "kihagyva"}] ${file.rows.length} sor`,
	);
}

const { data, report } = buildLegacyData(files);
const parsed = dataFileSchema.safeParse(data);
if (!parsed.success) {
	console.error("A generált adat érvénytelen:");
	console.error(
		JSON.stringify(formatValidationErrors(parsed.error), null, 2),
	);
	process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "legacy.json"), JSON.stringify(data, null, "\t"));
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, "\t"));

const { totals } = report;
console.log("\nÖsszesítés:");
console.log(JSON.stringify(totals, null, 2));
console.log("\nFigyelmeztetések (darab):");
for (const [kind, entry] of Object.entries(report.issues)) {
	console.log(`  ${kind}: ${entry.count}`);
}
if (totals.sourceRows !== totals.accountedRows) {
	console.error(
		`HIBA: ${totals.sourceRows} forrássorból csak ${totals.accountedRows} számolható el.`,
	);
	process.exit(1);
}
console.log(`\nKész: ${outDir}`);
