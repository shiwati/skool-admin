import { clean, norm } from "./text";

export interface CompanyInfo {
	/** Egységesített cégnév (megjelenítés); null, ha nem állapítható meg. */
	company: string | null;
	/** Összehasonlító kulcs ugyanazon cég változatainak egyesítéséhez. */
	key: string;
	/** Ha a „Cég” cella valójában program neve (pl. „Skool xmas workshop”). */
	nameHint: string | null;
}

const UNKNOWN: CompanyInfo = {
	company: null,
	key: "ismeretlen",
	nameHint: null,
};

const ALIASES: [RegExp, string][] = [
	[/^accenture$|^acceture$/, "Accenture"],
	[/^eric+son$/, "Ericsson"],
	[/^sigma( technl?ogy| technology)?$/, "Sigma Technology"],
	[/^asura( technologies)?$/, "Asura Technologies"],
	[/^meet and cod[ae]$/, "Meet and Code"],
	[/^lufthansa( systems( hungaria)?)?$/, "Lufthansa Systems"],
	[/^pwc$/, "PwC"],
	[/^blackrock$/, "BlackRock"],
];

/** `Bosch_05.10.`, `Sigma_10.05.` → a dátum-utótag nélküli név. */
function stripSuffix(value: string): string {
	return value.replace(/_\s*\d{1,4}(?:\.\d{1,2})*\.?$/, "").trim();
}

/** A „Cég” cella egységesítése; a Skool saját programjai és a STEMsisters „Skool” alá kerülnek. */
export function canonicalCompany(raw: string | null | undefined): CompanyInfo {
	const text = clean(stripSuffix(raw ?? ""));
	if (!text) return UNKNOWN;
	const key = norm(text);

	for (const [pattern, company] of ALIASES) {
		if (pattern.test(key))
			return { company, key: norm(company), nameHint: null };
	}
	if (/^skool\b/.test(key) || /^stemsisters/.test(key)) {
		const own = key === "skool";
		return { company: "Skool", key: "skool", nameHint: own ? null : text };
	}
	return { company: text, key, nameHint: null };
}

/** Üres „Cég” cella esetén a program nevéből felismerhető, a táblázatban önálló cégként nem szereplő partnerek. */
const NAME_COMPANIES: [RegExp, string][] = [[/\blego\b/, "LEGO"]];

/** Üres „Cég” cella esetén a program nevében szereplő, már ismert cégek közül a leghosszabb találat. */
export function companyFromEventName(
	eventName: string,
	known: Map<string, string>,
): CompanyInfo {
	const name = norm(eventName);
	let best: string | null = null;
	for (const key of known.keys()) {
		if (
			key.length > 2 &&
			name.includes(key) &&
			(!best || key.length > best.length)
		) {
			best = key;
		}
	}
	if (best) return { company: known.get(best)!, key: best, nameHint: null };
	for (const [pattern, company] of NAME_COMPANIES) {
		if (pattern.test(name))
			return { company, key: norm(company), nameHint: null };
	}
	return UNKNOWN;
}
