import { norm } from "./text";

export const LEGACY_FIELDS = [
	"table",
	"year",
	"company",
	"eventName",
	"eventDate",
	"status",
	"timestamp",
	"participated",
	"lastName",
	"firstName",
	"birthYear",
	"school",
	"town",
	"phone",
	"email",
	"mothersName",
	"parentLast",
	"parentFirst",
	"parentAddr",
	"parentEmail",
	"parentPhone",
	"food",
	"newsletter",
	"skoolBefore",
	"skoolBeforeDesc",
	"informatics",
	"programming",
	"problem",
	"heardWhom",
	"heardWhere",
	"awareness",
	"comment",
	"studyPlan",
	"studyPlace",
	"studyDirection",
	"dreamJob",
] as const;

export type LegacyField = (typeof LEGACY_FIELDS)[number];
export type LegacyRow = Partial<Record<LegacyField, string>> & {
	rowNo: number;
};

/** Fejléc (norm alakban) → mező. Az első illeszkedő oszlop nyer mezőnként. */
const RULES: [LegacyField, RegExp][] = [
	["table", /^tabla$/],
	["year", /^ev$/],
	["company", /^(ceg|cegnev)$/],
	["eventName", /^foglalkozas neve/],
	["eventDate", /^foglalkozas ideje/],
	["status", /^statusz/],
	["timestamp", /^idobelyeg/],
	["participated", /^resztvevo$/],
	["lastName", /^(vezeteknev|mi a vezeteknev|last name)/],
	["firstName", /^(utonev|utotnev|a keresztneved|keresztnev|first name)/],
	["birthYear", /(melyik evben szulettel|szuletesi ev|when were you born)/],
	["school", /(iskolam neve|hova jarsz iskolaba)/],
	["town", /(telepules, ahol lakom|varos, ahol lakom|telepules neve)/],
	["phone", /(mobiltelefonszam, amelyen|gyermek mobilszama|mobilszam, amin)/],
	["email", /^(e-mail cim|e-mail cimem|gyermek e-mail cime|e-mail$)/],
	["mothersName", /(anyja neve|anyukad neve|anyjanak neve)/],
	["parentLast", /^szulo(\/torvenyes kepviselo)? vezeteknev/],
	["parentFirst", /^szulo(\/torvenyes kepviselo)? (utonev|utotnev)/],
	["parentAddr", /allando lakcim/],
	["parentEmail", /^kerjuk add meg nekunk email/],
	["parentPhone", /^kerjuk, add meg nekunk mobil/],
	["food", /etelerzekenys/],
	["newsletter", /szeretnel ertesulni/],
	["skoolBefore", /^reszt vettel mar valaha skool foglalkozason/],
	["skoolBeforeDesc", /^ha igen, mi volt az pontosan/],
	["informatics", /^reszt vettel mar valaha informatikai foglalkozason/],
	["programming", /^programoztal mar valaha/],
	["problem", /problemat.*technologia/],
	["heardWhom", /^kitol hallottal/],
	["heardWhere", /^honnan hallottal/],
	["awareness", /^hallottal mar/],
	["comment", /^ha uzenni szeretnel/],
	["studyPlan", /^tervezed a tovabbtanulast/],
	["studyPlace", /^ha igen, melyik intezmenyben/],
	["studyDirection", /^ha ma kellene eldonteni/],
	["dreamJob", /^mi szeretnel lenni/],
];

/** A fejlécsor sorszáma (0-tól): a „1. táblázat” címsort kihagyja. */
export function headerRowIndex(rows: string[][]): number {
	return /^1\. tablazat/.test(norm(rows[0]?.[0])) ? 1 : 0;
}

export interface ExtractedFile {
	columns: Partial<Record<LegacyField, number>>;
	rows: LegacyRow[];
}

const hasEmail = (v: string) => v.includes("@");
const digitCount = (v: string) => (v.match(/\d/g) ?? []).length;
const looksLikePhone = (v: string) => !hasEmail(v) && digitCount(v) >= 7;
const looksLikeName = (v: string) =>
	v !== "" && !hasEmail(v) && digitCount(v) === 0 && v.length <= 60;

const PARENT_FIELDS = [
	"parentLast",
	"parentFirst",
	"mothersName",
	"parentAddr",
	"parentEmail",
	"parentPhone",
	"newsletter",
] as const;

function parentBlockBroken(row: LegacyRow): boolean {
	const text = (field: LegacyField) => row[field] ?? "";
	return (
		(text("parentEmail") !== "" && !hasEmail(text("parentEmail"))) ||
		(text("parentPhone") !== "" && hasEmail(text("parentPhone"))) ||
		(text("parentAddr") !== "" && hasEmail(text("parentAddr"))) ||
		["parentLast", "parentFirst", "mothersName"].some((field) => {
			const value = text(field as LegacyField);
			return (
				hasEmail(value) ||
				digitCount(value) > 0 ||
				/^(igen|nem)\b/i.test(value)
			);
		})
	);
}

/**
 * Egyes lapokon (pl. 2026) több, eltérő űrlap sorai kerültek egy fejléc alá, ezért a
 * szülői blokk oszlopai sorról sorra elcsúsznak. Ilyenkor a szülő e-mail-címét
 * (az első „@” a gyermek e-mailje utáni cellák között) vesszük horgonynak, és abból
 * olvassuk ki a szomszédos cellákat; ha nincs horgony, a szülői mezőket üresen hagyjuk,
 * hogy ne kerüljön rossz adat a rossz mezőbe.
 */
function realignParentBlock(
	cells: string[],
	columns: Partial<Record<LegacyField, number>>,
	row: LegacyRow,
): void {
	const text = (index: number) => (cells[index] ?? "").trim();
	const start = Math.max(
		(columns.email ?? -1) + 1,
		(columns.parentLast ?? 0) - 5,
	);
	let anchor = -1;
	for (let i = start; i < cells.length; i++) {
		if (hasEmail(text(i))) {
			anchor = i;
			break;
		}
	}
	const original = { ...row };
	for (const field of PARENT_FIELDS) row[field] = "";
	if (anchor < 0) {
		// Nincs szülői e-mail: csak a saját mezőjébe illő eredeti cellákat tartjuk meg.
		const isName = (v: string) =>
			looksLikeName(v) && /\p{L}/u.test(v) && !/^(igen|nem)\b/i.test(v);
		for (const field of [
			"parentLast",
			"parentFirst",
			"mothersName",
		] as const) {
			if (isName(original[field] ?? "")) row[field] = original[field];
		}
		const addr = original.parentAddr ?? "";
		if (
			!hasEmail(addr) &&
			digitCount(addr) > 0 &&
			!/^(igen|nem)\b/i.test(addr)
		) {
			row.parentAddr = addr;
		}
		if (looksLikePhone(original.parentPhone ?? ""))
			row.parentPhone = original.parentPhone;
		return;
	}

	row.parentEmail = text(anchor);
	if (
		looksLikePhone(text(anchor + 3)) &&
		looksLikeName(text(anchor + 1)) &&
		looksLikeName(text(anchor - 1))
	) {
		// utónév és vezetéknév után az e-mail, majd az anyja neve, a lakcím és a telefon
		row.parentLast = text(anchor - 2);
		row.parentFirst = text(anchor - 1);
		row.mothersName = text(anchor + 1);
		row.parentAddr = text(anchor + 2);
		row.parentPhone = text(anchor + 3);
	} else if (looksLikePhone(text(anchor + 1))) {
		// vezetéknév, utónév, anyja neve, lakcím, e-mail, telefon, hírlevél
		row.parentLast = text(anchor - 4);
		row.parentFirst = text(anchor - 3);
		row.mothersName = text(anchor - 2);
		row.parentAddr = text(anchor - 1);
		row.parentPhone = text(anchor + 1);
		row.newsletter = text(anchor + 2);
	}
}

/** A fájl soraiból mező-szótárakat készít; a teljesen üres sorokat kihagyja. */
export function extractRows(rows: string[][]): ExtractedFile {
	if (rows.length === 0) return { columns: {}, rows: [] };
	const headerIndex = headerRowIndex(rows);
	const columns: Partial<Record<LegacyField, number>> = {};
	rows[headerIndex].forEach((header, index) => {
		const key = norm(header);
		for (const [field, pattern] of RULES) {
			if (pattern.test(key) && columns[field] === undefined) {
				columns[field] = index;
				break;
			}
		}
	});

	const out: LegacyRow[] = [];
	rows.slice(headerIndex + 1).forEach((cells, offset) => {
		if (!cells.some((cell) => cell.trim() !== "")) return;
		const row: LegacyRow = { rowNo: headerIndex + offset + 2 };
		for (const field of LEGACY_FIELDS) {
			const index = columns[field];
			if (index !== undefined) row[field] = (cells[index] ?? "").trim();
		}
		if (row.email && !hasEmail(row.email) && hasEmail(row.phone ?? "")) {
			[row.email, row.phone] = [row.phone ?? "", row.email];
		}
		if (parentBlockBroken(row)) realignParentBlock(cells, columns, row);
		out.push(row);
	});
	return { columns, rows: out };
}
