import { expect, it } from "bun:test";
import { familyKey, familyName, standardFamily } from "./font-names";
import { FAMILIES } from "./text-runs";

it("names a PDF font the way other apps do", () => {
  const names = {
    "ABCDEF+TimesNewRomanPS-BoldMT": "Times New Roman",
    TimesNewRomanPSMT: "Times New Roman",
    "Times-Roman": "Times",
    "Arial,Bold": "Arial",
    ArialMT: "Arial",
    "HelveticaNeue-Light": "Helvetica Neue",
    PTSerif: "PT Serif",
    CMR10: "CMR10",
    "JetBrains Mono": "JetBrains Mono",
    'Bad"; color: red': "Bad color red",
  };
  for (const [name, family] of Object.entries(names)) expect(familyName(name)).toBe(family);
  expect(familyKey("Times New Roman")).toBe(familyKey("TimesNewRomanPS-ItalicMT"));
  expect(familyKey("Georgia")).not.toBe(familyKey("Gelasio"));
});

it("falls back to the standard family that looks closest", () => {
  expect(standardFamily(["Didot", "serif"])).toBe(FAMILIES.Times.css);
  expect(standardFamily(["Didot", "sans-serif"])).toBe(FAMILIES.Helvetica.css);
  expect(standardFamily(["Georgia"])).toBe(FAMILIES.Times.css);
  expect(standardFamily(["Menlo", "ui-monospace"])).toBe(FAMILIES.Courier.css);
  for (const name of ["Cambria", "Constantia", "Didot", "Rockwell", "Playfair Display", "Hoefler Text", "New York"]) {
    expect(standardFamily([name])).toBe(FAMILIES.Times.css);
  }
  for (const name of ["Consolas", "Monaco", "Source Code Pro"]) {
    expect(standardFamily([name])).toBe(FAMILIES.Courier.css);
  }
  for (const name of ["Calibri", "Aptos", "Segoe UI"]) expect(standardFamily([name])).toBe(FAMILIES.Helvetica.css);
  expect(standardFamily(["Unheard Of"])).toBe(FAMILIES.Helvetica.css);
  expect(standardFamily([])).toBe(FAMILIES.Helvetica.css);
});
