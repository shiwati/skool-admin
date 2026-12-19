# Adatbázis

- PostgreSQL, Prisma 7. A `db` singleton: `src/lib/db.ts` (`@prisma/adapter-pg` pool, dev hot reload alatt újrahasznosítva).
- Két kapcsolati URL: a `DATABASE_URL` a **direkt** (pooler nélküli) kapcsolat, ezt használja a Prisma CLI (`prisma.config.ts`: migrációk, Studio) és a seed; a `DATABASE_URL_POOLED` (opcionális) a **poololt** kapcsolat, ezt kapja futásidőben a `db`. Ha a poololt nincs megadva, a `db` is a `DATABASE_URL`-t használja. Prisma 7-ben nincs `directUrl`: a sémában nincs URL, a CLI a configból, az app az adapterből veszi.
- Generátor: `prisma-client-js` (a `@next-auth/prisma-adapter` miatt). A Prisma CLI konfigja: `prisma.config.ts`.
- `pino`, `pino-pretty` és a Prisma csomagok a `next.config.ts` `serverExternalPackages` listájában vannak.

## Migrációk

- Új migráció: `npm run db:migrate -- --name leiras` → **commitold** a `prisma/migrations/` tartalmát.
- Alkalmazás (deploy/CI): `npm run db:deploy`. Prodban soha `db push` vagy `migrate dev`.
- **Éles migráció a Vercel buildben fut**: a `vercel.json` build parancsa az `npm run vercel-build` (`prisma generate` → `next build` → `prisma migrate deploy`, de az utolsó lépés **csak `VERCEL_ENV=production`** esetén; preview build nem migrál). A migráció a `DATABASE_URL`-t (direkt kapcsolat) használja, a sikeres build után, a deployment élesítése előtt fut. Sikertelen build → nincs migráció; sikertelen migráció → a deployment elbukik, a régi marad élesben, de a félbemaradt migrációt kézzel kell rendbe tenni (`prisma migrate resolve`), addig minden további `migrate deploy` megáll.
- **Csak a `main` buildel automatikusan**: a `vercel.json` `ignoreCommand`-ja (`[ "$VERCEL_GIT_COMMIT_REF" != "main" ]`) minden más branch pusht kihagy, azokat csak kézzel lehet deployolni. Kézi production deploy (pl. `vercel deploy --prod` másik branchről) is `VERCEL_ENV=production`, tehát **az is migrálja az éles DB-t**: prodra csak `main`-ről deployolj.
- **Function régió = DB régió**: a `vercel.json` `regions: ["fra1"]` (Frankfurt) beállítása a Vercel functionöket a Neon adatbázis mellé teszi. Egy oldalbetöltés több egymás utáni lekérdezést futtat, így régiók között minden kör plusz késleltetést jelent; ha a DB régiója változik, ezt is át kell állítani. Hobby csomagon csak egy régió adható meg.
- **PR-ellenőrzés** (`.github/workflows/migrations.yml`, PR `main`-re vagy `develop`-ra): üres PostgreSQL 18-on lefuttatja az összes migrációt (`prisma migrate deploy`), majd elbukik, ha a `schema.prisma` eltér a migrált adatbázistól (`prisma migrate diff --exit-code`: sémaváltozás migráció nélkül). Lokálisan ugyanez: `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`.
- **A migráció legyen visszafelé kompatibilis** a jelenleg élesben futó kóddal (expand/contract): rövid ideig a régi kód fut az új sémán, és a Vercel Instant Rollback a sémát nem állítja vissza. Oszlop törlése/átnevezése két külön deployban: előbb a kód ne használja, aztán a migráció törölje.
- `20261028212000_auth_infrastructure`: NextAuth táblák.
- `20261119171300_domain_models`: `applicant`, `application`, `event`, `history`, `application_status` enum.
- `20261119172536_applicants_soft_delete`: `applicant.deleted_at` / `deleted_by` (GDPR-törlés, lásd lent).
- `20261119184343_applicant_duplicates_and_source_key`: `applicant.duplicate_key` / `duplicate_flag` (sync-duplikátumok), `application.source_key`; az `application` egyedi kulcsa `(event_id, applicant_id)` helyett `(event_id, source_key)`.
- `20261119205135_duplicate_dismissals`: `duplicate_dismissal` tábla („nem duplikáció” döntések jelentkezőpáronként, rendezett `applicant_a_id < applicant_b_id`, kaszkád törléssel).
- `20261122134323_accent_insensitive_search`: `unaccent` bővítmény, ékezet nélküli keresőoszlopok (`applicant.search_text`, `hometown_search`; `event.name_search`, `location_search`, `company_search`, `instructor_search`) és a triggereik; a `feedback.search_text`-et a saját triggere hajtogatja. Lásd „Keresés”.
- A Prisma 7 a `migrate dev` után **nem** generál klienst automatikusan: futtasd az `npx prisma generate`-et (vagy az `npm run typecheck`-et).

## Lokális mintaadat (seed)

Cél: fejlesztéshez legyen alapadat a **lokális** adatbázisban, ami az éles adatbázist soha nem érintheti. A seed **nem** az éles adatbetöltés: azt később maga az app végzi majd Google Sheetből (lásd lent).

- Parancsok: `npm run db:seed` (upsert, újrafuttatható) · `npm run db:seed:reset` (törli az `application`/`applicant`/`event` sorokat, majd újratölti). A `dev:all` is futtatja a `db:seed`-et.
- Forrás: `prisma/seed-data/local.json`, ha létezik (**gitignore**, ide jöhet valódi adat), különben a commitolt, kitalált `prisma/seed-data/sample.json`.
- **Dashboard-demóadat** (`src/lib/seed-demo-data.ts`): kitalált, determinisztikus adat (~40 program, 260 jelentkező, ~1300 jelentkezés, `demo_…` id-kkel), hogy az Áttekintés minden kártyája tesztelhető legyen: előző év januárjától a futtatás utáni 3 hónapig havonta 1–2 program, 0,5×–3,2× túljelentkezés, ismétlődő jelentkezők, hiányzó születési év/település, eltérő írásmódú település. A dátumok a futtatás idejéhez igazodnak. A `sample.json` mellé mindig betöltődik; a `local.json` mellé csak `npm run db:seed:demo` (`--demo`) esetén. Eltávolítás: `npm run db:seed:reset` (local.json esetén utána demó nélkül tölt vissza).
- Formátum: `events[]`, `applicants[]`, `applications[]`, explicit szöveges id-kkel, amikre egymásra hivatkoznak (pl. `seed_event_1`). Validáció és hivatkozás-ellenőrzés: `src/lib/seed-data-schema.ts` (Zod).
- Védelem (`src/lib/seed-guard.ts`): a seed megtagad minden futást, ha `NODE_ENV=production`, vagy a `DATABASE_URL` hosztja nem `localhost` / `127.0.0.1` / `::1`, vagy az URL érvénytelen. Nem része a `db:deploy`-nak, a buildnek, a CI-nak.
- A seed csak a `DATABASE_URL`-t igényli, nem az app teljes env-jét.
- Figyelem: a `dev:all` minden indításkor visszaírja a seedelt sorokat a fájl szerinti állapotra (upsert), tehát a lokális kézi módosításukat felülírja.

## Régi adatok betöltése (egyszeri migráció)

A korábbi évek (2014–2026) Google Sheet exportjából (CSV-k a gitignore-olt `temp/migration-source` mappában) készül az éles kezdőadat. **Személyes (kiskorúakra vonatkozó) adat: a CSV-k és a kimenet sosem kerülhet gitbe.**

1. `npm run legacy:convert` — a CSV-ket `src/lib/legacy-import/` értelmezi, `dataFileSchema`-val validálja, és a `temp/legacy-out/` mappába írja a `legacy.json`-t (személyes adat!) és a `report.json`-t (csak számok és sorhivatkozások). Hibával áll le, ha egy forrássor nem számolható el.
2. `npm run legacy:load` — **szárazon fut**, csak összesít. Írás: `-- --apply`; nem lokális adatbázisra emellett `--confirm-host=<hoszt>` kell. Nem üres `Event`/`Applicant`/`Application` táblára `--wipe-existing` nélkül megtagadja a futást; a törlés ekkor a visszajelzéseket, riportokat, előzményeket, duplikáció-elvetéseket is érinti, a `User`/`Account`/`Session` megmarad. Egyetlen tranzakció, a végén darabszám-ellenőrzés, eltérésnél visszagörgeti. Éles betöltés előtt készíts adatbázis-mentést.

Szabályok (részletek: [gaps-and-decisions.md](gaps-and-decisions.md)):

- **Forrás**: évenkénti űrlapválasz-lapok (`2018`…`2026`, `2014-2017`); a `…final` lapok a megtartott programok pontos dátumával és résztvevőivel; a `_v2` lapok másolatok (összevonódnak); az „Összes lány” / „Total girls” lapok csak a hírlevél-tagságot adják (és ellenőrzésként szolgálnak).
- **Személy** = normalizált név (kis/nagybetű, ékezet nélkül) + születési év; az e-mail nem azonosít (testvérek osztoznak rajta). Hiányos adat is bekerül: hiányzó névrész `(ismeretlen)`.
- **Esemény** = év + cég + dátum (a cégnév-változatok egyesítve); a `…final` lapok programjaihoz társulnak a nyers sorok. Az események `archív` címkét kapnak, a pontatlan dátumúak leírása jelzi ezt.
- **Státusz**: `…final` lap → `ATTENDED`; 2014–2017 lap → `ATTENDED`; űrlaplapokon a „Résztvevő” oszlop, a kézi megjegyzések (lemondta, betelt…) szerint `CANCELLED`/`WAITLISTED`/`REJECTED`, egyébként `APPLIED`. A „Státusz” oszlop (volt-e már Skoolban) → `pastParticipationSkool`, nem a jelentkezés státusza.
- A hírlevél-lap tagjai (és az űrlapon feliratkozók) `newsletter = true`. A duplikáció-jelölés (`duplicateKey`/`duplicateFlag`) a betöltő számolja ki egyben.
- **Elcsúszott oszlopok**: egyes lapokon (2026, kisebb részben 2018–2024) több eltérő űrlap sorai állnak egy fejléc alatt, ezért a szülői blokk sorról sorra máshol van. Ha a szülői cellák tartalma nem illik a mezőjébe, a szülő e-mail-címe a horgony, és a szomszédos cellákból olvassuk ki a nevet, anyja nevét, lakcímet, telefont (`realignParentBlock`, `columns.ts`). Ha nincs szülői e-mail, csak a mezőjébe illő cella marad meg; rossz helyre sosem kerül adat. A gyermek felcserélt e-mail/telefon oszlopát is javítja.
- Cég nélküli program: a 2014–2017 lapon a névvel rendelkező, cég nélküli program a Skool saját programja; a program nevében szereplő „LEGO” cégnek számít.
- Azonosítók determinisztikusak (`lg_…`), ugyanabból a forrásból ugyanazt az adatot adják.

## Sheet-import (tervezett)

Az éles adatot az app tölti majd be Google Sheetből, bejelentkezett adminként. A seed adatfájl-formátuma (`dataFileSchema`) úgy készült, hogy az import ugyanebbe a formába konvertálhasson és ugyanazt a validációt használja. Nyitott: a Sheet sorainak nincs id-ja, a jelentkezőnek nincs természetes egyedi kulcsa, ezt az import tervezésekor kell eldönteni ([gaps-and-decisions.md](gaps-and-decisions.md)).

## Lokális környezet

`npm run services:up` indítja a Postgrest (:5432) és a pgAdmint (:5050) Docker Compose-szal; a pgAdmin szerverlistája: `docker/pgadmin/servers.json`.

## Keresés (kis- és nagybetű, ékezet nélkül)

- A lista-szűrők szövegét (jelentkező: keresés, „Település”; program: keresés, „Helyszín / partner”, „Cég”, „Oktató”; visszajelzés: keresés) **hajtogatott oszlopokon** keressük: `lower(unaccent(…))`. A Prisma a `where`-ben nem tud SQL-függvényt hívni, ezért ezek valódi oszlopok.
- Az oszlopokat **`BEFORE INSERT OR UPDATE` triggerek** töltik (`applicant_search_columns`, `event_search_columns`, `feedback_search_text`), így minden írás után azonnal kereshető a rekord (import, szerkesztés, összevonás, anonimizálás, seed, kézi SQL). Az app soha nem írja őket. A jelentkező `search_text`-je a keresztnév, a vezetéknév és az e-mail újsorral összefűzve, hogy egy szó ne illeszkedjen két mező határán.
- A begépelt szöveget ugyanazzal a függvénnyel hajtogatjuk, az adatbázisban: `foldSearch` (`src/lib/api/query.ts`), egy kérésben egyszer. Szándékosan nem JS-ben: a `normalize("NFD")` például a `ł`, `ø`, `ß` betűt nem bontja, az `unaccent` igen.
- **A triggerek és függvények nincsenek a `schema.prisma`-ban**, a `migrate diff` nem látja őket. Ha egy migráció újraépíti ezeket a táblákat, a triggereket is újra létre kell hozni. Az E2E szűrőtesztek (`e2e/writes/filters.spec.ts`) azonnal elbuknak, ha hiányoznak.
- A teljes sort visszaadó lekérdezések az `omit: APPLICANT_SEARCH_OMIT` / `EVENT_SEARCH_OMIT` (`src/lib/search-columns.ts`) beállítással kihagyják a keresőoszlopokat, így azok nem kerülnek API-válaszba és propba. Új lista- vagy részlet-lekérdezésnél is így tegyél.
- Az éles adatbázis **Neon**; az `unaccent` a támogatott bővítményei között van, a migráció (`CREATE EXTENSION IF NOT EXISTS unaccent`) az adatbázis tulajdonosi szerepkörével létrehozhatja. Más szolgáltatóra költözéskor ezt ellenőrizni kell.

## Jelentkező törlése (GDPR, anonimizálás)

Jelentkezőt fizikailag nem törlünk. A törlés (`anonymizeApplicants`, `src/lib/applicants/anonymize.ts`) egy tranzakcióban fut:

- A név „Törölt” / „jelentkező” lesz; az e-mail, a telefon, az iskola és minden szülői mező `null`, a hírlevél `false`. A `duplicateKey` (normalizált név + e-mail, tehát személyes adat) `null` lesz, a `duplicateFlag` `false`; a vele azonos kulcsú, megmaradt jelentkezők jelölése újraszámolódik. A születési év és a település megmarad (statisztikához).
- A `deletedAt` / `deletedById` rögzíti, mikor és ki törölte. Visszaállítás nincs.
- A jelentkezések (program, státusz, dátumok) megmaradnak, a szabad szöveges válaszaik törlődnek.
- A `history` sorokból (`table_name` = `applicant` vagy `application`, `record_id` = az érintett id) kikerülnek a régi és új értékek, egy új sor (`field_name` = `deletedAt`) pedig rögzíti a törlést.

Minden **személyeket listázó/mutató** lekérdezésnek `deletedAt: null`-ra kell szűrnie (a `GET /api/applicants` ezt teszi). **Kivétel: a statisztikák** (dashboard, riport résztvevőszám, visszajelzések kitöltési aránya) az anonimizált jelentkezők jelentkezéseit is számolják — az anonimizálás épp ezért van.

**Duplikátum-összevonás ≠ GDPR-törlés:** összevonáskor a beolvasztott jelentkező jelentkezései és History sorai a megtartott jelentkezőhöz kerülnek, a rekordja **véglegesen törlődik** (ugyanaz a személy, egynek kell látszania mindenhol). Az újraimportálást az `Application.sourceKey` akadályozza meg, ami a jelentkezéssel együtt költözik. Lokálisan: a `db:seed` upsertje egy törölt mintajelentkezőnek visszaírja a személyes adatait, de a `deletedAt`-et nem nullázza, így a jelentkező rejtve marad. Teljes visszaállításhoz használd a `db:seed:reset`-et.

## History

A `History` tábla mezőszintű változásnapló (`tableName`, `fieldName`, `recordId`, régi/új érték, ki változtatta). Konvenció: a `tableName` az adatbázistábla neve (`@@map`, pl. `applicant`), a `fieldName` a Prisma-mezőnév, az érték szövegként (szám és logikai is, pl. `"2010"`, `"true"`). Írás és szűrés közösen: `src/lib/history/write.ts` (`APPLICANT_TABLE`, `APPLICATION_TABLE`, `EVENT_TABLE`, `historyRow(s)`, `applicantHistoryWhere` – a jelentkező és a jelentkezései sorai, ezt használja a változásnapló és a GDPR-törlés is).

Írói:

- **GDPR-törlés** (`anonymize.ts`): kitisztítja a jelentkező és jelentkezései régi/új értékeit, és egy `deletedAt` sort ír.
- **Duplikátum-összevonás** (`merged_from`) és **-elvetés** (`duplicate_dismissed`).
- **Program szerkesztése** (`PATCH /api/events/[id]`): `tableName: "event"`, mezőnként egy sor; dátum ISO, lista JSON.
- **Jelentkező szerkesztése** (`updateApplicant`, `src/lib/applicants/update.ts`): minden ténylegesen megváltozott mezőhöz egy sor, a mentéssel azonos tranzakcióban. Mivel `tableName: "applicant"`, a GDPR-törlés ezeket is kitisztítja.

Általános írási logika (pl. Prisma extension) még nincs; ha még több író lesz, érdemes központosítani. Az `updatedBy` mezők ugyanezt a célt szolgálják rekordszinten.

Olvasói: a jelentkező adatlap (legfrissebb 5) és a `/history/[id]` oldal (legfeljebb 200).
