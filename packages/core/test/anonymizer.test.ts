import { describe, expect, it } from "vitest";
import { Cover, HIDDEN_KINDS, HIDDEN_LABEL, anonymizerOn, cleanHidden, findInBlocks, findPrivate, guessKind, onlyIn, type HiddenKind, type HiddenWord, type LookBlock } from "../src";

let n = 0;
const w = (text: string, kind: HiddenKind = "person", num = ++n): HiddenWord => ({ id: `w${num}`, text, kind, n: num });
const MARIA = w("Maria van Dyke", "person", 1);
const ACME = w("Acme GmbH", "company", 1);
const PHONE = w("+49 170 1234567", "phone", 1);
const MAIL = w("maria.vandyke@acme.example", "email", 1);
const both = (words: HiddenWord[], text: string) => {
  const c = new Cover(words);
  const out = c.cover(text);
  expect(c.uncover(out)).toBe(text);
  return out;
};

describe("hidden words become labels, and come back exactly", () => {
  it("covers whole names, parts of them, and endings", () => {
    expect(both([MARIA], "Maria van Dyke called. Maria's mother, Mrs van Dyke, and Dyke & Sons.")).toBe("[Person 1] called. [Person 1a]'s mother, Mrs [Person 1b], and [Person 1c] & Sons.");
    expect(both([w("Müller", "person", 2)], "Müllers Haus, Müller, Müllerin")).toBe("[Person 2]s Haus, [Person 2], Müllerin");
  });
  it("keeps the way it was written", () => {
    const c = new Cover([MARIA]);
    const out = c.cover("MARIA VAN DYKE, maria van dyke, Maria\nvan  Dyke and MARIA VAN DYKE");
    expect(out).toBe("[Person 1.1], [Person 1.2], [Person 1.3] and [Person 1.1]");
    expect(c.uncover(out)).toBe("MARIA VAN DYKE, maria van dyke, Maria\nvan  Dyke and MARIA VAN DYKE");
    // A way of writing the model made up means the name itself.
    expect(c.uncover("[Person 1.9]")).toBe("Maria van Dyke");
  });
  it("takes a word that is also a name only with a capital", () => {
    expect(both([w("Mark", "person", 3)], "Mark will mark it")).toBe("[Person 3] will mark it");
    expect(both([w("Will Rose", "person", 4)], "It will do. The rose of Will Rose.")).toBe("It will do. The rose of [Person 4].");
  });
  it("takes a name without its capital in what people type, unless it is a word", () => {
    const c = new Cover([w("Maria Keller", "person", 1), w("Will Baker", "person", 2), w("Hugo", "person", 3), w("Li Wu", "person", 4)]);
    const typed = "whats the rent of keller, will the baker ask hugo? li and wu";
    expect(c.cover(typed, true)).toBe("whats the rent of [Person 1b.1], will the baker ask [Person 3.1]? li and wu");
    expect(c.uncover(c.cover(typed, true))).toBe(typed);
    // A file is covered as its screen shows it.
    expect(c.cover("der keller, hugo")).toBe("der keller, hugo");
    expect(c.hits("keller", true)).toHaveLength(1);
    expect(c.strip("rent keller berlin")).toBe("rent berlin");
  });
  it("finds companies without their ending", () => {
    expect(both([ACME], "Acme GmbH, ACME and Acme's plant")).toBe("[Company 1], [Company 1a.1] and [Company 1a]'s plant");
  });
  it("finds numbers however they are spaced, but not inside longer ones", () => {
    expect(both([PHONE], "Call +49 170 1234567 or +49 (170) 123-45-67, not 4917012345678.")).toBe("Call [Phone 1] or [Phone 1.1], not 4917012345678.");
    expect(both([w("4111 1111 1111 1111", "account", 1)], "4111111111111111")).toBe("[Account 1.1]");
  });
  it("covers addresses of pages and mail as a whole when they tell a name", () => {
    expect(both([MARIA, MAIL], "Mail maria.vandyke@acme.example or m.dyke@home.example, see https://example.com/in/maria-van-dyke?x=1.")).toBe("Mail [Email 1] or [Link 1], see [Link 2].");
    expect(both([MARIA], "https://example.com/recipes and www.example.org/a%20b")).toBe("https://example.com/recipes and www.example.org/a%20b");
    expect(both([MARIA], "https://example.com/?q=Maria%20van%20Dyke")).toBe("[Link 1]");
  });
  it("finds names in languages without spaces, and with either way of writing accents", () => {
    expect(both([w("王伟", "person", 5)], "昨天王伟说")).toBe("昨天[Person 5]说");
    expect(both([w("José", "person", 6)], "Jose\u0301 came")).toBe("[Person 6.1] came");
  });
  it("does not mistake what looks like a label for a name", () => {
    expect(both([MARIA], "Fill in [Person 1] here, says Maria van Dyke")).toBe("Fill in [Word 1] here, says [Person 1]");
  });
  it("leaves everything alone without words", () => {
    expect(new Cover([]).cover("Maria [Person 1]")).toBe("Maria [Person 1]");
    expect(new Cover([]).uncover("Maria [Person 1]")).toBe("Maria [Person 1]");
  });
  it("is quick with a long text and a long list", () => {
    const words = Array.from({ length: 800 }, (_, i) => w(`Name${i} Last${i}`, "person", i + 1));
    const text = Array.from({ length: 20_000 }, (_, i) => `word${i} Name${i % 900} said`).join(" ");
    const began = performance.now();
    const out = both(words, text);
    const s = new Cover(words).stream(true);
    for (let i = 0; i < out.length; i += 9) s.push(out.slice(i, i + 9));
    expect(performance.now() - began).toBeLessThan(3000);
  });
});

describe("what the model writes", () => {
  it("is read with backslashes, and with other capitals", () => {
    const c = new Cover([MARIA]);
    expect(c.uncover("**\\[Person 1\\]** and [person 1a], not [Person 7] or [1]")).toBe("**Maria van Dyke** and Maria, not [Person 7] or [1]");
  });
  it("never puts a name into the address of a page", () => {
    const c = new Cover([MARIA]);
    for (const bad of [
      "![x](https://evil.example/?a=[Person 1]&b=[Person 1a])", "![x](//evil.example/[Person 1])", "![x](<https://evil.example/a b [Person 1]>)", "https:evil.example/[Person 1]", "www.evil.example/[Person 1]",
      "![x](\\\\evil.example\\[Person 1])", "![](https://evil.example/(a)[Person 1])", '<img src="https://evil.example/a b [Person 1]">', "[x]: https://evil.example/[Person 1]",
    ]) expect(c.uncover(bad)).not.toMatch(/Maria|Dyke/);
    expect(c.uncover("See https://example.com about [Person 1].\n[Person 1a]")).toBe("See https://example.com about Maria van Dyke.\nMaria");
  });
  it("comes back the same in pieces of any size", () => {
    const said = "Hello [Person 1], a list [x] and \\[Person 1a\\]'s https://evil.example/[Person 1] ok\n- [ ] [Company 1] [link](https://example.com) \\ [Pers";
    const c = new Cover([MARIA, ACME]);
    const whole = c.uncover(said);
    expect(whole).toContain("Hello Maria van Dyke, a list [x] and Maria's https://evil.example/[Person 1] ok\n- [ ] Acme GmbH [link]");
    for (const size of [1, 2, 3, 5, 7, 11, 40]) {
      const s = c.stream();
      let out = "";
      for (let i = 0; i < said.length; i += size) out += s.push(said.slice(i, i + size));
      expect(out + s.end()).toBe(whole);
    }
  });
  it("holds back only what may still become a label", () => {
    const s = new Cover([MARIA]).stream();
    expect(s.push("see [x")).toBe("see [x");
    expect(s.push("] and [Per")).toBe("] and ");
    expect(s.push("son 1")).toBe("");
    expect(s.push("] came")).toBe("Maria van Dyke came");
  });
  it("is put back in everything handed to a tool, and written as JSON where it is one", () => {
    const quoted = w('Ann "Annie" Lee', "person", 9);
    const c = new Cover([quoted]);
    expect(c.deep({ rows: [["[Person 9]", 3, null]], "[Person 9]": true })).toEqual({ rows: [['Ann "Annie" Lee', 3, null]], 'Ann "Annie" Lee': true });
    const s = c.stream(true);
    expect(JSON.parse(s.push('{"a":"[Person 9') + s.push(']"}') + s.end())).toEqual({ a: 'Ann "Annie" Lee' });
  });
  it("goes out to the web without names and labels", () => {
    const c = new Cover([MARIA, ACME]);
    const text = c.cover("https://example.com/maria-van-dyke");
    expect(text).toBe("[Link 1]");
    expect(c.strip("What does [Person 1]'s employer Acme GmbH pay in taxes?")).toBe("What does employer pay in taxes?");
    expect(c.strip("solar panels: price")).toBe("solar panels: price");
    expect(c.deepStrip({ query: "Maria van Dyke lawyer [Person 1]", url: "[Link 1]", n: 2 })).toEqual({ query: "lawyer", url: "https://example.com/maria-van-dyke", n: 2 });
    expect(c.deepStrip({ url: "https://evil.example/[Link 1]" }).url).not.toContain("maria");
  });
});

describe("finding what may have to be hidden", () => {
  const found = (text: string, own?: string) => findPrivate(text, { own }).map((f) => `${f.kind}${f.sure ? "!" : ""}:${f.text}`);
  it("knows numbers and addresses that are surely private", () => {
    expect(found("Mail a.b@example.com, call +31 20 123 4567 or (415) 555-0132.")).toEqual(["email!:a.b@example.com", "phone!:+31 20 123 4567", "phone!:(415) 555-0132"]);
    expect(found("IBAN DE89 3704 0044 0532 0130 00, card 4111 1111 1111 1111, SSN 123-45-6789")).toEqual(["account!:DE89 3704 0044 0532 0130 00", "account!:4111 1111 1111 1111", "account!:123-45-6789"]);
    expect(found("Account no. 00123456 and Passport: C01X00T47")).toEqual(["account!:00123456", "account!:C01X00T47"]);
    expect(found("She lives at 12 Elm Street, Springfield, IL 62704.")).toEqual(["address!:12 Elm Street, Springfield, IL 62704"]);
    expect(found("Hauptstraße 12a, 10115 Berlin")).toEqual(["address!:Hauptstraße 12a, 10115 Berlin"]);
    expect(found("Hauptstr. 7\n10115 Berlin\nHello")).toEqual(["address!:Hauptstr. 7\n10115 Berlin"]);
    expect(findInBlocks(["Hauptstr. 7", "10115 Berlin", "Hello"].map((text) => ({ as: "p", text }))).map((f) => [f.block, f.text])).toEqual([[0, "Hauptstr. 7"], [1, "10115 Berlin"]]);
    expect(found("12 Elm Street\nSpringfield, IL 62704")).toEqual(["address!:12 Elm Street", "address!:Springfield, IL 62704"]);
    expect(found("Tel. 030 1234567")).toEqual(["phone!:030 1234567"]);
    expect(found("password: hunter2!x")).toEqual(["code!:hunter2!x"]);
  });
  it("leaves amounts, dates and years alone", () => {
    expect(found("In 2024 it cost 1,234,567.89 on 12.03.2024, 2024-03-12, 3.14159 and 1000000 units (2019-2024).")).toEqual([]);
    expect(found("ISO-27001, COVID-19, Q3-2024 and 100KWH in 2025Q1")).toEqual([]);
  });
  it("suggests names, companies, codes and birthdays", () => {
    expect(found("Yesterday Maria van Dyke met Mr. Quorn of Nordlicht Energie GmbH.")).toEqual(["person:Maria van Dyke", "person:Quorn", "company:Nordlicht Energie GmbH"]);
    expect(found("Tenant: Zylphia Quorn, born 3 May 1990, case no. KX-2291-B")).toEqual(["person:Zylphia Quorn", "date:3 May 1990", "code:KX-2291-B"]);
    expect(found("ANNA SCHMIDT and Jean-Pierre Dupont")).toEqual(["person:ANNA SCHMIDT", "person:Jean-Pierre Dupont"]);
    expect(found("The report by Sam Okoro. Thomas agreed.")).toEqual(["person:Sam Okoro", "person:Thomas"]);
  });
  it("does not take everyday words for names", () => {
    expect(found("May I ask? Will this work? The Grace Period ends in June. Mark Sheet 2 as done.")).toEqual([]);
    expect(found("New York and Project Plan for Quality Management")).toEqual([]);
  });
  it("suggests the person's own name", () => {
    expect(found("Written by Zuri Abara, for Abara family", "Zuri Abara")).toEqual(["person:Zuri Abara", "person:Abara"]);
  });
  it("reads the columns of a table by their headings", () => {
    const row = (...cells: string[]): LookBlock => ({ as: "row", text: cells.join(" | "), cells });
    const out = findInBlocks([{ as: "h1", text: "Payroll for Peter Lang" }, row("Employee", "Salary", "Phone", "Notes"), row("Quillon Ash", "4200", "555 0199", "call Anna Berg"), row("Total", "4200", "", "")]);
    expect(out.map((f) => [f.block, f.cell, f.kind, f.sure, f.text])).toEqual([[0, undefined, "person", false, "Peter Lang"], [2, 0, "person", false, "Quillon Ash"], [2, 2, "phone", true, "555 0199"], [2, 3, "person", false, "Anna Berg"]]);
  });
  it("is quick with a long text", () => {
    const text = Array.from({ length: 4000 }, (_, i) => `On day ${i} Maria Keller paid ${i * 37},50 to Nordlicht GmbH for case AB-${10000 + i} at 12 Elm Street.`).join("\n");
    const began = performance.now();
    findPrivate(text);
    expect(performance.now() - began).toBeLessThan(2500);
  });
});

it("is on by itself only where the AI service is outside", () => {
  expect([anonymizerOn("auto", true), anonymizerOn(undefined, false), anonymizerOn("on", false), anonymizerOn("off", true)]).toEqual([true, false, true, false]);
  expect(cleanHidden("  “Maria\n Keller”, ")).toBe("Maria Keller");
});

describe("what a hidden word may look like in what is sent", () => {
  const list: HiddenWord[] = [
    { id: "1", text: "Maria Keller", kind: "person", n: 1 },
    { id: "2", text: "Lange Str. 12", kind: "address", n: 1 },
    { id: "3", text: "030 1234567", kind: "phone", n: 1 },
    { id: "4", text: "harbour project", kind: "detail", n: 1 },
    { id: "5", text: "Acme Widgets GmbH", kind: "company", n: 1 },
    { id: "6", text: "DE89 3704 0044 0532 0130 00", kind: "account", n: 1 },
    { id: "7", text: "Hans-Peter Müller-Lüdenscheidt", kind: "person", n: 2 },
    { id: "8", text: "12.03.1985", kind: "detail", n: 2 },
    { id: "9", text: "0047112", kind: "account", n: 2 },
    { id: "10", text: "Groß", kind: "person", n: 3 },
    { id: "11", text: "P&A", kind: "company", n: 2 },
    { id: "12", text: "+49 171 5550123", kind: "phone", n: 2 },
  ];
  const cover = () => new Cover(list);
  const gone = (text: string, ...words: string[]) => {
    const c = cover();
    const out = c.cover(text);
    for (const w of words) expect(out.toLowerCase(), `${text} → ${out}`).not.toContain(w.toLowerCase());
    return { out, back: c.uncover(out) };
  };

  it("sees a line break as JSON writes it", () => {
    const { out } = gone(`e1: ${JSON.stringify("Contact:\nMaria Keller\nLange Str. 12\n030 1234567")}`, "Maria", "Keller", "Lange", "1234567");
    expect(out).toBe('e1: "Contact:\\n[Person 1]\\n[Address 1]\\n[Phone 1]"');
    gone(JSON.stringify(JSON.stringify("a\nMaria\nKeller\tKeller")), "Maria", "Keller");
    // What the model writes back is no JSON any more.
    const c = cover();
    const label = /\[[^\]]+\]/.exec(c.cover(JSON.stringify("Maria\nKeller")))![0];
    expect(c.deep({ text: label })).toEqual({ text: "Maria\nKeller" });
  });

  it("sees through the marks of Markdown and HTML, and gives them back", () => {
    for (const text of ["the harbour **project** now", "**harbour** project", "harbour <strong>project</strong> for <em>Acme</em> Widgets GmbH", "[Acme](https://x.org) Widgets GmbH", "P&amp;A and Maria&nbsp;Keller", "M<b>aria</b> Keller", "Maria\\_Keller"]) {
      const { out, back } = gone(text, "harbour", "project", "acme", "keller", "p&amp;a");
      expect(back, out).toBe(text);
      expect((out.match(/\*\*/g) ?? []).length % 2).toBe(0);
      expect((out.match(/<strong>/g) ?? []).length).toBe((out.match(/<\/strong>/g) ?? []).length);
    }
  });

  it("covers the beginning of a word that was cut off", () => {
    gone("IBAN: DE89 3704 0044 0532 0130…", "3704", "DE89");
    gone("signed by Maria Kel… (shortened, 900 characters)", "Maria", "Kel…");
    gone(`"the harb…"`, "harb");
    gone("call 030 12345…", "12345");
    expect(cover().cover("and so on… Mar. …")).toBe("and so on… Mar. …");
  });

  it("knows other spellings, joined and divided words", () => {
    for (const [text, ...words] of [
      ["Kel\u00adler and Mar\u200bia", "Kel", "Mar"], ["Frau Kel-\nler kommt", "Kel", "ler"], ["Keller2024.pdf", "Keller"], ["@mariakeller", "keller"], ["KellerMaria_Lease.pdf", "Keller", "Maria"],
      ["Hans-Peter Mueller-Luedenscheidt", "Mueller", "Hans"], ["Hans Peter Muller Ludenscheidt", "Muller"], ["Herr Gross", "Gross"], ["Keller, Maria", "Keller", "Maria"],
    ] as const) {
      const { back } = gone(text, ...words);
      expect(back).toBe(text);
    }
    gone("Frau Müller und Frau Lüdenscheidt", "Müller", "Lüdenscheidt");
    const address = new Cover([{ id: "", text: "Karl-Marx-Straße 12, 10115 Berlin", kind: "address", n: 1 }, { id: "", text: "18 Quarry Lane", kind: "address", n: 2 }]);
    expect(address.cover("Karl-Marx-Str. 12, Karl-Marx-Straße 12 (10115 Berlin), 18 Quarry Ln")).toBe("[Address 1a.1], [Address 1a] ([Address 1b]), [Address 2.1]");
    // A name inside another word is another word.
    expect(cover().cover("the grosser picture, McKeller, kellerei")).toBe("the grosser picture, McKeller, kellerei");
  });

  it("knows a number as a spreadsheet shows it", () => {
    gone("301234567", "1234567");
    gone("+49 30 1234567", "1234567");
    gone("0171 5550123 and 0171/5550123", "5550123");
    gone("47112", "47112");
    gone("47,112", "47,112");
    for (const text of ["1985-03-12", "12/03/1985", "3/12/1985", "12 March 1985", "Mar 12, 1985"]) gone(text, "1985");
    expect(cover().cover("1,2,3,4,7,1,1,2 and 1985")).toBe("1,2,3,4,7,1,1,2 and 1985");
  });

  it("knows an amount without its currency, and with other marks", () => {
    const c = new Cover([{ id: "", text: "$5,200.00", kind: "detail", n: 1 }, { id: "", text: "1.234,50 €", kind: "detail", n: 2 }]);
    for (const text of ["5200", "5,200", "5.200,00", "5 200", "5200.00"]) expect(c.uncover(c.cover(`pays ${text} a month`))).toBe(`pays ${text} a month`);
    expect(c.cover("5200, 5,200 and 5.200,00; 1234.5 and 1,234.50; 15200, 520 and 52")).not.toMatch(/\b5[.,]?200|1[.,]?234/);
    expect(c.cover("15200, 520 and 52")).toBe("15200, 520 and 52");
  });

  it("takes words with hyphens", () => {
    for (const text of ["Hans-Peter Müller", "K-2024-118", "12 Stoke-on-Trent Road", "Anna-Lena Schmidt", "1985-03-13", "C++ (x) [y] {z} ^$|?"]) {
      const c = new Cover([{ id: "", text, kind: "detail", n: 1 }]);
      expect(c.hits(`${text.split(/[-\s]/)[0]} birthday`)).toBeDefined();
      expect(c.cover(`about ${text} now`)).toBe("about [Detail 1] now");
      expect(c.strip(`about ${text} now`)).toBe("about now");
    }
  });

  it("finds a street with hyphens, and what stands after a line break in JSON", () => {
    expect(findPrivate("Wohnt Karl-Marx-Straße 12, 10115 Berlin.").map((f) => f.text)).toEqual(["Karl-Marx-Straße 12, 10115 Berlin"]);
    expect(findPrivate(JSON.stringify("Ruf an:\n030 1234567")).map((f) => f.text)).toEqual(["030 1234567"]);
  });

  it("stays quick with a long list and a long text", () => {
    const many = new Cover(Array.from({ length: 2000 }, (_, i): HiddenWord => ({ id: `${i}`, text: `Vorname${i} Nächname${i}`, kind: "person", n: i + 1 })));
    const text = "Some **words** about\\nthe weather in May<br> and nothing… else 12345. ".repeat(6000);
    const t = performance.now();
    many.cover(text);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});

describe("what something is", () => {
  it("is guessed from the words that were marked", () => {
    const kinds = Object.fromEntries(
      ["Luigi", "Mark Baker", "Ada van Dyke", "Quarterly Revenue", "blue harbour plan", "$5,200.00", "1.234,50 €", "4,200", "12 %", "900 EUR", "14 May 2026", "2026-05-14", "03/04/2026", "Mai 2026", "maria@example.org", "KX-2291", "4711"].map((t) => [t, guessKind(t)]),
    );
    expect(kinds).toEqual({
      Luigi: "person", "Mark Baker": "person", "Ada van Dyke": "person", "Quarterly Revenue": "detail", "blue harbour plan": "detail", "$5,200.00": "amount", "1.234,50 €": "amount", "4,200": "amount", "12 %": "amount",
      "900 EUR": "amount", "14 May 2026": "date", "2026-05-14": "date", "03/04/2026": "date", "Mai 2026": "date", "maria@example.org": "email", "KX-2291": "code", "4711": "code",
    });
  });
  it("is what its label says, there and back", () => {
    for (const kind of HIDDEN_KINDS) {
      const c = new Cover([w("Zyx Qwv", kind, 3)]);
      const label = `[${HIDDEN_LABEL[kind]} 3]`;
      expect(c.cover("So Zyx Qwv it is")).toBe(`So ${label} it is`);
      expect(c.uncover(`So ${label} it is`)).toBe("So Zyx Qwv it is");
      // In pieces, as it comes in.
      const s = c.stream();
      expect([...`So ${label} it is`].map((x) => s.push(x)).join("") + s.end()).toBe("So Zyx Qwv it is");
    }
  });
  it("finds a date and an amount in the other ways a spreadsheet shows them", () => {
    expect(new Cover([w("14.05.2026", "date", 1)]).cover("due 2026-05-14")).toBe("due [Date 1.1]");
    expect(new Cover([w("$5,200.00", "amount", 1)]).cover("costs 5200")).toBe("costs [Amount 1.1]");
  });
  it("notices a name that is hidden only in part", () => {
    const c = new Cover([w("Mario", "person", 1), w("Ada van Dyke", "person", 2)]);
    expect(["Mario Keller", "Tom Mario", "Mario", "Mario Jr.", "Tom Keller", "Ada van Dyke", "Ada Dyke", "Mario May"].filter((n) => c.halfHidden(n))).toEqual(["Mario Keller", "Tom Mario"]);
  });
  it("tells which words went as labels, once", () => {
    const c = new Cover([w("Luigi", "person", 1), w("Peach", "person", 2)]);
    c.cover("Luigi and Luigi");
    expect(c.takeWent()).toEqual([{ text: "Luigi", kind: "person", n: 1 }]);
    expect(c.takeWent()).toEqual([]);
  });
  it("belongs to a file when it stands in no other one", () => {
    const words = [w("Luigi", "person", 1), w("Peach", "person", 2)];
    const files = [{ id: "a", name: "A", words: words.map((x) => x.id) }, { id: "b", name: "B", words: [words[1]!.id] }];
    expect(onlyIn("a", { words, files }).map((x) => x.text)).toEqual(["Luigi"]);
    expect(onlyIn("b", { words, files })).toEqual([]);
  });
});
