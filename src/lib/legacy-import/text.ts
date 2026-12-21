/** Kisbetűs, ékezet nélküli, szóközöket összevonó összehasonlító alak. */
export function norm(value: string | null | undefined): string {
	return (value ?? "")
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();
}

/** Szélek levágása, belső szóközök (sortörés is) összevonása; üres → null. */
export function clean(value: string | null | undefined): string | null {
	const text = (value ?? "").replace(/\s+/g, " ").trim();
	return text.length > 0 ? text : null;
}

function titleCase(value: string): string {
	return value
		.toLocaleLowerCase("hu")
		.replace(/(^|[\s\-'’.])(\p{L})/gu, (_, sep: string, letter: string) => {
			return sep + letter.toLocaleUpperCase("hu");
		});
}

/** Névrész: tisztított szóközök; a csupa nagybetűs írásmódot kisbetűsre javítja. */
export function cleanName(value: string | null | undefined): string | null {
	const text = clean(value);
	if (!text) return null;
	const letters = text.replace(/[^\p{L}]/gu, "");
	if (letters.length > 2 && letters === letters.toLocaleUpperCase("hu")) {
		return titleCase(text);
	}
	return text;
}

const MIN_BIRTH_YEAR = 1990;
const MAX_BIRTH_YEAR = 2024;

export function parseBirthYear(
	value: string | null | undefined,
): number | null {
	const match = /(?<!\d)((?:19|20)\d\d)(?!\d)/.exec(value ?? "");
	if (!match) return null;
	const year = Number(match[1]);
	return year >= MIN_BIRTH_YEAR && year <= MAX_BIRTH_YEAR ? year : null;
}

/** Az első e-mail-címszerű részlet kisbetűsen; null, ha nincs ilyen. */
export function parseEmail(value: string | null | undefined): string | null {
	const match = /[^\s,;<>()"]+@[^\s,;<>()"]+\.[^\s,;<>()".]+/.exec(
		value ?? "",
	);
	return match ? match[0].toLowerCase() : null;
}

export function isYes(value: string | null | undefined): boolean {
	return /^(igen|yes|i|x)\b/.test(norm(value));
}

const NO_FOOD_NEEDS = new Set([
	"nincs",
	"nem",
	"nincsen",
	"nem erzekeny",
	"-",
	"semmi",
	"none",
	"n/a",
	"nincs adat",
	"nincs ilyen",
	"nem van",
]);

/** Ételérzékenység: a „nincs” jellegű válaszok null-ra esnek. */
export function foodValue(value: string | null | undefined): string | null {
	const text = clean(value);
	if (!text) return null;
	return NO_FOOD_NEEDS.has(norm(text).replace(/[.!]+$/, "")) ? null : text;
}

export type LegacyStatus =
	| "APPLIED"
	| "ACCEPTED"
	| "REJECTED"
	| "ATTENDED"
	| "WAITLISTED"
	| "CANCELLED";

/**
 * A régi „Időbélyeg” oszlopba írt kézi megjegyzések státusza. Ismeretlen vagy
 * semleges megjegyzés (pl. „ok”, „volt már”) → null: a megjegyzés szövege a
 * jelentkezés megjegyzésébe kerül, a státuszt más forrás dönti el.
 */
export function noteStatus(note: string): LegacyStatus | null {
	const text = norm(note);
	if (/^(lemo[nm]dta|nem jott|nem jon|elmaradt)/.test(text))
		return "CANCELLED";
	if (/^betelt/.test(text)) return "WAITLISTED";
	if (/korosztaly|^nvf/.test(text)) return "REJECTED";
	return null;
}
