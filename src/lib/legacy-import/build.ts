import { createHash } from "node:crypto";
import {
	canonicalCompany,
	companyFromEventName,
	type CompanyInfo,
} from "./companies";
import { extractRows, type LegacyRow } from "./columns";
import {
	daysBetween,
	parseEventDate,
	parseTimestamp,
	toMs,
	ymdIso,
	ymdToInstant,
	type EventDate,
} from "./dates";
import {
	clean,
	cleanName,
	foodValue,
	isYes,
	noteStatus,
	norm,
	parseBirthYear,
	parseEmail,
	type LegacyStatus,
} from "./text";

/**
 * A régi (Google Sheet-ből exportált) táblázatokból seed-formátumú adatot
 * (események, jelentkezők, jelentkezések) épít. Tiszta függvények, I/O nélkül.
 */

/** A „2014-2017” lap sorai programlistából valók; részvételi státuszuk nincs, résztvevőnek vesszük őket. */
export const LEGACY_SHEET_STATUS: LegacyStatus = "ATTENDED";

const UNKNOWN_NAME = "(ismeretlen)";
const FALLBACK_YEAR = 2014;
const SKOOL_MATCH_WINDOW_DAYS = 60;
const GENERIC_TOKENS = new Set([
	"skool",
	"online",
	"workshop",
	"foglalkozas",
	"kurzus",
	"program",
	"tabor",
]);

export interface LegacyFile {
	name: string;
	rows: string[][];
}

export type FileKind = "legacy" | "primary" | "alt" | "final" | "summary";

export function fileKind(name: string): FileKind | null {
	if (/^2014-2017$/.test(name)) return "legacy";
	if (/^\d{4}$/.test(name)) return "primary";
	if (/^\d{4}_v\d+$/.test(name)) return "alt";
	if (/^\d{4}final$/.test(name)) return "final";
	if (/biztons|^total girls/i.test(name)) return "summary";
	return null;
}

const KIND_RANK: Record<FileKind, number> = {
	summary: 0,
	legacy: 1,
	primary: 2,
	alt: 3,
	final: 4,
};

export interface LegacyEvent {
	id: string;
	name: string;
	from: string;
	to: string;
	companyName: string | null;
	description: string | null;
	tags: string[];
	capacity: number;
}

export interface LegacyApplicant {
	id: string;
	firstName: string;
	lastName: string;
	birthYear: number | null;
	schoolName: string | null;
	hometown: string | null;
	phoneNumber: string | null;
	email: string | null;
	parentFirstName: string | null;
	parentLastName: string | null;
	parentMothersName: string | null;
	parentAddress: string | null;
	parentEmail: string | null;
	parentPhone: string | null;
	newsletter: boolean;
}

export interface LegacyApplication {
	id: string;
	eventId: string;
	applicantId: string;
	receivedAt: string;
	status: LegacyStatus;
	foodPreference: string | null;
	heardFromWhere: string | null;
	heardFromWhom: string | null;
	solvedProblem: string | null;
	pastExpInProg: string | null;
	pastParticipationSkool: boolean;
	pastParticipationSkoolDesc: string | null;
	comment: string | null;
	companyAwareness: boolean;
}

export interface LegacyData {
	events: LegacyEvent[];
	applicants: LegacyApplicant[];
	applications: LegacyApplication[];
}

export interface FileOutcome {
	name: string;
	kind: FileKind | "ignored";
	rows: number;
	applicationCreated: number;
	applicationMerged: number;
	personOnly: number;
	skipped: number;
}

export interface LegacyReport {
	files: FileOutcome[];
	totals: {
		sourceRows: number;
		accountedRows: number;
		applicants: number;
		applicantsWithoutApplication: number;
		events: number;
		eventsFromFinal: number;
		eventsFromSheets: number;
		applications: number;
		byStatus: Record<string, number>;
		newsletter: number;
	};
	issues: Record<string, { count: number; samples: string[] }>;
	events: {
		name: string;
		from: string;
		to: string;
		company: string | null;
		applications: number;
		fromFinal: boolean;
		imprecise: boolean;
	}[];
}

interface Rec {
	file: string;
	kind: FileKind;
	rowNo: number;
	order: number;
	lastName: string;
	firstName: string;
	birthYear: number | null;
	email: string | null;
	school: string | null;
	town: string | null;
	phone: string | null;
	mothersName: string | null;
	parentLast: string | null;
	parentFirst: string | null;
	parentAddr: string | null;
	parentEmail: string | null;
	parentPhone: string | null;
	newsletter: boolean;
	placeholderName: boolean;
	year: number | null;
	companyCell: string;
	eventName: string | null;
	dateCell: string;
	receivedAt: Date | null;
	status: LegacyStatus;
	cancelledEvent: boolean;
	food: string | null;
	heardFromWhere: string | null;
	heardFromWhom: string | null;
	solvedProblem: string | null;
	pastExpInProg: string | null;
	skoolBefore: boolean;
	skoolBeforeDesc: string | null;
	awareness: boolean;
	comment: string | null;
	personKey: string;
}

function hash(value: string): string {
	return createHash("sha1").update(value).digest("hex").slice(0, 16);
}

function fileYear(name: string): number | null {
	const match = /^(\d{4})/.exec(name);
	return match ? Number(match[1]) : null;
}

function join(parts: (string | null)[]): string | null {
	const text = parts.filter(Boolean).join("\n");
	return text || null;
}

class Issues {
	private map = new Map<string, { count: number; samples: string[] }>();
	add(kind: string, sample: string) {
		const entry = this.map.get(kind) ?? { count: 0, samples: [] };
		entry.count++;
		if (entry.samples.length < 500) entry.samples.push(sample);
		this.map.set(kind, entry);
	}
	toJSON() {
		return Object.fromEntries(this.map);
	}
}

function toRec(
	file: LegacyFile,
	kind: FileKind,
	row: LegacyRow,
	issues: Issues,
): Rec | null {
	const ref = `${file.name}:${row.rowNo}`;
	const email = parseEmail(row.email);
	const parentEmail = parseEmail(row.parentEmail);
	if (row.email && !email) issues.add("invalidEmail", ref);

	let lastName = cleanName(row.lastName);
	let firstName = cleanName(row.firstName);
	if (!lastName && !firstName && !email && !parentEmail) return null;
	const placeholderName = !lastName || !firstName;
	if (placeholderName) issues.add("missingNamePart", ref);
	lastName ??= UNKNOWN_NAME;
	firstName ??= UNKNOWN_NAME;

	const birthYear = parseBirthYear(row.birthYear);
	if (clean(row.birthYear) && birthYear === null) {
		issues.add("invalidBirthYear", ref);
	}

	const timestampCell = clean(row.timestamp);
	const receivedAt = timestampCell ? parseTimestamp(timestampCell) : null;
	const note =
		timestampCell &&
		!receivedAt &&
		!/^#+$/.test(timestampCell) &&
		norm(timestampCell) !== "ok"
			? timestampCell
			: null;

	const dateCell = clean(row.eventDate) ?? "";
	const cancelledEvent = norm(dateCell).startsWith("elmaradt");
	const yearMatch = /\d{4}/.exec(row.year ?? "");
	const year = yearMatch ? Number(yearMatch[0]) : fileYear(file.name);

	let status: LegacyStatus;
	if (kind === "final") status = "ATTENDED";
	else if (kind === "legacy") {
		status = cancelledEvent ? "CANCELLED" : LEGACY_SHEET_STATUS;
	} else if (isYes(row.participated)) status = "ATTENDED";
	else status = (note && noteStatus(note)) || "APPLIED";

	const informatics = clean(row.informatics);
	const programming = clean(row.programming);
	const study = join([
		clean(row.studyPlan) && `Továbbtanulás: ${clean(row.studyPlan)}`,
		clean(row.studyPlace) && `Intézmény: ${clean(row.studyPlace)}`,
		clean(row.studyDirection) && `Irány: ${clean(row.studyDirection)}`,
		clean(row.dreamJob) && `Mi szeretne lenni: ${clean(row.dreamJob)}`,
	]);

	return {
		file: file.name,
		kind,
		rowNo: row.rowNo,
		order: kind === "summary" ? 0 : (year ?? 0) * 10 + KIND_RANK[kind],
		lastName,
		firstName,
		birthYear,
		email,
		school: clean(row.school),
		town: clean(row.town),
		phone: clean(row.phone),
		mothersName: cleanName(row.mothersName),
		parentLast: cleanName(row.parentLast),
		parentFirst: cleanName(row.parentFirst),
		parentAddr: clean(row.parentAddr),
		parentEmail,
		parentPhone: clean(row.parentPhone),
		newsletter:
			(kind === "summary" && norm(row.table) === "hirlevel") ||
			isYes(row.newsletter),
		placeholderName,
		year,
		companyCell: clean(row.company) ?? "",
		eventName: clean(row.eventName),
		dateCell,
		receivedAt,
		status,
		cancelledEvent,
		food: foodValue(row.food),
		heardFromWhere: clean(row.heardWhere),
		heardFromWhom: clean(row.heardWhom),
		solvedProblem: clean(row.problem),
		pastExpInProg: join([
			informatics,
			programming && `Programozás: ${programming}`,
		]),
		skoolBefore: isYes(row.skoolBefore) || clean(row.status) === "1",
		skoolBeforeDesc: clean(row.skoolBeforeDesc),
		awareness: isYes(row.awareness),
		comment: join([
			clean(row.comment),
			note && `Régi megjegyzés: ${note}`,
			study,
		]),
		personKey: "",
	};
}

interface EventInfo {
	year: number;
	company: CompanyInfo;
	date: EventDate;
	groupKey: string;
	unparsedDate: boolean;
}

function eventInfo(rec: Rec, known: Map<string, string>): EventInfo {
	let company = canonicalCompany(rec.companyCell);
	if (!company.company && rec.eventName) {
		company = companyFromEventName(rec.eventName, known);
		// A „2014-2017” lapon a céges partner nélküli, névvel rendelkező programok a Skool saját programjai.
		if (!company.company && rec.kind === "legacy") {
			company = {
				company: "Skool",
				key: "skool",
				nameHint: rec.eventName,
			};
		}
	}
	let date = parseEventDate(rec.dateCell);
	const unparsedDate = !date && rec.dateCell !== "" && !rec.cancelledEvent;
	const year = date?.from.y ?? rec.year ?? FALLBACK_YEAR;
	date ??= {
		from: { y: year, m: 1, d: 1 },
		to: { y: year, m: 1, d: 1 },
		precision: "year",
	};
	const dateKey = `${ymdIso(date.from)}|${ymdIso(date.to)}`;
	const ownProgram = company.key === "skool" ? `|${norm(rec.eventName)}` : "";
	const cancelled = rec.cancelledEvent ? "|elmaradt" : "";
	return {
		year,
		company,
		date,
		groupKey: `${company.key}|${dateKey}${ownProgram}${cancelled}`,
		unparsedDate,
	};
}

const AUTOFILL_MIN_DAYS = 3;
const AUTOFILL_MAX_PER_DAY = 2;

/**
 * A táblázatkezelő automatikus kitöltése néha egymást követő napokra írja ugyanazt
 * a programot (soronként +1 nap). Ha ugyanazon fájl, cég és program névnél legalább
 * 3 egymást követő, egyenként legfeljebb 2 jelentkezős nap van, egy programnak
 * vesszük őket, az első nap dátumával.
 */
function collapseAutofilledDates(recs: Rec[], issues: Issues) {
	const series = new Map<string, Rec[]>();
	for (const rec of recs) {
		if (rec.kind === "final") continue;
		const date = parseEventDate(rec.dateCell);
		if (
			!date ||
			date.precision !== "day" ||
			ymdIso(date.from) !== ymdIso(date.to)
		) {
			continue;
		}
		const company = canonicalCompany(rec.companyCell);
		const key = `${rec.file}|${company.key}|${norm(rec.eventName)}`;
		const list = series.get(key) ?? [];
		list.push(rec);
		series.set(key, list);
	}
	for (const list of series.values()) {
		const byDay = new Map<string, Rec[]>();
		for (const rec of list) {
			const day = ymdIso(parseEventDate(rec.dateCell)!.from);
			byDay.set(day, [...(byDay.get(day) ?? []), rec]);
		}
		const days = [...byDay.keys()].sort();
		if (days.length < AUTOFILL_MIN_DAYS) continue;
		if (
			[...byDay.values()].some((day) => day.length > AUTOFILL_MAX_PER_DAY)
		)
			continue;
		const consecutive = days.every(
			(day, i) =>
				i === 0 ||
				(Date.parse(day) - Date.parse(days[i - 1])) / 86_400_000 <= 1,
		);
		if (!consecutive) continue;
		const first = byDay.get(days[0])![0];
		for (const rec of list) {
			rec.dateCell = first.dateCell;
		}
		issues.add(
			"autofilledDates",
			`${first.file}:${first.rowNo} (+${list.length - 1} sor)`,
		);
	}
}

function nameTokens(name: string | null): Set<string> {
	return new Set(
		norm(name)
			.split(/[^a-z0-9]+/)
			.filter((token) => token.length >= 4 && !GENERIC_TOKENS.has(token)),
	);
}

interface Group {
	id: string;
	info: EventInfo;
	nameVotes: Map<string, number>;
	cancelled: boolean;
	exactFromFinal: boolean;
	attendees: Set<string>;
}

const STATUS_PRIORITY: LegacyStatus[] = [
	"ATTENDED",
	"CANCELLED",
	"WAITLISTED",
	"REJECTED",
	"ACCEPTED",
	"APPLIED",
];

interface AppAcc {
	eventId: string;
	personKey: string;
	statuses: LegacyStatus[];
	received: Date[];
	food: string | null;
	heardFromWhere: string | null;
	heardFromWhom: string | null;
	solvedProblem: string | null;
	pastExpInProg: string | null;
	skoolBefore: boolean;
	skoolBeforeDesc: string | null;
	awareness: boolean;
	comments: string[];
}

export function buildLegacyData(files: LegacyFile[]): {
	data: LegacyData;
	report: LegacyReport;
} {
	const issues = new Issues();
	const outcomes = new Map<string, FileOutcome>();
	const recs: Rec[] = [];

	for (const file of files) {
		const kind = fileKind(file.name);
		const outcome: FileOutcome = {
			name: file.name,
			kind: kind ?? "ignored",
			rows: 0,
			applicationCreated: 0,
			applicationMerged: 0,
			personOnly: 0,
			skipped: 0,
		};
		outcomes.set(file.name, outcome);
		if (!kind) {
			issues.add("ignoredFile", file.name);
			continue;
		}
		const extracted = extractRows(file.rows);
		for (const row of extracted.rows) {
			outcome.rows++;
			const rec = toRec(file, kind, row, issues);
			if (rec) recs.push(rec);
			else {
				outcome.skipped++;
				issues.add(
					"skippedRowWithoutIdentity",
					`${file.name}:${row.rowNo}`,
				);
			}
		}
	}

	// ── Személyek: normalizált név + születési év ───────────────────────────
	const nameKey = (rec: Rec) =>
		`${norm(rec.lastName)}|${norm(rec.firstName)}`;
	const yearsByName = new Map<string, Set<number>>();
	for (const rec of recs) {
		if (rec.birthYear === null || rec.placeholderName) continue;
		const years = yearsByName.get(nameKey(rec)) ?? new Set<number>();
		years.add(rec.birthYear);
		yearsByName.set(nameKey(rec), years);
	}
	for (const rec of recs) {
		const base = nameKey(rec);
		if (rec.placeholderName) {
			const anchor =
				rec.email ?? rec.parentEmail ?? `${rec.file}:${rec.rowNo}`;
			rec.personKey = `${base}|${rec.birthYear ?? "?"}|${norm(anchor)}`;
			continue;
		}
		const years = yearsByName.get(base);
		let year: number | string = rec.birthYear ?? "?";
		if (rec.birthYear === null && years) {
			if (years.size === 1) year = [...years][0];
			else issues.add("ambiguousBirthYear", `${rec.file}:${rec.rowNo}`);
		}
		rec.personKey = `${base}|${year}`;
	}

	const byPerson = new Map<string, Rec[]>();
	for (const rec of recs) {
		const list = byPerson.get(rec.personKey) ?? [];
		list.push(rec);
		byPerson.set(rec.personKey, list);
	}

	// ── Események ───────────────────────────────────────────────────────────
	const known = new Map<string, string>();
	for (const rec of recs) {
		const company = canonicalCompany(rec.companyCell);
		if (company.company && company.key !== "skool") {
			known.set(company.key, company.company);
		}
	}

	const groups = new Map<string, Group>();
	const sheetRecs = recs.filter((rec) => rec.kind !== "summary");
	collapseAutofilledDates(sheetRecs, issues);
	const infoOf = new Map<Rec, EventInfo>();
	for (const rec of sheetRecs) {
		const info = eventInfo(rec, known);
		infoOf.set(rec, info);
		if (info.unparsedDate) issues.add("unparsedDateCell", rec.dateCell);
		if (!info.company.company) {
			issues.add("unknownCompany", `${rec.file}:${rec.rowNo}`);
		}
	}

	const vote = (group: Group, name: string | null) => {
		if (name)
			group.nameVotes.set(name, (group.nameVotes.get(name) ?? 0) + 1);
	};

	// A „final” lapok sorai a pontos dátumú, ténylegesen megtartott programok.
	const finals: Group[] = [];
	for (const rec of sheetRecs.filter((r) => r.kind === "final")) {
		const info = infoOf.get(rec)!;
		const key = `final|${info.groupKey}`;
		let group = groups.get(key);
		if (!group) {
			group = {
				id: `lg_ev_${hash(key)}`,
				info,
				nameVotes: new Map(),
				cancelled: false,
				exactFromFinal: true,
				attendees: new Set(),
			};
			groups.set(key, group);
			finals.push(group);
		}
		group.attendees.add(rec.personKey);
		vote(group, rec.eventName ?? info.company.nameHint);
	}

	const eventFor = (rec: Rec): Group => {
		const info = infoOf.get(rec)!;
		if (rec.kind !== "final") {
			const candidates = finals.filter(
				(final) =>
					final.info.company.key === info.company.key &&
					final.info.year === info.year,
			);
			const tokens = nameTokens(rec.eventName ?? info.company.nameHint);
			const scored = candidates
				.map((final) => {
					const overlap = [
						...nameTokens([...final.nameVotes.keys()].join(" ")),
					].some((token) => tokens.has(token));
					const days = daysBetween(
						info.date.from,
						final.info.date.from,
					);
					return { final, overlap, days };
				})
				.filter(
					({ overlap, days }) =>
						info.company.key !== "skool" ||
						overlap ||
						days <= SKOOL_MATCH_WINDOW_DAYS,
				);
			if (scored.length > 0) {
				const attended = scored.filter(({ final }) =>
					final.attendees.has(rec.personKey),
				);
				const pool = attended.length > 0 ? attended : scored;
				pool.sort(
					(a, b) =>
						Number(b.overlap) - Number(a.overlap) ||
						a.days - b.days ||
						toMs(a.final.info.date.from) -
							toMs(b.final.info.date.from),
				);
				if (attended.length === 0 && scored.length > 1) {
					issues.add(
						"ambiguousFinalEvent",
						`${rec.file}:${rec.rowNo} (${pool[0].days} nap, ${scored.length} jelölt)`,
					);
				}
				return pool[0].final;
			}
		}
		const key =
			rec.kind === "final"
				? `final|${info.groupKey}`
				: `sheet|${info.groupKey}`;
		let group = groups.get(key);
		if (!group) {
			group = {
				id: `lg_ev_${hash(key)}`,
				info,
				nameVotes: new Map(),
				cancelled: rec.cancelledEvent,
				exactFromFinal: false,
				attendees: new Set(),
			};
			groups.set(key, group);
		}
		return group;
	};

	// ── Jelentkezések ──────────────────────────────────────────────────────
	const apps = new Map<string, AppAcc>();
	const orderedSheetRecs = [...sheetRecs].sort(
		(a, b) => a.order - b.order || a.rowNo - b.rowNo,
	);
	for (const rec of orderedSheetRecs) {
		const group = eventFor(rec);
		vote(group, rec.eventName ?? infoOf.get(rec)!.company.nameHint);
		const key = `${group.id}|${rec.personKey}`;
		const outcome = outcomes.get(rec.file)!;
		let acc = apps.get(key);
		if (acc) {
			outcome.applicationMerged++;
		} else {
			outcome.applicationCreated++;
			acc = {
				eventId: group.id,
				personKey: rec.personKey,
				statuses: [],
				received: [],
				food: null,
				heardFromWhere: null,
				heardFromWhom: null,
				solvedProblem: null,
				pastExpInProg: null,
				skoolBefore: false,
				skoolBeforeDesc: null,
				awareness: false,
				comments: [],
			};
			apps.set(key, acc);
		}
		acc.statuses.push(rec.status);
		if (rec.receivedAt) acc.received.push(rec.receivedAt);
		acc.food ??= rec.food;
		acc.heardFromWhere ??= rec.heardFromWhere;
		acc.heardFromWhom ??= rec.heardFromWhom;
		acc.solvedProblem ??= rec.solvedProblem;
		acc.pastExpInProg ??= rec.pastExpInProg;
		acc.skoolBefore ||= rec.skoolBefore;
		acc.skoolBeforeDesc ??= rec.skoolBeforeDesc;
		acc.awareness ||= rec.awareness;
		if (rec.comment && !acc.comments.includes(rec.comment)) {
			acc.comments.push(rec.comment);
		}
	}
	for (const rec of recs.filter((r) => r.kind === "summary")) {
		outcomes.get(rec.file)!.personOnly++;
	}

	// ── Kimenet ───────────────────────────────────────────────────────────
	const usedGroups = new Set([...apps.values()].map((acc) => acc.eventId));
	const events: LegacyEvent[] = [];
	for (const group of groups.values()) {
		if (!usedGroups.has(group.id)) continue;
		const { info } = group;
		const topName = [...group.nameVotes].sort(
			(a, b) => b[1] - a[1],
		)[0]?.[0];
		const company = info.company.company;
		const baseName =
			topName ?? (company ? `${company} foglalkozás` : "Régi program");
		const name = group.cancelled ? `${baseName} (elmaradt)` : baseName;
		const imprecise = info.date.precision !== "day";
		events.push({
			id: group.id,
			name,
			from: ymdToInstant(info.date.from).toISOString(),
			to: ymdToInstant(info.date.to).toISOString(),
			companyName: company,
			description: imprecise
				? "Régi táblázatból átvett program: a pontos dátum nem ismert, a megjelenített nap becslés."
				: null,
			tags: ["archív"],
			capacity: 0,
		});
	}
	const eventById = new Map(events.map((event) => [event.id, event]));

	const applicants: LegacyApplicant[] = [];
	const applicantIds = new Map<string, string>();
	for (const [personKey, list] of byPerson) {
		const sorted = [...list].sort(
			(a, b) => a.order - b.order || a.rowNo - b.rowNo,
		);
		const pick = <T>(get: (rec: Rec) => T | null): T | null => {
			let value: T | null = null;
			for (const rec of sorted) value = get(rec) ?? value;
			return value;
		};
		const id = `lg_ap_${hash(personKey)}`;
		applicantIds.set(personKey, id);
		const last = sorted[sorted.length - 1];
		applicants.push({
			id,
			firstName:
				pick((r) => (r.placeholderName ? null : r.firstName)) ??
				last.firstName,
			lastName:
				pick((r) => (r.placeholderName ? null : r.lastName)) ??
				last.lastName,
			birthYear: pick((r) => r.birthYear),
			schoolName: pick((r) => r.school),
			hometown: pick((r) => r.town),
			phoneNumber: pick((r) => r.phone),
			email: pick((r) => r.email),
			parentFirstName: pick((r) => r.parentFirst),
			parentLastName: pick((r) => r.parentLast),
			parentMothersName: pick((r) => r.mothersName),
			parentAddress: pick((r) => r.parentAddr),
			parentEmail: pick((r) => r.parentEmail),
			parentPhone: pick((r) => r.parentPhone),
			newsletter: sorted.some((r) => r.newsletter),
		});
	}

	const applications: LegacyApplication[] = [];
	const byStatus: Record<string, number> = {};
	for (const acc of apps.values()) {
		const event = eventById.get(acc.eventId)!;
		const status =
			STATUS_PRIORITY.find((candidate) =>
				acc.statuses.includes(candidate),
			) ?? "APPLIED";
		byStatus[status] = (byStatus[status] ?? 0) + 1;
		const receivedAt =
			acc.received.length > 0
				? new Date(Math.min(...acc.received.map((d) => d.getTime())))
				: new Date(event.from);
		const applicantId = applicantIds.get(acc.personKey)!;
		applications.push({
			id: `lg_ap_${hash(`${acc.eventId}|${applicantId}`)}`,
			eventId: acc.eventId,
			applicantId,
			receivedAt: receivedAt.toISOString(),
			status,
			foodPreference: acc.food,
			heardFromWhere: acc.heardFromWhere,
			heardFromWhom: acc.heardFromWhom,
			solvedProblem: acc.solvedProblem,
			pastExpInProg: acc.pastExpInProg,
			pastParticipationSkool: acc.skoolBefore,
			pastParticipationSkoolDesc: acc.skoolBeforeDesc,
			comment: acc.comments.join("\n") || null,
			companyAwareness: acc.awareness,
		});
	}

	events.sort(
		(a, b) => a.from.localeCompare(b.from) || a.id.localeCompare(b.id),
	);
	applicants.sort((a, b) => a.id.localeCompare(b.id));
	applications.sort((a, b) => a.id.localeCompare(b.id));

	const withApplication = new Set(applications.map((a) => a.applicantId));
	const fileOutcomes = [...outcomes.values()];
	const sourceRows = fileOutcomes.reduce((sum, f) => sum + f.rows, 0);
	const accountedRows = fileOutcomes.reduce(
		(sum, f) =>
			sum +
			f.applicationCreated +
			f.applicationMerged +
			f.personOnly +
			f.skipped,
		0,
	);
	const finalIds = new Set(finals.map((g) => g.id));
	const applicationsPerEvent = new Map<string, number>();
	for (const application of applications) {
		applicationsPerEvent.set(
			application.eventId,
			(applicationsPerEvent.get(application.eventId) ?? 0) + 1,
		);
	}

	return {
		data: { events, applicants, applications },
		report: {
			files: fileOutcomes,
			totals: {
				sourceRows,
				accountedRows,
				applicants: applicants.length,
				applicantsWithoutApplication: applicants.filter(
					(a) => !withApplication.has(a.id),
				).length,
				events: events.length,
				eventsFromFinal: events.filter((e) => finalIds.has(e.id))
					.length,
				eventsFromSheets: events.filter((e) => !finalIds.has(e.id))
					.length,
				applications: applications.length,
				byStatus,
				newsletter: applicants.filter((a) => a.newsletter).length,
			},
			issues: issues.toJSON() as LegacyReport["issues"],
			events: events.map((event) => ({
				name: event.name,
				from: event.from.slice(0, 10),
				to: event.to.slice(0, 10),
				company: event.companyName,
				applications: applicationsPerEvent.get(event.id) ?? 0,
				fromFinal: finalIds.has(event.id),
				imprecise: event.description !== null,
			})),
		},
	};
}
