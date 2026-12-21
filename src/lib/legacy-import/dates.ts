import { TIME_ZONE } from "../format";
import { norm } from "./text";

export interface Ymd {
	y: number;
	m: number;
	d: number;
}

export type DatePrecision = "day" | "month" | "year";

export interface EventDate {
	from: Ymd;
	to: Ymd;
	precision: DatePrecision;
}

const MONTHS: Record<string, number> = {
	januar: 1,
	februar: 2,
	marcius: 3,
	aprilis: 4,
	majus: 5,
	junius: 6,
	julius: 7,
	augusztus: 8,
	szeptember: 9,
	oktober: 10,
	november: 11,
	december: 12,
};

function valid({ y, m, d }: Ymd): boolean {
	if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31)
		return false;
	const date = new Date(Date.UTC(y, m - 1, d));
	return date.getUTCMonth() === m - 1;
}

function result(
	from: Ymd,
	to: Ymd,
	precision: DatePrecision,
): EventDate | null {
	if (!valid(from) || !valid(to)) return null;
	return { from, to: toMs(to) < toMs(from) ? from : to, precision };
}

export function toMs({ y, m, d }: Ymd): number {
	return Date.UTC(y, m - 1, d);
}

/** Program napja: a nap közepe (UTC dél), így budapesti időben sem csúszik át másik napra. */
export function ymdToInstant(ymd: Ymd): Date {
	return new Date(Date.UTC(ymd.y, ymd.m - 1, ymd.d, 12));
}

export function ymdIso({ y, m, d }: Ymd): string {
	return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * A régi táblázatok program-dátum celláit értelmezi (hónap-nap tartományok,
 * „2020.5.1”, „21.03.06.”, „2014. július 21-augusztus 1.”, „12/6/2017”, csak év).
 * A hónap első napja (vagy a csak hónap/év megadás) pontatlan dátumnak számít.
 * Null, ha a szöveg nem értelmezhető.
 */
export function parseEventDate(cell: string): EventDate | null {
	const s = norm(cell).replace(/\.\s*$/, "");
	if (!s) return null;

	let match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
	if (match) {
		const ymd = { y: +match[3], m: +match[1], d: +match[2] };
		return result(ymd, ymd, "day");
	}

	match = /^(\d{2})\.(\d{1,2})\.(\d{1,2})$/.exec(s);
	if (match) {
		const ymd = { y: 2000 + +match[1], m: +match[2], d: +match[3] };
		return result(ymd, ymd, "day");
	}

	match = /^(\d{4})\.\s*(\d{1,2})(?:\.\s*(\d{1,2}))?(.*)$/.exec(s);
	if (match) {
		const [, year, month, day, rest] = match;
		const y = +year;
		const m = +month;
		const from: Ymd = { y, m, d: day ? +day : 1 };
		const range = /^\.?\s*(?:-|–|es)\s*(.+)$/.exec(rest);
		if (!range) {
			if (rest.replace(/[.\s]/g, "") !== "") return null;
			return result(from, from, !day || +day === 1 ? "month" : "day");
		}
		const end = range[1].replace(/\.\s*$/, "");
		let to: Ymd | null = null;
		let part = /^(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})$/.exec(end);
		if (part) to = { y: +part[1], m: +part[2], d: +part[3] };
		part = /^(\d{1,2})\.\s*(\d{1,2})$/.exec(end);
		if (!to && part) to = { y, m: +part[1], d: +part[2] };
		part = /^(\d{1,2})$/.exec(end);
		if (!to && part) to = { y, m, d: +part[1] };
		return to ? result(from, to, "day") : null;
	}

	match =
		/^(\d{4})\.?\s*([a-z]+)\s+(\d{1,2})\.?(?:\s*-\s*(?:([a-z]+)\s+)?(\d{1,2})\.?)?/.exec(
			s,
		);
	if (match) {
		const [, year, startMonth, startDay, endMonth, endDay] = match;
		const m = MONTHS[startMonth];
		if (!m) return null;
		const from = { y: +year, m, d: +startDay };
		const em = endMonth ? MONTHS[endMonth] : m;
		if (!em) return null;
		const to = endDay ? { y: +year, m: em, d: +endDay } : from;
		return result(from, to, "day");
	}

	match = /^(\d{4})$/.exec(s);
	if (match) {
		const ymd = { y: +match[1], m: 1, d: 1 };
		return result(ymd, ymd, "year");
	}
	return null;
}

/** Két nap távolsága napokban (a pontatlan dátumú csoport és a pontos program párosításához). */
export function daysBetween(a: Ymd, b: Ymd): number {
	return Math.abs(toMs(a) - toMs(b)) / 86_400_000;
}

function zoneOffsetMs(utcMs: number): number {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: TIME_ZONE,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric",
	}).formatToParts(new Date(utcMs));
	const get = (type: string) =>
		Number(parts.find((part) => part.type === type)?.value);
	return (
		Date.UTC(
			get("year"),
			get("month") - 1,
			get("day"),
			get("hour"),
			get("minute"),
			get("second"),
		) - utcMs
	);
}

function budapestToUtc(
	y: number,
	m: number,
	d: number,
	h: number,
	mi: number,
	s: number,
): Date {
	const local = Date.UTC(y, m - 1, d, h, mi, s);
	let utc = local - zoneOffsetMs(local);
	utc = local - zoneOffsetMs(utc);
	return new Date(utc);
}

/**
 * Google Form időbélyeg („1/12/18 17:01”, „12/16/2023 22:47:43”) budapesti
 * időként; null, ha a cella nem időbélyeg (üres, „ok”, „#####”, megjegyzés).
 */
export function parseTimestamp(cell: string): Date | null {
	const match =
		/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(
			cell.trim(),
		);
	if (!match) return null;
	const [, month, day, yearText, hour, minute, second] = match;
	const y = yearText.length === 2 ? 2000 + +yearText : +yearText;
	const ymd = { y, m: +month, d: +day };
	if (!valid(ymd) || +hour > 23 || +minute > 59) return null;
	return budapestToUtc(y, +month, +day, +hour, +minute, second ? +second : 0);
}
