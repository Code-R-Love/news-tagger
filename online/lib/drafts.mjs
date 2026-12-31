export const TOPICS = [
  "politics",
  "business",
  "sport",
  "weather",
  "transport",
  "health",
  "education",
  "crime",
  "environment",
  "entertainment",
];
const terms = {
  politics: [
    "council",
    "government",
    "minister",
    "election",
    "parliament",
    "vote",
    "voted",
    "policy",
    "mayor",
  ],
  business: [
    "company",
    "revenue",
    "profit",
    "economy",
    "shares",
    "business",
    "market",
    "jobs",
    "investment",
  ],
  sport: [
    "team",
    "match",
    "final",
    "netball",
    "rugby",
    "football",
    "cricket",
    "title",
    "coach",
    "tournament",
  ],
  weather: [
    "wind",
    "winds",
    "gales",
    "gusts",
    "storm",
    "rain",
    "flood",
    "weather",
    "snow",
    "cyclone",
  ],
  transport: [
    "ferry",
    "ferries",
    "bus",
    "buses",
    "train",
    "rail",
    "flight",
    "airport",
    "traffic",
    "transport",
    "sailings",
  ],
  health: [
    "hospital",
    "patients",
    "health",
    "medicine",
    "vaccine",
    "doctors",
    "disease",
    "pharmacy",
    "nurse",
  ],
  education: [
    "school",
    "schools",
    "university",
    "students",
    "teachers",
    "education",
    "library",
    "libraries",
    "college",
  ],
  crime: [
    "police",
    "arrest",
    "court",
    "charged",
    "crime",
    "theft",
    "sentence",
    "officers",
    "investigation",
  ],
  environment: [
    "climate",
    "emissions",
    "conservation",
    "pollution",
    "wildlife",
    "environment",
    "biodiversity",
    "recycling",
  ],
  entertainment: [
    "film",
    "music",
    "concert",
    "actor",
    "festival",
    "cinema",
    "entertainment",
    "theatre",
    "television",
  ],
};

export function suggestTopics(body, title = "") {
  const words = body.toLowerCase().match(/[a-z]+/g) || [];
  const headline = new Set(title.toLowerCase().match(/[a-z]+/g) || []);
  const ranked = TOPICS.map((topic) => ({
    topic,
    score: terms[topic].reduce(
      (total, term) =>
        total +
        Math.min(words.filter((word) => word === term).length, 3) +
        (headline.has(term) ? 2 : 0),
      0,
    ),
  }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!ranked.length) return [];
  return ranked
    .filter(
      (item, index) =>
        index === 0 || item.score >= Math.max(2, ranked[0].score * 0.25),
    )
    .slice(0, 3)
    .map((item) => item.topic);
}

export function sourceExtract(body) {
  const paragraphs = body
    .split(/\n\s*\n/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const article =
    paragraphs.length > 1 &&
    paragraphs[0].length < 160 &&
    !/[.!?]$/.test(paragraphs[0])
      ? paragraphs.slice(1).join(" ")
      : paragraphs.join(" ");
  const sentences = article
    .match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g)
    ?.map((part) => part.trim())
    .filter(Boolean) || [article];
  let summary = sentences[0] || article;
  if (
    summary.length < 100 &&
    sentences[1] &&
    `${summary} ${sentences[1]}`.length <= 500
  )
    summary += ` ${sentences[1]}`;
  if (summary.length < 20) summary = article;
  if (summary.length > 500) {
    const cut = summary.slice(0, 497);
    summary = cut.slice(0, Math.max(cut.lastIndexOf(" "), 470)) + "…";
  }
  return summary;
}

export function numberChecks(summary, story) {
  const numbers = (text) =>
    new Set(
      (text.match(/\d+(?:[.,]\d+)*/g) || []).map((n) => n.replaceAll(",", "")),
    );
  const source = numbers(story);
  return [...numbers(summary)].filter((number) => !source.has(number)).sort();
}
