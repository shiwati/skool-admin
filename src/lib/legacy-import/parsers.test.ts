import { describe, expect, it } from "vitest";
import { canonicalCompany, companyFromEventName } from "./companies";
import { extractRows } from "./columns";
import { parseCsv } from "./csv";
import { parseEventDate, parseTimestamp, ymdIso } from "./dates";
import {
	cleanName,
	foodValue,
	isYes,
	noteStatus,
	parseBirthYear,
	parseEmail,
} from "./text";

describe("parseCsv", () => {
	it("handles quotes, escaped quotes, embedded newlines, CRLF and BOM", () => {
		const rows = parseCsv('﻿a,"b,1","c ""x"""\r\n"d\ne",f,\r\n');
		expect(rows).toEqual([
			["a", "b,1", 'c "x"'],
			["d\ne", "f", ""],
		]);
	});
});

describe("text helpers", () => {
	it("fixes all-caps names only", () => {
		expect(cleanName("KOVÁCS-NAGY  ANNA")).toBe("Kovács-Nagy Anna");
		expect(cleanName("McDonald")).toBe("McDonald");
		expect(cleanName("  ")).toBeNull();
	});

	it("parses birth years within range", () => {
		expect(parseBirthYear("2011")).toBe(2011);
		expect(parseBirthYear("szül. 2009-ben")).toBe(2009);
		expect(parseBirthYear("1850")).toBeNull();
		expect(parseBirthYear("")).toBeNull();
	});

	it("extracts the first email, lowercased", () => {
		expect(parseEmail("Valaki.Teszt@Example.com; masik@example.com")).toBe(
			"valaki.teszt@example.com",
		);
		expect(parseEmail("nincs")).toBeNull();
	});

	it("recognises yes answers and empty food needs", () => {
		expect(isYes("Igen")).toBe(true);
		expect(isYes("nem")).toBe(false);
		expect(foodValue("nincs.")).toBeNull();
		expect(foodValue("laktózmentes")).toBe("laktózmentes");
	});

	it("maps manual notes to statuses", () => {
		expect(noteStatus("lemondta")).toBe("CANCELLED");
		expect(noteStatus("betelt a létszám")).toBe("WAITLISTED");
		expect(noteStatus("korosztály")).toBe("REJECTED");
		expect(noteStatus("volt már")).toBeNull();
	});
});

describe("parseEventDate", () => {
	const iso = (cell: string) => {
		const date = parseEventDate(cell);
		return date && [ymdIso(date.from), ymdIso(date.to), date.precision];
	};

	it("parses the date formats used in the sheets", () => {
		expect(iso("2020.5.1")).toEqual(["2020-05-01", "2020-05-01", "month"]);
		expect(iso("2025.03.29.")).toEqual(["2025-03-29", "2025-03-29", "day"]);
		expect(iso("21.03.06.")).toEqual(["2021-03-06", "2021-03-06", "day"]);
		expect(iso("12/6/2017")).toEqual(["2017-12-06", "2017-12-06", "day"]);
		expect(iso("2019")).toEqual(["2019-01-01", "2019-01-01", "year"]);
	});

	it("parses ranges", () => {
		expect(iso("2025.10.08.-2026.01.14.")).toEqual([
			"2025-10-08",
			"2026-01-14",
			"day",
		]);
		expect(iso("2018.06.18-22")).toEqual([
			"2018-06-18",
			"2018-06-22",
			"day",
		]);
		expect(iso("2014. július 21-augusztus 1.")).toEqual([
			"2014-07-21",
			"2014-08-01",
			"day",
		]);
	});

	it("returns null for garbage", () => {
		expect(parseEventDate("elmaradt")).toBeNull();
		expect(parseEventDate("2020.13.40")).toBeNull();
	});
});

describe("parseTimestamp", () => {
	it("reads Google Form timestamps as Budapest time", () => {
		expect(parseTimestamp("1/12/18 17:01")?.toISOString()).toBe(
			"2018-01-12T16:01:00.000Z",
		);
		expect(parseTimestamp("7/16/2023 22:47:43")?.toISOString()).toBe(
			"2023-07-16T20:47:43.000Z",
		);
	});

	it("rejects notes and placeholders", () => {
		expect(parseTimestamp("ok")).toBeNull();
		expect(parseTimestamp("####")).toBeNull();
	});
});

describe("companies", () => {
	it("merges spelling variants and strips date suffixes", () => {
		expect(canonicalCompany("Acceture").company).toBe("Accenture");
		expect(canonicalCompany("Bosch_05.10.").company).toBe("Bosch");
		expect(canonicalCompany("Ericcson").key).toBe("ericsson");
	});

	it("files Skool and STEMsisters programs under Skool with a name hint", () => {
		expect(canonicalCompany("Skool")).toMatchObject({
			company: "Skool",
			nameHint: null,
		});
		expect(canonicalCompany("Skool xmas workshop")).toMatchObject({
			company: "Skool",
			nameHint: "Skool xmas workshop",
		});
		expect(canonicalCompany("STEMsisters 9").company).toBe("Skool");
	});

	it("recognises partners from the event name", () => {
		expect(
			companyFromEventName("Skool LEGO gyárlátogatás", new Map()),
		).toMatchObject({ company: "LEGO" });
	});

	it("treats an empty cell as unknown and infers from the event name", () => {
		expect(canonicalCompany("").company).toBeNull();
		const known = new Map([["bosch", "Bosch"]]);
		expect(
			companyFromEventName("GenAI workshop a Bosch csapatával", known),
		).toMatchObject({ company: "Bosch" });
	});
});

describe("extractRows parent block", () => {
	const header = [
		"Vezetéknév",
		"Utónév",
		"Mobiltelefonszám, amelyen szükség esetén elérhetünk:",
		"E-mail cím:",
		"Szülő/Törvényes képviselő vezetékneve",
		"Szülő/Törvényes képviselő utóneve",
		"Szülő/Törvényes képviselő anyjának neve",
		"Szülő/Törvényes képviselő állandó lakcíme",
		"Kérjük add meg nekünk email címed, ahová a visszaigazolást küldjük",
		"Kérjük, add meg nekünk mobil telefonszámod",
		"Szeretnél értesülni további programjainkról?",
		"",
		"",
	];
	const pad = (cells: string[]) => [
		...cells,
		...Array(13 - cells.length).fill(""),
	];
	const parse = (cells: string[]) =>
		extractRows([header, pad(cells)]).rows[0];

	it("keeps an aligned parent block as is", () => {
		const row = parse([
			"T",
			"A",
			"+36301234567",
			"a@x.hu",
			"Pl",
			"Pa",
			"Pm",
			"1011 Bp. Fő u. 1.",
			"p@x.hu",
			"+36307654321",
			"igen",
		]);
		expect(row).toMatchObject({
			parentLast: "Pl",
			parentEmail: "p@x.hu",
			newsletter: "igen",
		});
	});

	it("realigns a block shifted left of its header, anchored on the parent email", () => {
		const row = parse([
			"T",
			"A",
			"+36301234567",
			"a@x.hu",
			"",
			"Pl",
			"Pa",
			"Pm",
			"1011 Bp. Fő u. 1.",
			"p@x.hu",
			"+36307654321",
			"igen",
		]);
		expect(row).toMatchObject({
			parentLast: "Pl",
			parentFirst: "Pa",
			mothersName: "Pm",
			parentAddr: "1011 Bp. Fő u. 1.",
			parentEmail: "p@x.hu",
			parentPhone: "+36307654321",
			newsletter: "igen",
		});
	});

	it("reads the variant with the email before the mother and swaps child email and phone", () => {
		const row = parse([
			"T",
			"A",
			"a@x.hu",
			"+36301234567",
			"igen",
			"igen",
			"Pl",
			"Pa",
			"p@x.hu",
			"Pm",
			"1011 Bp. Fő u. 1.",
			"+36307654321",
		]);
		expect(row).toMatchObject({
			email: "a@x.hu",
			phone: "+36301234567",
			parentLast: "Pl",
			parentFirst: "Pa",
			parentEmail: "p@x.hu",
			mothersName: "Pm",
			parentAddr: "1011 Bp. Fő u. 1.",
			parentPhone: "+36307654321",
			newsletter: "",
		});
	});

	it("leaves the parent fields empty instead of misfiling consent answers", () => {
		const row = parse([
			"T",
			"A",
			"+36301234567",
			"a@x.hu",
			"igen",
			"Igen, hozzájárulok.",
			"-",
			"Nem",
			"-",
			"-",
			"-",
		]);
		expect(row).toMatchObject({
			parentLast: "",
			parentAddr: "",
			parentEmail: "",
			newsletter: "",
		});
	});
});

describe("extractRows", () => {
	it("maps headers to fields, skipping the title row and empty rows", () => {
		const { rows } = extractRows([
			["1. táblázat"],
			["Időbélyeg", "Vezetéknév", "Utónév", "Melyik évben születtél?"],
			["", "", "", ""],
			["1/1/20 10:00", "Teszt", "Anna", "2010"],
		]);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			rowNo: 4,
			lastName: "Teszt",
			firstName: "Anna",
			birthYear: "2010",
		});
	});
});
