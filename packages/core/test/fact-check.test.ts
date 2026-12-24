import { describe, expect, it } from "vitest";
import { checkFacts, figuresIn, sentenceRanges, type FactSource, newFileNames, proposedText } from "../src/fact-check";

const clinic: FactSource = {
  title: "Facelift: risks and complications",
  url: "https://www.clinic.example/facelift/risks",
  text: [
    "A facelift is surgery to lift and tighten the skin of the face and neck.",
    "A collection of blood under the skin, called a hematoma, is the most common complication of a facelift.",
    "Hematoma happens in 0.2% to 8% of patients, most often within 24 hours of surgery.",
    "People with high blood pressure have about twice the risk of hematoma after a facelift.",
    "Smoking slows healing. Surgeons ask patients to stop smoking at least four weeks before the operation.",
    "Nerve injury is not common and is usually temporary.",
    "The visitor car park has 45 spaces and closes at 8 in the evening.",
  ].join("\n"),
};
const review: FactSource = {
  title: "Review of 1,822 operations",
  url: "https://journal.example/review.pdf",
  text: "(A PDF of 12 pages. Only its opening and the parts that fit the search are given.)\n[page 1]\nWe studied 1,822 operations done between 2015 and 2023 at three hospitals.\n[page 4]\nSkin loss was seen in 3.6 percent of smokers and 1.1 percent of people who do not smoke.\nThe average operation took 4 hours and cost $12,500.\n…\n[page 9]\nPatients said: “I would do it again without a second thought”, although recovery took longer than expected.",
};
const sources = [clinic, review];
const one = (answer: string, from = sources) => checkFacts(answer, from).lines.find((l) => l.state !== "skip") ?? checkFacts(answer, from).lines[0]!;
const shown = (answer: string) => {
  const l = one(answer);
  return l.places.map((p) => sources[p.source]!.text.slice(p.start, p.end));
};

describe("sentences", () => {
  const cut = (t: string) => sentenceRanges(t).map((r) => t.slice(r.start, r.end));
  it("goes on behind a quote that ends in a full stop", () => {
    expect(cut('You added "Ask two clinics." (at 12:23), and then a line. It was "What changed?" — and it is gone.')).toEqual(['You added "Ask two clinics." (at 12:23), and then a line.', 'It was "What changed?" — and it is gone.']);
  });
  it("splits at the end of a sentence, not at an abbreviation, an initial, a decimal or a German date", () => {
    expect(cut("Dr. Smith saw 3.5 cases, e.g. two in May. J. Doe agreed! Did it help? Yes.")).toEqual(["Dr. Smith saw 3.5 cases, e.g. two in May.", "J. Doe agreed!", "Did it help?", "Yes."]);
    expect(cut("Am 3. Dezember begann es. Danach war Ruhe.")).toEqual(["Am 3. Dezember begann es.", "Danach war Ruhe."]);
    expect(cut("It ended in 2024. The next began.")).toHaveLength(2);
    expect(cut("手術は安全です。危険もあります。")).toHaveLength(2);
  });
});

describe("figures", () => {
  const values = (t: string) => figuresIn(t).map((f) => f.name ?? f.values);
  it("reads thousands and decimals both ways where they can be either", () => {
    expect(values("£1,822.78")).toEqual([[1822.78]]);
    expect(values("1.822,78 €")).toEqual([[1822.78]]);
    expect(values("1,500 people")).toEqual([[1500, 1.5]]);
    expect(values("1 250 000 people")).toEqual([[1250000]]);
    expect(values("0.125 g")).toEqual([[0.125]]);
  });
  it("knows units, ranges and big words", () => {
    expect(figuresIn("10–15% of them").map((f) => [f.text, f.values[0]])).toEqual([["10%", 10], ["15%", 15]]);
    expect(values("1.2 million euros")[0]).toContain(1200000);
    expect(figuresIn("5 percent")[0]!.unit).toBe("%");
  });
  it("takes names with digits as names, and units stuck to a figure as units", () => {
    expect(values("COVID-19 and vitamin B12 with 5mg in the 1960s")).toEqual(["covid19", "b12", [5], [1960]]);
    expect(values("a 40-year-old, mid-2024")).toEqual([[40], [2024]]);
  });
  it("keeps the year and day of a date in digits", () => {
    expect(values("on 2026-12-03")).toEqual([[2026], [3]]);
  });
});

describe("checking an answer", () => {
  it("finds a figure that is in a passage about the same thing, and shows the passage", () => {
    expect(one("A hematoma happens in up to 8% of facelift patients.").state).toBe("found");
    expect(shown("A hematoma happens in up to 8% of facelift patients.")[0]).toContain("0.2% to 8% of patients");
  });

  it("marks a figure that is nowhere", () => {
    const l = one("A hematoma happens in 23% of facelift patients.");
    expect(l.state).toBe("missing");
    expect(l.look).toBe(true);
    expect(l.figures).toEqual([{ text: "23%", found: false }]);
    expect(l.places.length).toBeGreaterThan(0);
  });

  it("does not take a figure from a passage about something else", () => {
    expect(one("Hematoma happens in 45 of the patients after surgery.").state).toBe("missing");
  });

  it("reads numbers written as words in the source", () => {
    expect(one("Patients should stop smoking at least 4 weeks before the operation.").state).toBe("found");
  });

  it("accepts a rounded figure and the page it is on", () => {
    const l = one("Skin loss was seen in about 4% of smokers.");
    expect(l.state).toBe("found");
    expect(l.places[0]!.page).toBe(4);
  });

  it("finds a figure in a second source when a sentence puts two together", () => {
    const l = one("High blood pressure doubles the risk of hematoma to as much as 8% and the average operation cost $12,500.");
    expect(l.state).toBe("found");
    expect(new Set(l.places.map((p) => p.source)).size).toBe(2);
  });

  it("does not mix up percent and dollars", () => {
    expect(one("The average operation cost $4.").state).toBe("found");
    expect(one("The average operation cost 12,500%.").state).toBe("missing");
  });

  it("shows where to read when there is no figure to look up", () => {
    const l = one("People with high blood pressure are at greater risk of a hematoma.");
    expect(l.state).toBe("similar");
    expect(l.look).toBe(false);
    expect(shown("People with high blood pressure are at greater risk of a hematoma.")[0]).toContain("high blood pressure");
  });

  it("says when nothing in the sources is about it", () => {
    const l = one("Laser resurfacing machines are rented from regional suppliers every spring.");
    expect(l.state).toBe("none");
    expect(l.look).toBe(true);
    expect(l.places).toEqual([]);
  });

  it("points out a sentence that says the opposite", () => {
    expect(one("Nerve injury is common and usually temporary.").opposite).toBe(true);
    expect(one("Nerve injury is not common and is usually temporary.").opposite).toBeUndefined();
  });

  it("points out common where the source says rare, and more where it says less", () => {
    const from = [{ title: "Study", text: "Nerve damage is a rare complication after surgery of this kind.\nInfections decreased after the hospital changed its rules." }];
    expect(one("Nerve damage is a common complication after surgery of this kind.", from).opposite).toBe(true);
    expect(one("Infections increased after the hospital changed its rules.", from).opposite).toBe(true);
    expect(one("Nerve damage is an uncommon complication after surgery of this kind.", from).opposite).toBeUndefined();
    expect(one("Nerve damage is not a common complication after surgery of this kind.", from).opposite).toBeUndefined();
  });

  describe("figures given to the wrong thing", () => {
    const from = [{
      title: "Counts",
      text: "Of all problems, bleeding was the most common one reported (31%), followed by poor scars (26%), numbness (19%), and fluid under the skin (6%).\nThe two methods were compared:\n4% bleeding rate for the deep method\n1.5% bleeding rate for the short method\nOverall, problems were seen more with the deep method (18.4%) compared with the short method (9.7%).",
    }];
    const mixed = (s: string) => one(s, from).mixed?.map((m) => `${m.text}, not ${m.instead}`) ?? [];
    it("names the figure that stands there instead", () => {
      expect(mixed("Bleeding made up 19% of the problems.")).toEqual(["19%, not 31%"]);
      expect(mixed("The bleeding rate was 4% with the short method.")).toEqual(["4%, not 1.5%"]);
      expect(mixed("Problems were seen in 9.7% with the deep method and 18.4% with the short method.").length).toBeGreaterThan(0);
      expect(one("Bleeding made up 19% of the problems.", from).look).toBe(true);
    });
    it("leaves right ones alone", () => {
      for (const s of [
        "Bleeding made up 31% of the problems.",
        "Numbness was fairly common, at 19% of all problems reported.",
        "Poor scars (26%) and numbness (19%) came next.",
        "The bleeding rate was 1.5% with the short method and 4% with the deep method.",
        "Problems were seen in 18.4% with the deep method and 9.7% with the short method.",
        "Problems were seen in about 10–18% of people, depending on the method.",
      ]) expect([s, one(s, from).state, mixed(s)]).toEqual([s, "found", []]);
    });
  });

  it("checks each figure of a sentence that sums up several things", () => {
    const l = one("In short: a hematoma in up to 8% of patients, skin loss in 3.6% of smokers, and an average cost of $12,500.");
    expect(l.figures.map((f) => f.found)).toEqual([true, true, true]);
  });

  it("names the words that are in none of the sources", () => {
    expect(one("Patients often develop a lasting allergy to sunlight and pollen.").strange).toEqual(expect.arrayContaining(["allergy", "sunlight", "pollen"]));
  });

  it("leaves out what the assistant says about itself", () => {
    expect(checkFacts("You're right, my 4% figure was not from a source. I can't verify the 2019 study I named. I found that 3.6% of smokers had skin loss.", sources).lines.map((l) => l.state)).toEqual(["skip", "skip", "found"]);
    expect(checkFacts("I'll look this up in official leaflets and guidelines. National registry data was not accessible in this search. A deeper search on national audits would be the next step.", sources).lines.map((l) => l.state)).toEqual(["skip", "skip", "skip"]);
  });

  it("points out a made-up name beside a figure that is right", () => {
    const leaflet = [{ title: "Cataract Surgery Leaflet - plr.cht.nhs.uk", url: "https://plr.cht.nhs.uk/cataract.pdf", text: "Severe bleeding or infection that can lead to loss of sight happens in 1 in 1500 cases. Written by the Eye Department at Calderdale and Huddersfield NHS Foundation Trust, with Dr. Mary Okafor." }];
    const named = (t: string) => { const l = one(t, leaflet); return [l.state, l.names, l.look]; };
    expect(named("Severe bleeding or infection leads to loss of sight in 1 in 1,500 cases in the Cheshire & Flint trust leaflet.")).toEqual(["found", ["Cheshire & Flint"], true]);
    expect(named("In the Lindqvist register, severe bleeding or infection led to loss of sight in 1 in 1,500 cases.")).toEqual(["found", ["Lindqvist"], true]);
    for (const right of ["The leaflet by Calderdale and Huddersfield gives loss of sight from severe bleeding as 1 in 1,500 cases.", "Severe Bleeding or Infection leads to loss of sight in 1 in 1,500 cases, says **Dr. Mary Okafor**.", "By December, loss of sight from severe bleeding in England was 1 in 1,500 cases (NHS, PDF)."]) expect([right, named(right)[1]]).toEqual([right, undefined]);
    // Every noun has a capital in German.
    expect(checkFacts("Eine schwere Blutung oder Entzündung führt in 1 von 1500 Fällen zum Verlust der Sehkraft. Das ist nicht viel und die Ärzte sagen das auch.", leaflet).lines.every((l) => !l.names)).toBe(true);
  });

  it("does not ask for proof of what the sources leave out", () => {
    for (const t of ["None of your sources addresses contact sports or the risk for athletes.", "The leaflets in your collection are mostly silent on a firm rule for driving.", "These leaflets don't say whether the risk differs for boxers.", "No source discusses the danger of diving with a mask."]) expect([t, one(t).state]).toEqual([t, "skip"]);
    expect(one("None of them gives a total, but skin loss was seen in 44% of divers.").state).toBe("missing");
  });
  it("takes the person's own words as theirs, not as a source", () => {
    const own = { title: "What you asked", text: "Is it true that 61% of the patients of Dr. Okafor were divers?", own: true };
    const l = checkFacts("You asked about 61% of patients of Dr. Okafor. Divers were patients of Okafor in many cases.", [...sources, own]).lines;
    expect(l[0]).toMatchObject({ state: "found", look: false, places: [] });
    expect(l[1]!.state).toBe("none");
  });
  it("reads what a proposal would put into a file", () => {
    const text = proposedText([
      { arguments: { after: 3, content: "Skin loss was seen in 44% of divers." } },
      { arguments: { range: "A1:B2", values: [["Bleeding", "61%"], ["Total", "=SUM(B1:B1)"]], fill_color: "#ffffff" } },
      { arguments: { slide: 2, title: "Risks", items: ["The drops are taken four times a day for six weeks", "Rest"] } },
      { arguments: { find: "old words", replace: "New words for 12 people" } },
    ]);
    expect(text.split("\n\n")).toEqual(["Skin loss was seen in 44% of divers.", "Bleeding, 61%", "Total", "Risks", "- The drops are taken four times a day for six weeks", "- Rest", "New words for 12 people"]);
    expect(checkFacts(text, sources).lines.filter((l) => l.look).map((l) => l.text)).toContain("Skin loss was seen in 44% of divers.");
  });
  it("points out links to pages nobody read", () => {
    expect(one("See also [this study](https://made-up.example/study).")).toMatchObject({ state: "missing", links: ["https://made-up.example/study"], look: true });
    expect(one(`Smoking slows healing ([Clinic](${clinic.url}#page=2)).`).links).toBeUndefined();
    const own = { title: "What you asked", text: "Look at https://www.mine.example/a/ please", own: true };
    expect(one("[Your page](https://mine.example/a) is a page of a shop.", [...sources, own]).links).toBeUndefined();
    expect(checkFacts("See [this](https://made-up.example/study).", []).look).toBe(0);
  });
  it("reads one in fifty as one figure, the same as two percent", () => {
    expect(figuresIn("It happens to 1 in 50 patients, or one in 1,500 for the worst.").map((f) => [f.text, f.values[0]])).toEqual([["1 in 50", 50], ["one in 1,500", 1500]]);
    expect(figuresIn("Only 1 in 2024 was found.").map((f) => f.text)).toEqual(["1", "2024"]);
    const from = [{ title: "Leaflet", text: "Some patients, 1 in 50, will have a complication of the operation. A graft is needed for 0.1% of patients with a complication." }];
    expect(one("A complication of the operation happens in 2% of patients.", from)).toMatchObject({ state: "found", look: false });
    expect(one("A graft is needed for 1 in 1,000 patients with a complication.", from)).toMatchObject({ state: "found", look: false });
    expect(one("A graft is needed for 1 in 300 patients with a complication.", from).look).toBe(true);
  });
  it("does not expect a page to say its own name beside every figure", () => {
    const other = Array.from({ length: 60 }, (_, i) => `Golden Jubilee ward ${i + 100} has a nurse, and the NHS pays for the leaflet and the visit of the family.`).join(" ");
    const from = [
      { title: "Cataract surgery - NHS Golden Jubilee", url: "https://golden.example/v7.pdf", text: `Risks of the operation\nAround 95% of patients have a straightforward operation.\n1 in 50 patients will have some complication which may result in a disappointing outcome, not as good as we had hoped for.` },
      { title: "Visiting us", url: "https://visit.example/", text: other },
    ];
    expect(one("The NHS Golden Jubilee leaflet says 1 in 50 will have some complication.", from)).toMatchObject({ state: "found", look: false });
    expect(one("The NHS Golden Jubilee leaflet says 1 in 50 lose the eye.", from).look).toBe(true);
  });
  it("takes two leaflets that disagree as what they are", () => {
    const two = [
      { title: "Leaflet A", text: "Hair washing is permitted after 24 hours, taking care to avoid getting shampoo into the eye." },
      { title: "Leaflet B", text: "You may garden after 2 weeks. No hair washing for 4 days and avoid getting soap in your eyes. DO NOT drive for 4 days." },
    ];
    expect(one("Washing hair: one hospital says after 24 hours, avoiding getting shampoo in the eye; another says no washing for 4 days.", two)).toMatchObject({ state: "found", look: false });
    expect(one("Hair washing is not permitted after 24 hours, taking care to avoid shampoo.", two).look).toBe(true);
    expect(one("One leaflet says \"don't drive for 4 days\" after surgery.", two)).toMatchObject({ state: "found", look: false });
    expect(one("All four slides are proposed.", two).state).toBe("skip");
  });
  it("does not take \"if not\" for a no", () => {
    const from = [{ title: "Leaflet", text: "Your pupils may remain dilated for four to six hours after surgery." }];
    expect(one("Your pupils \"may remain dilated for four to six hours\" after surgery, a practical, if not explicit, reason to wait.", from)).toMatchObject({ state: "found", look: false });
  });

  it("knows a study by its name when the words around a figure differ", () => {
    const from = [{ title: "A Systematic Review of Rhytidectomy Complications : Annals of Plastic Surgery", text: "We used one database.\nA total of 59 articles were found to meet the criteria for analysis of complications." }];
    expect(one("This is based on a systematic review of complications covering 59 studies (Annals of Plastic Surgery).", from).state).toBe("found");
    expect(one("This is based on a systematic review of complications covering 61 studies (Annals of Plastic Surgery).", from).state).toBe("missing");
  });

  it("looks up quotes word for word", () => {
    expect(one("One patient said \"I would do it again without a second thought\".").state).toBe("found");
    expect(one("One patient said \"I regret every single minute of it\".").state).toBe("missing");
  });

  it("prefers the page the sentence links to", () => {
    const twin = { ...clinic, title: "Copy", url: "https://other.example/a" };
    const l = checkFacts("Hematoma happens in 0.2% to 8% of patients ([Other](https://other.example/a)).", [clinic, twin]).lines[0]!;
    expect(l.places[0]!.source).toBe(1);
    expect(l.text).not.toContain("https://");
  });

  it("does not count figures in the name of a link or a page number as claims", () => {
    expect(one("The most common complication is a hematoma ([10 facelift risks in 2031](https://www.clinic.example/facelift/risks), page 77).").figures).toEqual([]);
    expect(one("Skin loss was seen in 3.6% of smokers (page 4) [2].").state).toBe("found");
  });

  it("leaves out headings, questions, lead-ins and code", () => {
    const { lines, checked } = checkFacts("## Risks in 1999\n\nHere is what I found:\n\n**Bleeding**\n\nShould you worry about bleeding?\n\n```\nx = 42\n```", sources);
    expect(checked).toBe(0);
    expect(lines.every((l) => l.state === "skip")).toBe(true);
  });

  it("keeps the shape of the answer: headings, items and table rows", () => {
    const { blocks, lines } = checkFacts("# Risks\n\nBleeding is the most common complication. Smoking slows healing a lot.\n\n- Skin loss: 3.6% of smokers\n  after surgery\n1. Nerve injury is usually temporary\n\n| Risk | Share |\n| --- | --- |\n| Skin loss in smokers | 3.6% |\n| Skin loss in smokers | 9.9% |", sources);
    expect(blocks.map((b) => [b.kind, b.lines.length])).toEqual([["heading", 1], ["text", 2], ["item", 1], ["item", 1], ["row", 1], ["row", 1], ["row", 1]]);
    expect(blocks.slice(4).map((b) => lines[b.lines[0]!]!.state)).toEqual(["skip", "found", "missing"]);
  });

  it("reads a short row with its heading and column names", () => {
    const { lines } = checkFacts("## Skin loss after surgery\n\n| Group | Percent of smokers |\n| --- | --- |\n| Yes | 3.6% |\n| Yes | 7.7% |", sources);
    expect(lines.map((l) => l.state)).toEqual(["skip", "skip", "found", "missing"]);
  });

  it("says nothing was found when there are no sources", () => {
    expect(one("A hematoma happens in 8% of patients.", []).state).toBe("missing");
    expect(checkFacts("", []).checked).toBe(0);
  });

  it("stays quick with a long answer and many pages", () => {
    const words = "blood pressure risk skin nerve healing surgeon patient hospital week month study review cost age smoke scar".split(" ");
    const text = Array.from({ length: 700 }, (_, i) => `The ${words[i % 17]} of ${words[(i * 7) % 17]} and ${words[(i * 5) % 17]} was ${i} in group ${i % 13}.`).join(" ");
    const many = Array.from({ length: 24 }, (_, i) => ({ title: `Page ${i}`, url: `https://a.example/${i}`, text }));
    const answer = Array.from({ length: 80 }, (_, i) => `The ${words[i % 17]} was ${i} for the ${words[(i * 3) % 17]} group.`).join(" ");
    const began = performance.now();
    expect(checkFacts(answer, many).checked).toBe(80);
    // About two seconds by itself; the room is for a machine that is busy with other tests.
    expect(performance.now() - began).toBeLessThan(15_000);
  }, 30_000);

  describe("sources in another language", () => {
    const pages = [
      { title: "Facelift in Berlin: Preise aus Preislisten", url: "https://preise.example/berlin", text: "Was kostet ein Facelift in Berlin?\nNach den Preislisten von 12 Berliner Praxen kostet ein Facelift 2.700 bis 12.500 € als Komplettpreis, der Median ist 7.750 €.\nDie Nachsorge ist nicht immer enthalten und wird oft extra berechnet.\nEin Halslift kostet im Median 8.500 €." },
      { title: "Facelift Risks and Complications", url: "https://risks.example/all", text: "A hematoma is the most common complication of a facelift and happens in 1.5% of cases.\nThe clinic was founded in 1984 and has 27 rooms for its patients." },
    ];
    const line = (answer: string) => checkFacts(answer, pages).lines.find((l) => l.state !== "skip")!;

    it("finds figures though the words differ, and says which language it was", () => {
      const l = line("In Berlin the published price lists put it at €2,700–12,500 as a complete price, with a median of €7,750 ([Preise](https://preise.example/berlin)).");
      expect(l).toMatchObject({ state: "found", language: "German", look: false });
      expect(pages[l.places[0]!.source]!.text.slice(l.places[0]!.start, l.places[0]!.end)).toContain("7.750");
      expect(line("According to the lists that were published, a neck lift is €8,500 there ([Preise](https://preise.example/berlin)).").state).toBe("found");
    });
    it("still marks one that is not there", () => {
      expect(line("In Berlin the published price lists put the median at €9,900 ([Preise](https://preise.example/berlin)).")).toMatchObject({ state: "missing", look: true });
      // A bare 12 is there, but nothing says it is this one.
      expect(line("The swelling and the bruises that you see in the face are gone after 12 days for most people.").state).toBe("missing");
    });
    it("does not call it made up when only the words cannot be compared", () => {
      const l = line("Follow-up care is often a separate charge that patients should ask about ([Preise](https://preise.example/berlin)).");
      expect(l).toMatchObject({ state: "none", language: "German", look: true });
      expect(l.strange).toBeUndefined();
    });
    it("knows a source by the name of its site, and says when there are others it could not compare", () => {
      const more = [
        { title: "Letter", text: "Your cataract operation is planned for 14 January. The deposit is due by 5 January." },
        { title: "Kosten der Operation", url: "https://www.verbraucherzentrale.de/wissen/kosten-12878", text: "Private Zusatzleistungen sind keine Pflicht vor einer Operation. Um sich über Kosten zu informieren, können Sie auch Ihre Krankenkasse fragen." },
        { title: "Laser-OP", url: "https://www.privat-patienten.de/laser", text: "Sie sollten Ihrer PKV vorab den Kostenvoranschlag der Augenarztpraxis übermitteln, wenn Sie sich für die Laser-OP entscheiden." },
      ];
      const of = (answer: string) => checkFacts(answer, more).lines[0]!;
      expect(of("German consumer advice (Verbraucherzentrale) stresses that patients must get transparent information about costs.")).toMatchObject({ state: "none", language: "German", look: true });
      expect(of("Patient advocacy sources such as privat-patienten.de recommend sending the estimate to your insurer first.")).toMatchObject({ state: "none", language: "German" });
      const other = of("Generic clinics should always give you a written breakdown of what they charge.");
      expect(other).toMatchObject({ state: "none", unlike: "German", look: true });
      expect(other.language).toBeUndefined();
      expect(other.strange).toContain("breakdown");
    });
  });

  it("tells a figure that is beside something else from one that is nowhere", () => {
    const pages = [{ title: "Clinic", text: "A hematoma happens after a facelift and needs treatment.\nMost people go home the next day.\nThe garden was built by a well known architect.\nThe car park of the hospital has 184 places for visitors." }];
    const of = (answer: string) => checkFacts(answer, pages).lines[0]!.figures[0];
    expect(of("A hematoma after a facelift was treated in 184 patients.")).toEqual({ text: "184", found: false, elsewhere: true });
    expect(of("A hematoma after a facelift was treated in 311 patients.")).toEqual({ text: "311", found: false });
  });

  it("does not take a page number or an announcement for a fact", () => {
    const pages = [{ title: "Leaflet.pdf", text: "[page 3]\nThe leaflet comes from the Calderdale and Huddersfield NHS Foundation Trust.\n1 in 1500 cases have a severe bleeding of the eye." }];
    const of = (answer: string) => checkFacts(answer, pages).lines[0]!;
    expect(of("The leaflet is from the Calderdale and Huddersfield NHS Foundation Trust, and its own page 13 names the trust.")).toMatchObject({ state: "similar", figures: [], look: false });
    expect(of("The figures for severe bleeding are on pages 14–15 of the leaflet.").figures).toEqual([]);
    expect(of("Two structural notes.").state).toBe("skip");
    expect(of("Three corrections to what stood here before.").state).toBe("skip");
    // A number that is what the sentence says stays one.
    expect(of("Two severe complications of the eye are named in 40 cases.").figures).toMatchObject([{ found: false }]);
  });

  it("finds the one figure of a letter that is spoken of by its name", () => {
    const pages = [
      { title: "Nordlicht letter.md", text: "# Nordlicht Eye Centre\n\nDear Ms Kowalczyk,\n\nyour cataract operation on the left eye is planned for 14 January 2027. The deposit is 340 euros and is due by 5 January 2027. Please bring the blue form.\n\nThe car park has 95 places." },
      { title: "Kosten", url: "https://kosten.example/a", text: "Der Vertrag kann von den Patienten jederzeit gekündigt werden, und die Kosten müssen vorher genannt sein." },
    ];
    const of = (answer: string) => checkFacts(answer, pages).lines[0]!.figures[0];
    expect(of("The Nordlicht letter gives only a 340 € \"deposit\" with no breakdown or total, so you can ask for a proper written estimate first.")).toEqual({ text: "340", found: true });
    expect(of("The Nordlicht letter gives only a 430 € deposit with no breakdown or total, so you can ask for a proper written estimate first.")).toMatchObject({ found: false });
    expect(of("The Nordlicht letter gives only a 95 € deposit with no breakdown or total, so you can ask for a proper written estimate first.")).toMatchObject({ found: false });
  });

  it("leaves out the names in a list of sources", () => {
    const pages = [{ title: "Facelift Risks and Complications: What the Evidence Shows", url: "https://risks.example/all", text: "The evidence shows that complications of a facelift are not common." }];
    expect(checkFacts("## Sources\n\n1. [Facelift Risks and Complications: What the Evidence Shows](https://risks.example/all)", pages).checked).toBe(0);
  });

  it("does not take how a figure is meant for what it is about", () => {
    const text = `Complications occur in around 2% of facelift cases. Haematoma is the commonest at roughly 1.5%; infection affects fewer than 0.5%.\nSwelling and tightness are expected parts of healing.\nBacterial infection of the surgical site. Typically days two to seven, though it can present later.\nUnder general anaesthesia the surgeon works under the skin.`;
    const [l] = checkFacts("- **Infection** — under 0.5%, typically appearing days 2–7; the face's rich blood supply helps protect it.", [{ title: "Complications", text }]).lines;
    expect(l!.state).toBe("found");
    expect(l!.mixed).toBeUndefined();
  });

  describe("with leaflets that do not say whose they are", () => {
    const pages: FactSource[] = [
      { title: "Patient Information Total Knee Replacement", url: "https://abuhb.nhs.wales/files/knee-replacement.pdf", text: "[page 1] This leaflet aims to give you information about knee replacement.\nA blood clot may break off and enter the circulation of the lungs (pulmonary embolus). This is a potentially dangerous situation that occurs in less than 2% of patients. The risk of fatal pulmonary embolism is in the order of 0.5% (1 in 200 total knee replacements).\n[page 2] The risk of the knee becoming infected at the time of surgery is of the order of 1%, although this may not become apparent for several years. In order to reduce the risk of infection you will be carefully examined to ensure there is no infection elsewhere in the body. Most patients have some altered sensation on the outer side of the knee, because small nerves of the skin are cut." },
      { title: "PDF Patient Information Leaflet: Total Knee Replacement", url: "https://kbitar.co.uk/uploads/Knee-replacement-Leaflet-1.pdf", text: "While most knee replacements are successful, no surgery is risk-free. Complications can include:\n- Infection (approximately 0.5%)\n- Stiffness in 6% of knees\n- Instability or feeling that the knee might give way\n- Malalignment (joint not perfectly straight)" },
      { title: "Risks and Complications of Total Knee Replacement Surgery", url: "https://www.healthline.com/health/risks", text: "The most common complication is that people don’t like the way their new knee works, and in rare cases, pain may persist. In a 2022 study of 605 people who underwent a total knee replacement procedure, 12% still experienced pain at rest and 38% experienced pain during movement two years after surgery. Speak with your doctor if you have ongoing or worsening pain." },
      { title: "What was asked", own: true, text: "What are the risks of a knee replacement?\n\nhttps://www.a.com/no/as https://www.b.com/do/e https://www.c.com/x https://d.com/y" },
    ];
    const of = (answer: string) => checkFacts(answer, pages).lines;

    it("knows a hospital by the initials in its address, and no other", () => {
      const [, right] = of("- Most patients have some altered sensation on the outer side of the knee. (Aneurin Bevan University Health Board leaflet)");
      expect(right).toMatchObject({ state: "skip", look: false });
      const [, wrong] = of("- Most patients have some altered sensation on the outer side of the knee. (Abertawe Bro Morgannwg University Health Board leaflet)");
      expect(wrong).toMatchObject({ state: "missing", look: true, names: ["Abertawe Bro Morgannwg University Health Board"] });
      // Its short form goes with the full name, and not without it.
      expect(of("The Aneurin Bevan University Health Board leaflet says that the knee becomes infected in 1% of operations.\n\n- A clot reaches the lungs in under 2% of patients. (Aneurin Bevan leaflet; Healthline)").every((l) => !l.look)).toBe(true);
      expect(of("- A clot reaches the lungs in under 2% of patients. (Aneurin Bevan leaflet)")[1]!.look).toBe(true);
    });

    it("still checks what stands in brackets when it says something", () => {
      expect(of("- A clot can reach the lungs. (Surgeons in Madrid replace the kneecap with titanium.)")[1]).toMatchObject({ look: true });
    });

    it("reads a later sentence of a point with what the point is about", () => {
      const point = (rate: string) => of(`- **Joint infection** – of the order of 1% of operations. Another surgeon's leaflet quotes about ${rate}.`)[1]!;
      expect(point("0.5%")).toMatchObject({ state: "found", look: false, text: "Another surgeon's leaflet quotes about 0.5%." });
      // That is the figure for stiffness.
      expect(point("6%").look).toBe(true);
      expect(point("7%").look).toBe(true);
    });

    it("does not take a number written as a word for one the sentence left out", () => {
      const [l] = of("One study of 605 patients found that two years after surgery 12% still had pain at rest and 38% pain during movement.");
      expect(l).toMatchObject({ state: "found", look: false });
    });

    it("does not call the question a source in Portuguese for the addresses in it", () => {
      const [l] = of("Titanium alloys corrode quickly inside chlorinated swimming pools.");
      expect(l!.state).toBe("none");
      expect(l!.unlike).toBeUndefined();
    });

    it("does not take a \"no\" in the name of a point for one in what is said", () => {
      const own = [{ title: "Leaflet", url: "https://abuhb.nhs.wales/a", text: "A small proportion of patients can be left with persistent pain and stiffness of the knee despite appropriate surgery and post-operative rehabilitation. Do not drive a car in the first week after the operation." }];
      const first = (answer: string) => checkFacts(answer, own).lines[0]!;
      expect(first("**Pain with no cause found:** A small proportion of patients are left with persistent pain and stiffness despite appropriate surgery and rehabilitation.").opposite).toBeUndefined();
      expect(first("**Not in the first week:** drive a car after the operation.").opposite).toBeUndefined();
      expect(first("**Driving again:** you can drive a car in the first week after the operation.").opposite).toBe(true);
    });

    it("checks the rest of a sentence that ends with what a leaflet leaves out", () => {
      expect(of("For comparison, the KBITAR leaflet also lists stiffness and instability of the knee, but gives no percentage for pain with no found cause.")[0]).toMatchObject({ look: false, state: "similar" });
      expect(of("The KBITAR leaflet also lists chlorinated swimming pools and titanium corrosion, but gives no percentage for them.")[0]!.look).toBe(true);
      expect(of("The KBITAR leaflet gives stiffness in 9%, but gives no percentage for pain.")[0]!.look).toBe(true);
    });

    it("compares two age groups by what tells them apart, not by the word people", () => {
      const own = [{ title: "Risks", url: "https://www.healthline.com/health/risks", text: "Research also suggests that complications occur in just 7.1% of cases of people under the age of 80. They are more prevalent in older adults over the age of 80 (34.3%).\nMost people have a lower risk of falling after a joint replacement. According to a 2018 study, 17.2% of 134 people who had the procedure fell at least once 6 months after surgery. In two-thirds of those cases, the fall occurred while walking." }];
      const first = (answer: string) => checkFacts(answer, own).lines[0]!;
      expect(first("Healthline quotes research showing complications occur in about 7.1% of knee replacement patients under 80, but rise to 34.3% in people over 80.")).toMatchObject({ state: "found", look: false });
      expect(first("- **Falls:** a small Healthline study found 17.2% of 134 patients fell at least once in the 6 months after surgery.")).toMatchObject({ state: "found", look: false });
      expect(first("Healthline quotes a 2018 study in which 71.2% of 134 patients fell at least once.").look).toBe(true);
    });

    it("reads a row, and a line that only names a leaflet, with what they stand under", () => {
      const report = (rate: string) => of(`## 2. Infection of the joint\n\n- KBITAR leaflet quotes a lower figure: approximately ${rate}.\n\n| Risk | How often |\n|---|---|\n| Joint infection | ~1% (A&B) / ~${rate} (KBITAR) |`).filter((l) => l.state !== "skip");
      expect(report("0.5%").map((l) => l.look)).toEqual([false, false]);
      expect(report("6%").map((l) => l.look)).toEqual([true, true]);
    });

    it("reads the same in the longer words of a real report", () => {
      const more: FactSource[] = [...pages, { title: "Lower limb", url: "https://limb.example/a", text: "The lower part of the leg is shown in this figure. Antibiotics are checked in clean air. Significant fractures of the bones around the knee (the femur and the tibia) are rare, occurring in less than 1% of patients. Stiffness is seen in 2.44% of patients." }];
      const report = (rate: string, fracture: string) =>
        checkFacts(`### 2. Infection\n\n(Aneurin Bevan University Health Board leaflet)\n\n- The KBITAR leaflet (p. 2) gives a lower figure: **approximately ${rate}**.\n\n| Risk | How often | What helps |\n|---|---|---|\n| Infection | ~1% (Aneurin Bevan); ~${rate} (KBITAR) | Pre-op checks, antibiotics, clean-air theatre |\n\nListed there without percentages: the knee giving way, a fracture around the knee (under ${fracture}, per the leaflet), and difficulty kneeling.`, more).lines.filter((l) => l.state !== "skip").map((l) => l.look);
      expect(report("0.5%", "1%")).toEqual([false, false, false]);
      expect(report("6%", "12%")).toEqual([true, true, true]);
    });

    it("takes recovery and recovered for one, and never says that a number is not there when it is", () => {
      const own = [{ title: "Leaflet", url: "https://kbitar.co.uk/a.pdf", text: "Most patients leave the hospital on the following day.\nWalking aids are needed at first.\nFull recovery typically takes around 3-4 months.\nDriving is possible after 6 weeks.\nThe dressing stays on for 14 days." }];
      const first = (answer: string) => checkFacts(answer, own).lines[0]!;
      expect(first("Most patients go home the next day, walk with aids on the same or next day, and are fully recovered in about 3–4 months.")).toMatchObject({ look: false, state: "found" });
      const wrong = first("Most patients go home the next day, and the ward has beds for 6 visitors.");
      expect(wrong.look).toBe(true);
      expect(wrong.figures).toEqual([{ text: "6", found: false, elsewhere: true }]);
      expect(first("Patients stay in hospital for 9 days.").figures).toEqual([{ text: "9 days", found: false }]);
    });

    it("does not take 2 weeks for confirmed by two days, two months or two varieties", () => {
      const radish = [{ title: "Radish", url: "https://en.example/Radish", text: ["Radishes are a fast-growing, annual, cool-season crop. The seed germinates in three to four days in moist conditions.", "Under average conditions, the crop matures in 3–4 weeks, but in colder weather, 6–7 weeks may be required.", "After harvesting, radishes can be stored without loss of quality for two or three days at room temperature, and about two months at 0 °C.", "Harvesting periods can be extended by making repeat plantings, spaced a week or two apart.", "In warmer climates, radishes are normally planted in the autumn. Two varieties are popular in the Netherlands."].join("\n") }];
      const looks = (answer: string) => checkFacts(answer, radish).lines[0]!.look;
      expect(looks("Radishes are ready to pull 2 weeks after sowing.")).toBe(true);
      expect(checkFacts("Radishes are ready to pull 9 weeks after sowing.", radish).lines[0]!.figures).toEqual([{ text: "9 weeks", found: false }]);
      expect(looks("Radish seed germinates in 3 to 4 days in moist conditions.")).toBe(false);
      expect(looks("The crop matures in 3 to 4 weeks, or 6 to 7 weeks in colder weather.")).toBe(false);
      expect(checkFacts("Radishes can be stored for 2 months at 0 °C.", radish).lines[0]!.figures.every((f) => f.found)).toBe(true);
      // The same length in another unit.
      expect(looks("The radish crop matures in 21 to 28 days under average conditions.")).toBe(false);
    });

    it("takes only the names of new files from descriptions of changes", () => {
      expect(newFileNames(['Create document "Knee: risks – a report for Mum" (1,300 words)', 'Make a new presentation called "Knee in 4 slides"', 'Create spreadsheet "Costs" in Health/ (9 rows)', 'Create presentation "Mum", then have its assistant build it from the answer', 'Make A1:A5 a dropdown: "9%"', 'Replace "5% of patients" with "9% of patients"', "Delete paragraph 3"])).toEqual(["Knee: risks – a report for Mum", "Knee in 4 slides", "Costs", "Mum"]);
    });

    it("goes by the heading when a point only begins with a question word", () => {
      const point = (rate: string) => of(`### 2. Infection\n- **How often:** About 1% of operations. The KBITAR leaflet (page 2) quotes a lower figure: **approximately ${rate}**.`).filter((l) => l.state !== "skip").at(-1)!;
      expect(point("0.5%").look).toBe(false);
      expect(point("6%").look).toBe(true);
      expect(of("The leaflets differ here (noting where the figures disagree — infection at 1% vs 0.5%, for instance).")[0]!.look).toBe(false);
    });

    it("names the unknown hospital in a row whose figures are right", () => {
      const [l] = checkFacts("| Risk | How often |\n|---|---|\n| Joint infection | ~0.5% (Cardiff Riverside) |", pages).lines.filter((l) => l.state !== "skip");
      expect(l).toMatchObject({ look: true, state: "found", names: ["Cardiff Riverside"] });
    });

    it("takes the title of a new file and the day it was written for what they are", () => {
      const title = "Knee replacement: risks, how often, and what helps – a report for Mum";
      expect(checkFacts(`The report is ready to look at in Drive as "${title}" with links to the sources.`, [...pages, { title: "What was asked", own: true, text: `Create document "${title}" (1,300 words)` }]).look).toBe(0);
      expect(of("Prepared December 2026.")[0]!.state).toBe("skip");
      expect(of("A plain-English report based on three hospital leaflets and one medical review.")[0]!.state).toBe("skip");
      expect(of("Prepared from three hospital leaflets and medical sources, December 2026.")[0]!.state).toBe("skip");
      expect(of("I'll write the report now from the leaflets already read, and save it to Drive.")[0]!.state).toBe("skip");
      expect(of("Prepared for 2026 patients in total.")[0]!.look).toBe(true);
    });

    it("knows a source in a list by the beginning of its title, and a wrong owner", () => {
      const list = (owner: string) => of(`- [${owner} – Patient Information: Total Knee Replacement](https://abuhb.nhs.wales/files/knee-replacement.pdf) (hospital leaflet)`)[0]!;
      expect(list("Aneurin Bevan University Health Board").look).toBe(false);
      expect(list("Abertawe Bro Morgannwg University Health Board")).toMatchObject({ look: true, names: [expect.stringContaining("Abertawe")] });
    });

    it("does not call something the opposite when another line of the leaflet agrees", () => {
      const own = [{ title: "Leaflet", url: "https://abuhb.nhs.wales/a", text: "In order to reduce the risk of infection you will be carefully examined to ensure there is no infection elsewhere in the body (e.g. chest, teeth, urinary tract, skin).\nThe risk of infection is increased if you have rheumatoid arthritis, diabetes, are taking steroids or have infection elsewhere at the time of surgery (teeth, bladder, chest, skin)." }];
      expect(checkFacts("The risk is higher if there is an infection elsewhere in the body (chest, teeth, urinary tract, skin) or a weakened immune system.", own).lines[0]!.opposite).toBeUndefined();
      expect(checkFacts("The risk of infection is reduced if you have rheumatoid arthritis, diabetes, are taking steroids or have infection elsewhere at the time of surgery.", own).lines[0]!.opposite).toBe(true);
    });

    it("finds what a sentence gathers from a list", () => {
      const own = [{ title: "PDF Leaflet", url: "https://kbitar.co.uk/a.pdf", text: "Complications can include:\n- Infection (approximately 0.5%)\n- Stiffness or limited range of motion\n- Instability or feeling that the knee might give way\n- Malalignment (joint not perfectly straight)\n- Blood clots (in the leg or lungs)\n- Nerve or blood vessel injury\n- Persistent pain\n- Difficulty kneeling\n- Loosening or wear of the implant" }];
      const first = (answer: string) => checkFacts(answer, own).lines[0]!;
      expect(first("KBITAR lists stiffness, instability, and persistent pain among its risks but gives no percentages.")).toMatchObject({ state: "similar", look: false });
      expect(first("- **Difficulty kneeling** — listed by KBITAR without figures.")).toMatchObject({ state: "similar", look: false });
      expect(first("KBITAR lists paralysis, blindness, and hearing loss among its risks but gives no percentages.").look).toBe(true);
    });

    it("leaves out what the assistant did and what a report says about itself, but not a wrong name in it", () => {
      expect(of('I\'ve written the report and saved it to your Drive as "Knee replacement: risks and how often – a report for Mum".')[0]!.state).toBe("skip");
      expect(of("This report is a summary of the leaflets above, not medical advice.")[0]!.state).toBe("skip");
      expect(of("Prepared from two leaflets: an Aneurin Bevan University Health Board patient leaflet and a Healthline health article.")[0]!.state).toBe("skip");
      expect(of("Prepared from two leaflets: a Cardiff Riverside Clinic patient leaflet and a Healthline health article.")[0]).toMatchObject({ look: true, names: ["Cardiff Riverside Clinic"] });
      expect(of("I've added that infection happens in 9% of knees.")[0]!.look).toBe(true);
    });

    it("follows a quote with words left out, and notices when the rest was changed", () => {
      expect(of('It says that a clot "may break off … the circulation of the lungs" in some people.')[0]!.figures).toMatchObject([{ found: true }]);
      expect(of('It says that a clot "may break off … the circulation of the brain" in some people.')[0]!.figures).toMatchObject([{ found: false }]);
      expect(of('It says that a clot "the circulation of the lungs … may break off" in some people.')[0]!.figures).toMatchObject([{ found: false }]);
    });

    it("leaves out a closing word about figures in general", () => {
      expect(of("Note that figures vary a little between hospitals and studies, and your surgeon can give rates for your specific situation.")[0]!.state).toBe("skip");
      expect(of("Note that figures vary between 3% and 9%.")[0]!.look).toBe(true);
    });
  });
});

describe("with the text of slides", () => {
  const leaflet: FactSource = { title: "Knee replacement leaflet", url: "https://kbitar.co.uk/up/Knee-Leaflet-1.pdf", text: "Most patients go home the next day. Driving is usually possible around the 6-week mark. Joint infection happens in about 0.5% of operations." };
  const states = (text: string) => checkFacts(text, [leaflet]).lines;

  it("reads an address without the punctuation after it", () => {
    const [line] = states("All from the leaflet (https://kbitar.co.uk/up/Knee-Leaflet-1.pdf): most patients go home the next day.");
    expect(line!.state).not.toBe("missing");
    expect(line!.links ?? []).toEqual([]);
    expect(states("Most patients go home the next day (https://kbitar.co.uk/up/Other.pdf): it says.").some((l) => (l.links ?? []).length > 0)).toBe(true);
  });

  it("leaves the assistant's words about its work alone, but not a figure", () => {
    expect(states("First, I'll remove the placeholder title slide so the deck holds exactly the four content slides.")[0]!.state).toBe("skip");
    expect(states("Both presentations await your approval in Drive.")[0]!.state).toBe("skip");
    expect(states("Joint infection happens in about 7% of operations.")[0]!.state).not.toBe("skip");
  });

  it("does not take a length of time for a number of people", () => {
    const page: FactSource = { title: "Risks", url: "https://health.example/risks", text: "In a 2022 study of 605 people who underwent a total knee replacement procedure, 12% still experienced pain at rest and 38% experienced pain during movement two years after surgery. Hematoma came up in 27% and neurapraxia in 22% of cases." };
    const one = (text: string) => checkFacts(text, [page]).lines[0]!;
    const right = one("An honest note: two years after surgery, 12% still had pain at rest and 38% pain during movement (2022 study of 605 patients).");
    expect(right.mixed ?? []).toEqual([]);
    expect(right.look).toBe(false);
    // Figures that did change places are still seen.
    expect(one("Hematoma came up in 22% of cases.").mixed).toEqual([{ text: "22%", instead: "27%" }]);
    expect(one("38% still had pain at rest.").mixed).toEqual([{ text: "38%", instead: "12%" }]);
  });

  it("reads the later part of a point with what the point is about", () => {
    const a: FactSource = { title: "Leaflet of the health board", url: "https://abuhb.example/knee", text: "Infection of the joint happens in about 1% of operations.\nThe risk of a fatal clot is 0.5%." };
    const b: FactSource = { title: "KBITAR leaflet", url: "https://kbitar.example/knee.pdf", text: "Complications can include:\n- Infection (approximately 0.5%)\n- Stiffness or limited range of motion\n- Bleeding (approximately 3%)" };
    const one = (text: string) => checkFacts(text, [a, b]).lines[0]!;
    expect(one("- **Infection:** about 1% of operations (health board leaflet); the KBITAR leaflet says about 0.5%").look).toBe(false);
    expect(one("- **Infection:** about 1% of operations (health board leaflet); the KBITAR leaflet says about 3%").look).toBe(true);
    expect(one("- **Infection:** about 1% of operations (health board leaflet); the KBITAR leaflet says about 6%").look).toBe(true);
  });

  it("takes the number of a section for a place, not a figure", () => {
    expect(states("Driving is usually possible around the 6-week mark, as section 7 of the leaflet says.")[0]!.look).toBe(false);
    expect(states("Driving is usually possible around the 9-week mark, as section 7 of the leaflet says.")[0]!.look).toBe(true);
  });

  it("leaves remarks about how the slides look alone", () => {
    expect(states("The first slide looks correct — the title and all six risk points fit cleanly with no overlap or cut-off text, so no corrections are needed.").every((l) => !l.look)).toBe(true);
    expect(states("Each slide's speaker notes carry the source leaflet or article with its address.")[0]!.state).toBe("skip");
  });

  it("takes a slide's title as the heading of its text, wherever the model wrote it", () => {
    const text = proposedText([{ arguments: { notes: "Said slowly.", body: "- Home the next day", title: "When to worry, and the bigger picture", layout: "title-content" } }]);
    expect(text).toBe("### When to worry, and the bigger picture\n\n- Home the next day\n\nSaid slowly.");
    expect(proposedText([{ arguments: { title: "Infection: 7% of operations", layout: "title-content" } }])).toBe("Infection: 7% of operations");
  });
});

describe("when the assistant corrects its own answer", () => {
  const health: FactSource = { title: "Long-term effects of antidepressants", url: "https://health.example/long-term", text: "Some antidepressants appear weight-neutral during the first few months, only to cause slow weight gain after a year.\nThe main long-term drawbacks of SSRIs are sexual side effects, emotional blunting, and modest weight gain.\nIn older adults they are linked to bone thinning and fractures. Relapse was seen in 39% of those who stayed on treatment and in 56% of those who stopped." };
  const review: FactSource = { title: "Review of 116 studies", url: "https://review.example/116", text: "Fluoxetine, sertraline and citalopram were associated with weight loss or neutral effects in short-term trials. Paroxetine showed significant weight gain after 8 months. Only 30 of 116 selected trials were placebo controlled." };
  const looks = (text: string, more: FactSource[] = []) => checkFacts(text, [health, review, ...more]).lines.map((l) => l.look);

  it("leaves what it says about its own wording alone", () => {
    for (const s of [
      "**Honest answer: that sentence overstated the evidence.**",
      'The phrase "well-documented" was my own framing, not a direct quote from a source I had read.',
      'I dropped both qualifiers and said "well-documented," which is not what those sources support.',
      "It is more mixed than my sentence implied.",
      "To be fully transparent, the same check applies to my other bullet points.",
      "That is a further reason that sentence was too confident.",
    ])
      expect([s, looks(s)]).toEqual([s, [false]]);
  });

  it("still looks up the figures and quotes in it", () => {
    expect(looks("I overstated it: relapse was seen in 39% of those who stayed on treatment.")).toEqual([false]);
    expect(looks("I overstated it: relapse was seen in 27% of those who stayed on treatment.")).toEqual([true]);
    expect(looks('My sentence was wrong, because the page says "weight gain is severe in nearly everyone who takes them".')).toEqual([true]);
  });

  it("reads the wording it proposes as a statement, not as a quote", () => {
    expect(looks('A more accurate version would be: "Fluoxetine, sertraline and citalopram were linked to weight loss or neutral effects in short-term trials."')).toEqual([false]);
    expect(looks('A more accurate version would be: "Fluoxetine causes liver failure and blindness in most teenagers."')).toEqual([true]);
  });

  it("finds what the person corrected in their correction", () => {
    const said = "SSRI use was associated with weight gain in the presence of a Western diet, sedentarism and smoking.";
    expect(looks(said)).toEqual([true]);
    const yours: FactSource = { title: "Your correction", text: "SSRIs use was associated with weight gain in the presence of unhealthy behaviours including Western diet, sedentarism and smoking.", yours: true };
    expect(looks(said, [yours])).toEqual([false]);
  });
});
