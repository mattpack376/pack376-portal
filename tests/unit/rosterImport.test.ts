/*
 * The Training & Registration roster upload (src/lib/rosterImport.ts).
 * Made-up names only: this repo is public.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCsv } from "@/lib/csvParse";
import { nameTokens, parseRosterDate, parseRosterGrid, planRosterUpdate } from "@/lib/rosterImport";

// The shape of the real sheet: section rows, blank rows, a second header-ish row.
const CSV = `Reg Expiration,Last Name,First Name,Gender,Grade,ID Number,YPT Expiration,Primary Email,Phone Number
Adult Leaders,3,,,,,,,
,,,,,,,,
03/31/2027,Doe,Jordan,M,--,111,3/19/2027,jordan@example.com,(555)555-0100
09/30/2027,Rivera,Ana Maria,F,--,222,N/A,ana@example.com,(555)555-0101
12/31/2027,Kent,Lee Allen,M,--,333,8/11/2027,lee@example.com,(555)555-0102
,,,,,,,,
Active Scouts,4,,,,,,Parent/Guardian Email:,Parent Phone #
,,,,,,,,
12/31/2026,Doe,Sam,F,4th Grade (Webelos),444,,jordan@example.com,(555)555-0100
2/28/2027,Park-Lane,Claire ,F,2nd Grade (Wolf),555,,p@example.com,(555)555-0103
3/31/2027,Avery,Quinn,M,3rd Grade (Bear),666,,q@example.com,(555)555-0104
13/40/2027,Nobody,Zed,M,Kindergarten (Lion),777,,z@example.com,(555)555-0105
`;

function rows() {
  const parsed = parseCsv(CSV);
  assert.ok(parsed.ok);
  return parseRosterGrid(parsed.rows);
}

describe("parseRosterDate", () => {
  it("reads US dates with or without leading zeros, and ISO", () => {
    assert.equal(parseRosterDate("01/31/2027"), "2027-01-31");
    assert.equal(parseRosterDate("1/5/2027"), "2027-01-05");
    assert.equal(parseRosterDate("2027-02-28"), "2027-02-28");
  });
  it("refuses impossible days", () => {
    assert.equal(parseRosterDate("2/30/2027"), null);
    assert.equal(parseRosterDate("N/A"), null);
  });
});

describe("parseRosterGrid", () => {
  it("skips section and blank rows and tells adults from scouts by Grade", () => {
    const { rows: people, problems } = rows();
    assert.equal(people.length, 7);
    assert.deepEqual(
      people.map((p) => p.kind),
      ["leader", "leader", "leader", "scout", "scout", "scout", "scout"],
    );
    assert.equal(people[0].yptExpiresOn, "2027-03-19");
    assert.equal(people[1].yptExpiresOn, null); // N/A
    assert.equal(people[3].yptExpiresOn, null); // scouts never get one
    assert.equal(problems.length, 1);
    assert.match(problems[0], /Zed Nobody/);
  });
  it("says so when the header row is missing", () => {
    const { rows: people, problems } = parseRosterGrid([["a", "b"], ["1", "2"]]);
    assert.equal(people.length, 0);
    assert.match(problems[0], /doesn't look like the roster/);
  });
});

describe("nameTokens", () => {
  it("drops accents, case and punctuation and splits hyphens", () => {
    assert.deepEqual(nameTokens(" José  Park-Lane "), ["jose", "park", "lane"]);
  });
});

describe("planRosterUpdate", () => {
  const portal = {
    scouts: [
      { id: "s1", firstName: "Sam", lastName: "Doe", scouterId: null, registrationExpiresOn: "2026-12-31" },
      { id: "s2", firstName: "Claire", lastName: "Park Lane", scouterId: null, registrationExpiresOn: null },
      // First and last swapped on the roster: matched by ID number.
      { id: "s3", firstName: "Q", lastName: "Avery", scouterId: "666", registrationExpiresOn: null },
      { id: "s4", firstName: "Not", lastName: "Listed", scouterId: null, registrationExpiresOn: null },
    ],
    leaders: [
      { id: "l1", name: "Jordan Doe", email: null, yptCompletedOn: null, registrationExpiresOn: null },
      { id: "l2", name: "Ana Rivera", email: "ANA@example.com", yptCompletedOn: "2025-01-01", registrationExpiresOn: null },
      { id: "l3", name: "Allen Kent", email: null, yptCompletedOn: null, registrationExpiresOn: null },
    ],
    activeScoutIds: new Set(["s1", "s2", "s3", "s4"]),
    activeLeaderIds: new Set(["l1", "l2", "l3"]),
  };
  const plan = planRosterUpdate(rows().rows, portal);
  const byName = (first: string) => plan.matches.find((m) => m.row.firstName.trim() === first)!;

  it("matches leaders by email, full name, or a shared first-name word", () => {
    assert.equal(byName("Jordan").match?.id, "l1");
    assert.equal(byName("Ana Maria").match?.how, "email");
    assert.equal(byName("Lee Allen").match?.id, "l3");
  });

  it("works out the Youth Protection completion date from the expiration", () => {
    assert.deepEqual(byName("Jordan").changes, [
      { field: "registration", from: null, to: "2027-03-31" },
      { field: "ypt", from: null, to: "2025-03-19" },
    ]);
  });

  it("never clears a date the file leaves blank", () => {
    // Ana's YPT is N/A on the roster: her portal date stays.
    assert.deepEqual(byName("Ana Maria").changes, [{ field: "registration", from: null, to: "2027-09-30" }]);
  });

  it("matches scouts by name (hyphens and stray spaces ignored) and ID number", () => {
    assert.equal(byName("Claire").match?.id, "s2");
    assert.equal(byName("Quinn").match?.how, "id");
    // Already the same date: matched, nothing to change.
    assert.equal(byName("Sam").match?.id, "s1");
    assert.deepEqual(byName("Sam").changes, []);
  });

  it("doesn't let a scout row match a leader of the same family", () => {
    assert.equal(byName("Sam").match?.id.startsWith("s"), true);
  });

  it("lists unmatched rows and active people missing from the roster", () => {
    assert.equal(byName("Zed").match, null);
    assert.deepEqual(plan.missingScouts, ["Not Listed"]);
    assert.deepEqual(plan.missingLeaders, []);
  });
});
