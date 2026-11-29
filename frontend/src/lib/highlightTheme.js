// Highlights have their own colours (amber -> pink -> violet) so they stand apart from the green status UI.
export const HL_GRADIENT = "linear-gradient(135deg, #F6B93B 0%, #EE5A8F 52%, #8E5CF6 100%)";
export const HL_ACCENT = "#8E5CF6"; // outlines, selected states
export const HL_ACCENT_SOFT = "rgb(142 92 246 / .16)"; // tinted backgrounds
export const HL_ACCENT_TEXT = "#A98BFF"; // text on dark
export const HL_SHADOW = "0 10px 24px -10px rgb(142 92 246 / .7)";

// Eight colour tones for highlight rings. A highlight uses the tone its owner picked; without a pick the app chooses
// one from the person and the highlight, so different people (and different highlights) look different.
export const HL_TONES = [
  { name: "Sunset", gradient: HL_GRADIENT, accent: "#8E5CF6" },
  { name: "Ocean", gradient: "linear-gradient(135deg, #38BDF8 0%, #3B82F6 55%, #6366F1 100%)", accent: "#3B82F6" },
  { name: "Forest", gradient: "linear-gradient(135deg, #A3E635 0%, #22C55E 55%, #0EA5A4 100%)", accent: "#22C55E" },
  { name: "Rose", gradient: "linear-gradient(135deg, #FDA4AF 0%, #F43F5E 55%, #BE185D 100%)", accent: "#F43F5E" },
  { name: "Gold", gradient: "linear-gradient(135deg, #FDE68A 0%, #F59E0B 55%, #EA580C 100%)", accent: "#F59E0B" },
  { name: "Berry", gradient: "linear-gradient(135deg, #E879F9 0%, #A855F7 55%, #6D28D9 100%)", accent: "#A855F7" },
  { name: "Mint", gradient: "linear-gradient(135deg, #99F6E4 0%, #2DD4BF 55%, #0891B2 100%)", accent: "#2DD4BF" },
  { name: "Flame", gradient: "linear-gradient(135deg, #FCD34D 0%, #FB7185 50%, #EF4444 100%)", accent: "#EF4444" },
];
const hashOf = (str) => {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h;
};
export const toneFor = (h) => {
  if (Number.isInteger(h?.tone) && h.tone >= 0 && h.tone < HL_TONES.length) return HL_TONES[h.tone];
  return HL_TONES[hashOf(`${h?.user?._id || ""}${h?._id || ""}`) % HL_TONES.length];
};
