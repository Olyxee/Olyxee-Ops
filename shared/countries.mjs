// Which flag goes on someone's ID lanyard, told from the dialling code of their contact number.

const svg = (body) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='90' height='60' viewBox='0 0 90 60'>${body}</svg>`)}`;
const bands = (...colours) => colours.map((colour, i) => `<rect y='${(60 / colours.length) * i}' width='90' height='${60 / colours.length}' fill='${colour}'/>`).join("");
const star = (cx, cy, r, fill, turn = 0) => {
  const points = Array.from({ length: 10 }, (_, i) => {
    const angle = ((i * 36 + turn - 90) * Math.PI) / 180, radius = i % 2 ? r * 0.382 : r;
    return `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`;
  });
  return `<polygon points='${points.join(" ")}' fill='${fill}'/>`;
};

const COUNTRIES = [
  { dial: "27", code: "ZA", name: "South Africa", flag: svg(`<rect width='90' height='30' fill='#e03c31'/><rect y='30' width='90' height='30' fill='#001489'/><path d='M0 0L45 30L0 60M45 30H92' fill='none' stroke='#fff' stroke-width='20'/><path d='M0 0L45 30L0 60M45 30H92' fill='none' stroke='#007749' stroke-width='12'/><path d='M-4 9L28 30L-4 51Z' fill='#000' stroke='#ffb81c' stroke-width='4'/>`) },
  { dial: "92", code: "PK", name: "Pakistan", flag: svg(`<rect width='90' height='60' fill='#01411c'/><rect width='22.5' height='60' fill='#fff'/><circle cx='56' cy='30' r='18' fill='#fff'/><circle cx='61' cy='25.5' r='16.5' fill='#01411c'/>${star(65.5, 21, 6.5, "#fff", 22)}`) },
  { dial: "234", code: "NG", name: "Nigeria", flag: svg(`<rect width='90' height='60' fill='#fff'/><rect width='30' height='60' fill='#008751'/><rect x='60' width='30' height='60' fill='#008751'/>`) },
  { dial: "233", code: "GH", name: "Ghana", flag: svg(`${bands("#ce1126", "#fcd116", "#006b3f")}${star(45, 31, 11, "#000")}`) },
  { dial: "267", code: "BW", name: "Botswana", flag: svg(`<rect width='90' height='60' fill='#75aadb'/><rect y='22' width='90' height='16' fill='#fff'/><rect y='24.5' width='90' height='11' fill='#000'/>`) },
  { dial: "255", code: "TZ", name: "Tanzania", flag: svg(`<path d='M0 0H90L0 60Z' fill='#1eb53a'/><path d='M90 0V60H0Z' fill='#00a3dd'/><path d='M0 60L90 0' stroke='#fcd116' stroke-width='27'/><path d='M0 60L90 0' stroke='#000' stroke-width='19'/>`) },
  { dial: "249", code: "SD", name: "Sudan", flag: svg(`${bands("#d21034", "#fff", "#000")}<path d='M0 0L36 30L0 60Z' fill='#007229'/>`) },
  { dial: "1", code: "US", name: "United States", flag: svg(`${bands(...Array.from({ length: 13 }, (_, i) => (i % 2 ? "#fff" : "#b22234")))}<rect width='39' height='32.3' fill='#3c3b6e'/>${Array.from({ length: 9 }, (_, row) => Array.from({ length: row % 2 ? 5 : 6 }, (_, column) => star(3.25 + column * 6.5 + (row % 2 ? 3.25 : 0), 3.2 + row * 3.23, 1.5, "#fff")).join("")).join("")}`) },
  // no flag drawn yet: the strap carries the country's name
  { dial: "20", code: "EG", name: "Egypt" }, { dial: "254", code: "KE", name: "Kenya" }, { dial: "263", code: "ZW", name: "Zimbabwe", flag: svg(`${bands("#319208", "#fcd116", "#d40000", "#000", "#d40000", "#fcd116", "#319208")}<path d='M0 0L32 30L0 60Z' fill='#fff'/><path d='M0 7L25 30L0 53Z' fill='#de2010'/>${star(12, 30, 7, "#fcd116")}`) },
  { dial: "264", code: "NA", name: "Namibia" }, { dial: "266", code: "LS", name: "Lesotho" }, { dial: "268", code: "SZ", name: "Eswatini" },
  { dial: "258", code: "MZ", name: "Mozambique" }, { dial: "260", code: "ZM", name: "Zambia" }, { dial: "265", code: "MW", name: "Malawi" },
  { dial: "256", code: "UG", name: "Uganda" }, { dial: "250", code: "RW", name: "Rwanda" }, { dial: "251", code: "ET", name: "Ethiopia" },
  { dial: "91", code: "IN", name: "India" }, { dial: "880", code: "BD", name: "Bangladesh" }, { dial: "971", code: "AE", name: "UAE" },
  { dial: "966", code: "SA", name: "Saudi Arabia" }, { dial: "44", code: "GB", name: "United Kingdom", flag: svg(`<rect width='90' height='60' fill='#012169'/><path d='M0 0L90 60M90 0L0 60' stroke='#fff' stroke-width='12'/><path d='M0 0L90 60M90 0L0 60' stroke='#c8102e' stroke-width='5'/><path d='M45 0V60M0 30H90' stroke='#fff' stroke-width='20'/><path d='M45 0V60M0 30H90' stroke='#c8102e' stroke-width='12'/>`) }, { dial: "49", code: "DE", name: "Germany" },
];

// the countries people can register an ID from, in the order offered, with the national emblem where we have it
const REGISTRATION = [["ZA", "/emblems/za.png"], ["ZW", "/emblems/zw.png"], ["PK", "/emblems/pk.png"], ["SD", "/emblems/sd.png"], ["GB", "/emblems/gb.png"], ["US", "/emblems/us.png"]];

export const COUNTRY_CHOICES = REGISTRATION.map(([code, emblem]) => {
  const country = COUNTRIES.find((item) => item.code === code);
  return { code, name: country.name, flag: country.flag, emblem };
});

// Passport issuers are not limited to the countries currently enabled for national-ID registration.
export const PASSPORT_COUNTRIES = COUNTRIES.map(({ code, name, flag }) => ({ code, name, flag }));

/** The country selected when the form opens: the one their contact number points to, otherwise South Africa. */
export function registrationDefault(phone) {
  const found = countryFromPhone(phone)?.code;
  return COUNTRY_CHOICES.some((choice) => choice.code === found) ? found : "ZA";
}

export function countryByCode(code) {
  const found = COUNTRIES.find((country) => country.code === code);
  return found ? { code: found.code, name: found.name, flag: found.flag } : null;
}

/** { code, name, flag? } for an international number such as "+27 71 000 0000", or null when it cannot be told. */
export function countryFromPhone(phone) {
  const match = /(?:\+|\b00)\s*(\d[\d\s().-]{6,})/.exec(String(phone || ""));
  if (!match) return null;
  const digits = match[1].replace(/\D/g, "");
  const found = COUNTRIES.find((country) => digits.startsWith(country.dial));
  return found ? { code: found.code, name: found.name, flag: found.flag } : null;
}
