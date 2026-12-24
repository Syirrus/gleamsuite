const LANGUAGES: Record<string, Set<string>> = Object.fromEntries(
  Object.entries({
    English: "the and of to is in that for with are this it was what how does do can i my which about there you or if at be have",
    German: "der die das und ist nicht mit für ein eine einen von den auf wird was wie kann ich mein meine welche gibt viel zu im bei oder sich auch es sind hat",
    French: "le les et des est une dans pour que qui sur pas avec du quel quelle comment je mon ma au aux ce il elle sont ou par plus",
    Spanish: "el los las y que una por con para es del en se cuál cómo cuánto qué mi al lo como está son o su más hay",
    Italian: "il che di della per una con non sono del gli nel è come quanto quale mio mia dei le si anche più al alla o",
    Portuguese: "o os as que uma não com para em do da por como qual quanto meu minha dos das é um no na ao mais ou são",
    Dutch: "de het een van en is dat niet met voor op te zijn wat hoe kan ik mijn welke er aan bij of ook worden heeft",
  }).map(([name, words]) => [name, new Set(words.split(" "))]),
);

/** The language a text seems to be in, from its smallest words, or null when that is not clear. */
export function languageOf(text: string): string | null {
  // The "com" of an address is a word in Portuguese.
  const words = text.replace(/https?:\/\/\S+/g, " ").slice(0, 4_000).toLowerCase().match(/\p{L}+/gu) ?? [];
  const hits = Object.entries(LANGUAGES)
    .map(([name, set]) => ({ name, n: words.filter((w) => set.has(w)).length }))
    .sort((a, b) => b.n - a.n);
  return hits[0]!.n >= 2 && hits[0]!.n >= hits[1]!.n * 1.3 ? hits[0]!.name : null;
}
