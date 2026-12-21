import { describe, expect, it } from "vitest";
import { dataFileSchema } from "../seed-data-schema";
import { buildLegacyData, fileKind, type LegacyFile } from "./build";

const FORM_HEADER = [
	"Időbélyeg",
	"Foglalkozás neve",
	"Foglalkozás ideje",
	"Cégnév",
	"Vezetéknév",
	"Utónév",
	"Melyik évben születtél?",
	"E-mail cím:",
	"Résztvevő",
];

function sheet(
	name: string,
	rows: string[][],
	header = FORM_HEADER,
): LegacyFile {
	return { name, rows: [header, ...rows] };
}

describe("fileKind", () => {
	it("classifies sheet names", () => {
		expect(fileKind("2014-2017")).toBe("legacy");
		expect(fileKind("2021")).toBe("primary");
		expect(fileKind("2021_v2")).toBe("alt");
		expect(fileKind("2021final")).toBe("final");
		expect(fileKind("Összes lány - biztonsági me (2)")).toBe("summary");
		expect(fileKind("Total girls_filtered")).toBe("summary");
		expect(fileKind("valami más")).toBeNull();
	});
});

describe("buildLegacyData", () => {
	const files: LegacyFile[] = [
		sheet("2021", [
			[
				"3/1/21 10:00",
				"Skool&Bosch",
				"2021.03.06.",
				"Bosch",
				"Teszt",
				"Anna",
				"2010",
				"anna@example.com",
				"",
			],
			[
				"3/2/21 11:00",
				"Skool&Bosch",
				"2021.03.06.",
				"Bosch",
				"TESZT",
				"Anna",
				"",
				"",
				"",
			],
			[
				"3/2/21 12:00",
				"Skool&Bosch",
				"2021.03.06.",
				"Bosch",
				"Minta",
				"Berta",
				"2011",
				"",
				"igen",
			],
			[
				"lemondta",
				"Skool&Bosch",
				"2021.03.06.",
				"Bosch",
				"Példa",
				"Cili",
				"2012",
				"",
				"",
			],
		]),
		sheet("2021_v2", [
			[
				"3/1/21 10:00",
				"Skool&Bosch",
				"2021.03.06.",
				"Bosch",
				"Teszt",
				"Anna",
				"2010",
				"anna@example.com",
				"",
			],
		]),
		sheet("2021final", [
			[
				"",
				"Skool&Bosch",
				"2021.03.06.",
				"Bosch",
				"Teszt",
				"Anna",
				"2010",
				"",
				"",
			],
		]),
		sheet("2014-2017", [
			[
				"",
				"Régi program",
				"2015.7.1",
				"Ericsson",
				"Régi",
				"Dóra",
				"2001",
				"",
				"",
			],
			[
				"",
				"Régi program",
				"2015.7.1",
				"Ericcson",
				"Régi",
				"Emma",
				"2002",
				"",
				"",
			],
		]),
		{
			name: "Total girls_filtered",
			rows: [
				["Tábla", "Vezetéknév", "Utónév", "Melyik évben születtél?"],
				["hírlevél", "Minta", "Berta", "2011"],
			],
		},
	];

	const { data, report } = buildLegacyData(files);

	it("produces data that satisfies the seed schema", () => {
		expect(dataFileSchema.safeParse(data).success).toBe(true);
	});

	it("accounts for every source row", () => {
		expect(report.totals.sourceRows).toBe(report.totals.accountedRows);
		expect(report.totals.sourceRows).toBe(9);
	});

	it("merges one person across sheets, case variants and missing birth year", () => {
		const anna = data.applicants.filter((a) => a.lastName === "Teszt");
		expect(anna).toHaveLength(1);
		expect(anna[0]).toMatchObject({
			birthYear: 2010,
			email: "anna@example.com",
		});
		expect(data.applicants).toHaveLength(5);
		expect(report.totals.applicantsWithoutApplication).toBe(0);
	});

	it("matches raw rows to the final event and keeps one application per person and event", () => {
		const bosch = data.events.filter((e) => e.companyName === "Bosch");
		expect(bosch).toHaveLength(1);
		const apps = data.applications.filter((a) => a.eventId === bosch[0].id);
		expect(apps).toHaveLength(3);
		const anna = data.applicants.find((a) => a.lastName === "Teszt")!;
		expect(apps.find((a) => a.applicantId === anna.id)?.status).toBe(
			"ATTENDED",
		);
	});

	it("derives status from the participation column and manual notes", () => {
		const status = (last: string) => {
			const applicant = data.applicants.find((a) => a.lastName === last)!;
			return data.applications.find(
				(a) => a.applicantId === applicant.id,
			)!.status;
		};
		expect(status("Minta")).toBe("ATTENDED");
		expect(status("Példa")).toBe("CANCELLED");
	});

	it("marks newsletter members and merges spelling variants of companies", () => {
		const berta = data.applicants.find((a) => a.lastName === "Minta")!;
		expect(berta.newsletter).toBe(true);
		const ericsson = data.events.filter(
			(e) => e.companyName === "Ericsson",
		);
		expect(ericsson).toHaveLength(1);
		expect(ericsson[0].description).toContain("pontos dátum nem ismert");
		expect(ericsson[0].tags).toEqual(["archív"]);
	});

	it("is deterministic", () => {
		expect(buildLegacyData(files).data).toEqual(data);
	});

	it("keeps rows with a missing name part under a placeholder", () => {
		const result = buildLegacyData([
			sheet("2022", [
				[
					"1/1/22 10:00",
					"Prog",
					"2022.01.01.",
					"Bosch",
					"",
					"Anna",
					"2010",
					"x@example.com",
					"",
				],
			]),
		]);
		expect(result.data.applicants).toHaveLength(1);
		expect(result.data.applicants[0].lastName).toBe("(ismeretlen)");
	});
});
