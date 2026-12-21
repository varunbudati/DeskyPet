// Cat facts: the bundled list of short facts and the pure rules of the speech bubble that shows one (limits, the wait, the shuffle bag,
// the bubble's metrics and its placement). No DOM, no clock, no random of its own (the part passes an rng). Nothing here is fetched:
// the facts are written in our own words and were checked against sources that are kept outside the repository.
export const FACTS = Object.freeze([
  "A cat's whisker roots are packed with nerves, so whiskers work like little feelers.",
  'Most cats have five toes on each front paw and four on each back paw.',
  "A cat's tongue is covered in tiny backward-facing spines that work like a comb.",
  'Cats can swivel each ear on its own to pinpoint where a sound came from.',
  'A cat has a third eyelid, tucked in the inner corner of each eye.',
  'Cat eyes shine in headlights thanks to a mirror-like layer behind the retina.',
  'Cats see about six times better than people in dim light.',
  'Cats are most active around dawn and dusk, a pattern called crepuscular.',
  "A cat's field of view is wider than ours, roughly 200 degrees against our 180.",
  'Cats cannot taste sweetness: a gene for the sweet taste receptor does not work.',
  'When a cat curls her lip and seems to grimace, she may be taking in a scent.',
  'Most adult cats have 30 teeth, while kittens have 26 baby teeth.',
  'Kittens are born with their eyes shut and open them within about two weeks.',
  "A cat's collarbone is only a short sliver of bone, much smaller than ours.",
  "A cat's righting reflex helps her twist in mid-air to land on her feet.",
  "A cat's tail helps her balance when she walks along a narrow ledge.",
  'Cats have sharp, curved claws that they can retract, unlike dogs.',
  'Many cats also have whiskers on the backs of their front legs.',
  'Cats have sweat glands in their paw pads.',
  'Cats typically sleep about 12 to 16 hours a day.',
  'A cat can purr as she breathes in and out, so the sound keeps going.',
  'Cat pupils narrow to a vertical slit in bright light and open wide in the dark.',
  'Cats hear higher sounds than people do, likely to catch the squeaks of mice.',
  "A cat's sense of smell is far more sensitive than ours.",
  "A cat's eyes are much more sensitive to movement than ours.",
  "A resting cat's heart beats faster than a person's, over 120 times a minute.",
  'A 2020 study found cats approach people more readily after a slow blink.',
  "A cat's tail held up high is often a friendly sign.",
  'Kneading is thought to be a habit left over from nursing as a kitten.',
  'Cats rub their cheeks on things to leave their scent from glands in the face.',
  "Friendly cats rub heads together to share scents. It's often called bunting.",
  'Cats scratch to stretch, to shed old claw sheaths and to leave scent marks.',
  'Nobody knows for certain why cats chatter at birds; excitement is one theory.',
  'A soft, rolling trill is often how a cat says a friendly hello.',
  'A 2019 study showed cats can tell their own name from similar-sounding words.',
  "A study found that cats can tell their owner's voice from a stranger's.",
  'Many cats favour one paw, a bit like being left-handed or right-handed.',
  'Ears turned sideways or flat often mean a cat is upset.',
  'A group of cats is called a clowder.',
  'A group of kittens born together is called a litter.',
  'A breeding female cat is a queen, and a male cat is a tom.',
  'Cats and people have lived side by side for at least 9,500 years.',
  'All pet cats descend from the Near Eastern wildcat, Felis silvestris lybica.',
  "In ancient Egypt, the goddess Bastet was often shown as a woman with a cat's head.",
  'For centuries, ships carried cats to keep mice and rats away from the supplies.',
  'In 1963 a French cat named Felicette became the first cat to travel into space.',
  'In Japan, the maneki-neko, a beckoning cat figure, is meant to bring good luck.',
  'Nearly all calico cats are female, because the orange gene sits on the X chromosome.',
  'Most orange cats are male, because the orange gene sits on the X chromosome.',
  'Nearly all orange cats show tabby stripes, though some are very faint.',
  'Siamese kittens are born pale, and their darker points come in as they grow.',
  'The Maine Coon is one of the largest breeds of domestic cat.',
  'Manx cats are known for having no tail or only a short one.',
  "The Scottish Fold's folded ears come from a gene mutation.",
  'Sphynx cats can look bald, but many have a soft, peach-like fuzz.',
  'Lions, tigers and house cats all belong to the same family, Felidae.',
  'The cat family has roughly 40 species, from tiny wild cats to tigers.',
  'Cheetahs cannot fully retract their claws, unlike most other cats.',
  "Lions can roar, but house cats can't. Their throat anatomy differs.",
  'Kittens can purr when they are only a few days old.',
  'Tabby is a coat pattern, not a breed.',
  'Most tabby cats have a marking shaped like an M on the forehead.',
]);

export const FACT_LIMITS = Object.freeze({ min: 60, max: 100, maxChars: 90, lineChars: 26, maxLines: 4 });
export const FACT_GAP = Object.freeze([3600, 7200]);   // s of allowed time between facts
export const FACT_SHOW = 8;       // s a fact stays
export const FACT_FADE = 0.3;     // s of fade at the end
export const FACT_RETRY = 60;     // s before another try when no cat could speak
export const MAX_GAP = 30;        // s of brain time one tick may count

// Lines a text takes when wrapped greedily by word; a word longer than a line is a line of its own.
export function wrapCount(text, lineChars) {
  let lines = 1, cur = 0;
  for (const w of String(text).split(' ').filter(Boolean)) {
    if (cur === 0) cur = w.length;
    else if (cur + 1 + w.length <= lineChars) cur += 1 + w.length;
    else { lines++; cur = w.length; }
  }
  return Math.max(1, lines);
}

export const factDelay = rng => FACT_GAP[0] + rng() * (FACT_GAP[1] - FACT_GAP[0]);

// A shuffled pass over 0..size-1; reshuffles when empty; a new pass never starts with the last index of the old one.
export function createFactBag(rng, size = FACTS.length) {
  let bag = [], last = -1;
  const fill = () => {
    bag = Array.from({ length: size }, (_, i) => i);
    for (let i = size - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
    if (size > 1 && bag[0] === last) [bag[0], bag[1]] = [bag[1], bag[0]];
  };
  return { next() { if (!bag.length) fill(); last = bag.shift(); return last; } };
}

const SIZES = { S: [12, 16, 7], M: [14, 19, 8], L: [16, 21, 9] };
export function bubbleMetrics(size) {
  const [font, line, pad] = SIZES[size] || SIZES.M;
  const border = 2, tail = 7;
  return { font, line, pad, border, tail, width: Math.round(26 * 0.6 * font + 2 * pad + 2 * border), maxHeight: 4 * line + 2 * pad + 2 * border + tail, gap: 4 };
}

// The height of the bubble for one fact: its wrapped line count (not the 4-line maximum) plus padding, border and tail.
// `spare` adds one line to the estimate (at most four): the room to check above the cat, so a font that wraps one line more than the estimate still fits.
export function bubbleHeight(size, text, spare = false) {
  const m = bubbleMetrics(size), est = text == null ? 1 : wrapCount(text, FACT_LIMITS.lineChars), lines = Math.min(FACT_LIMITS.maxLines, est + (spare ? 1 : 0));
  return lines * m.line + 2 * m.pad + 2 * m.border + m.tail;
}

// Global coordinates; `area` is a display's work area. Null when it does not fit above the cat inside the area.
export function placeBubble({ x, headTop, width, height, area, gap }) {
  if (![x, headTop, width, height, gap, area?.x, area?.y, area?.width, area?.height].every(Number.isFinite) || width > area.width - 8) return null;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const left = Math.round(clamp(x - width / 2, area.x + 4, area.x + area.width - width - 4));
  const bottom = Math.round(headTop - gap);
  if (bottom - height < area.y + 4 || bottom > area.y + area.height - 4) return null;
  return { left, bottom, tailX: clamp(Math.round(x - left), 12, width - 12) };
}
