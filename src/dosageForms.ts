// What each dosage form needs, and how it is packed and stored, from the
// HMB 204 handout "Formulation of various dosage forms". Shown as a guide in
// the formula editor; nothing here is applied without the user choosing to.

export interface DosageGuide {
  key: string;
  name: string;
  /** Matches the dosage form typed in the editor. */
  match: RegExp;
  /** The parts a formula of this form is built from, and what each does. */
  parts: [string, string][];
  packaging: string;
  storage: string;
  shelfLife: string;
  steps: string[];
  watch: string[];
}

export const GUIDES: DosageGuide[] = [
  {
    key: 'decoction',
    name: 'Decoction or mixture (water-based, taken by mouth)',
    match: /decoction|mixture|liquid|oral solution|drink|tonic|infusion \(tea\)/i,
    parts: [
      ['Vehicle', 'Purified water, or freshly boiled and cooled water if tap water comes from a storage tank.'],
      ['Active', 'The herbs (or their extract), each with scientific name and part used.'],
      ['Preservative', 'Needed in a water-based product, e.g. benzoic acid or sodium benzoate about 0.1%. Benzoic acid only works in an acidic product.'],
      ['pH adjuster / stabiliser', 'Citric acid to keep it acidic, so the preservative works; ascorbic acid 0.1% against browning.'],
      ['Sweetener / flavour', 'Honey or syrup to mask bitterness and help patients take it.'],
    ],
    packaging: 'Amber glass or amber PET screw-cap bottle with tamper-evident cap and a 5 ml / 15 ml measuring cup. Label: “Shake well before use”, batch no., manufacture and expiry dates, dose, storage.',
    storage: 'Store below 30°C, away from light. Once opened, keep refrigerated and use within the period on the label.',
    shelfLife: 'Short: water-based mixtures are the least stable form. Set it from a stability test (often 6–12 months unopened).',
    steps: [
      'Weigh each dried herb and check it against its specification (identity, no mould or insects).',
      'Wash and size-reduce the herbs.',
      'Boil the herbs in the measured purified water for the set time, then allow to cool.',
      'Strain through a clean filter cloth; make up to volume with boiled and cooled water.',
      'Dissolve the sweetener, preservative and citric acid; mix until uniform and check the pH.',
      'Fill hot or promptly into clean, dry amber bottles; cap, label and code with the batch number.',
    ],
    watch: [
      'Water-based products grow microbes: NAFDAC will want a microbial load test, so a preservative and clean filling matter most.',
      'Light sediment from plant material is normal in a mixture: say “Shake well”.',
      'Bulky to carry and breaks if dropped; for long courses consider the powder (sachet) or capsule form below.',
    ],
  },
  {
    key: 'powder',
    name: 'Herbal powder or tea sachets (to boil or stir into water)',
    match: /powder|sachet|tea|granule/i,
    parts: [
      ['Active', 'The dried, finely ground herbs, sieved to an even particle size.'],
      ['Bulking agent (optional)', 'Only if needed to make up a dose weight, e.g. starch.'],
      ['Flavour (optional)', 'A pleasant-tasting herb, if the blend is very bitter.'],
    ],
    packaging: 'One dose per sachet: laminated aluminium-foil sachets (keeps out moisture), packed in a printed carton with the leaflet. Bulk powder: an airtight amber jar with a measuring scoop.',
    storage: 'Store in a cool, dry place below 30°C. Keep tightly closed.',
    shelfLife: 'Long: powders are far more stable than liquids (often 2–3 years when dry and sealed). Confirm with a stability test.',
    steps: [
      'Dry each herb to a constant weight and check it against its specification.',
      'Grind and sieve each herb to the set mesh size.',
      'Weigh each herb for the batch.',
      'Mix by geometric dilution (smallest amount first), then tumble in a closed mixer until uniform.',
      'Fill the set weight into each sachet; seal, check seal integrity and fill weight.',
      'Pack sachets into cartons; label and code with the batch number.',
    ],
    watch: [
      'Powders suit large doses (1–5 g) that would not fit into tablets.',
      'Herbs that absorb moisture need foil sachets, not paper.',
      'A bitter powder is hard to take: give clear preparation instructions (boil or steep, how long).',
    ],
  },
  {
    key: 'capsule',
    name: 'Capsules',
    match: /capsule/i,
    parts: [
      ['Active', 'The dried, finely ground herb blend.'],
      ['Diluent / filler', 'To make up the fill weight evenly, e.g. microcrystalline cellulose or starch.'],
      ['Glidant', 'Helps the powder flow into the shells, e.g. colloidal silicon dioxide or talc.'],
      ['Capsule shell', 'HPMC or pullulan shells are plant-based (no gelatin); state the size (e.g. size 0).'],
    ],
    packaging: 'Amber HDPE or glass bottle of 30, 60 or 120 capsules with an induction seal and a desiccant, or blister packs in a carton.',
    storage: 'Store in a cool, dry place below 30°C.',
    shelfLife: 'Long (often 2–3 years); confirm with a stability test.',
    steps: [
      'Dry, grind and sieve the herbs; check each against its specification.',
      'Weigh the herbs and excipients for the batch.',
      'Mix until uniform (geometric dilution, then tumbling).',
      'Fill the set weight into each capsule by hand filler or machine; check fill weight.',
      'Dedust and inspect the capsules; count into bottles with desiccant; seal, label and code.',
    ],
    watch: [
      'Granules for capsules do not need a lubricant.',
      'Work out how many capsules make one dose: if it is more than about 3–4 per dose, the powder form may suit better.',
    ],
  },
  {
    key: 'tablet',
    name: 'Tablets',
    match: /tablet/i,
    parts: [
      ['Active', 'The dried, ground herb blend or extract.'],
      ['Diluent / filler', 'e.g. microcrystalline cellulose, lactose, starch.'],
      ['Binder', 'Holds the tablet together, e.g. starch paste, acacia gum, povidone.'],
      ['Disintegrant', 'Breaks the tablet up when swallowed, e.g. croscarmellose sodium ~2%, sodium starch glycolate ~5%.'],
      ['Lubricant', 'Stops sticking to the press, e.g. magnesium stearate 0.1–5%.'],
      ['Glidant', 'Helps flow, e.g. talc.'],
    ],
    packaging: 'Blister strips in a printed carton, or an amber bottle of 30, 60 or 120 with desiccant.',
    storage: 'Store in a cool, dry place below 30°C.',
    shelfLife: 'Long (often 2–3 years); confirm with a stability test.',
    steps: [
      'Weigh and mix the herb, diluent and disintegrant (not the lubricant).',
      'Add the binder solution to make a damp mass that holds together when squeezed.',
      'Pass the damp mass through a 6–12 mesh screen to make granules.',
      'Dry the granules at no more than 55°C to a constant weight.',
      'Size the dried granules through a 14–20 mesh screen.',
      'Mix in the lubricant (and the rest of the disintegrant) gently.',
      'Compress on the tablet press; check weight, hardness and disintegration.',
    ],
    watch: [
      'Needs a tablet press and tests for hardness, weight and disintegration: the most demanding form to start with.',
      'Herbal doses are often too large for tablets.',
    ],
  },
  {
    key: 'syrup',
    name: 'Syrup or linctus (e.g. for cough)',
    match: /syrup|linctus/i,
    parts: [
      ['Vehicle', 'Simple syrup (sugar in water, 66.7% w/v) or honey, which also soothes the throat.'],
      ['Active', 'The herbal extract or decoction concentrate.'],
      ['Preservative', 'e.g. benzoic acid / sodium benzoate; strong syrups resist microbes better.'],
      ['Flavour', 'Honey, date syrup or an aromatic syrup.'],
    ],
    packaging: 'Amber glass or PET bottle with screw cap and measuring cup.',
    storage: 'Store below 30°C, away from light.',
    shelfLife: 'Medium; set from a stability test.',
    steps: [
      'Prepare the herbal extract or concentrate and strain it.',
      'Dissolve the sugar or warm the honey with the extract; do not overheat honey.',
      'Add the preservative and flavour; make up to volume and mix.',
      'Fill into clean amber bottles; cap, label and code.',
    ],
    watch: ['Check the syrup does not ferment or crystallise in the stability test.'],
  },
  {
    key: 'elixir',
    name: 'Tincture or elixir (alcohol-based)',
    match: /tincture|elixir|alcohol/i,
    parts: [
      ['Vehicle', 'Water with 10–40% alcohol, or glycerol / propylene glycol (alcohol-free, safer for children).'],
      ['Active', 'The herbal extract.'],
      ['Preservative', 'Alcohol above 20% preserves on its own; below that, add one.'],
      ['Sweetener / flavour', 'Glycerol, syrup or liquorice extract.'],
    ],
    packaging: 'Amber glass bottle, airtight, with dropper or measuring cap.',
    storage: 'Store below 30°C, away from light, tightly closed.',
    shelfLife: 'Long when the alcohol content is high; confirm with a stability test.',
    steps: [
      'Macerate the herbs in the measured solvent for the set time, shaking daily.',
      'Strain and press; filter until clear.',
      'Adjust to the final volume and strength; add sweetener and flavour.',
      'Fill into amber glass bottles; cap, label and code.',
    ],
    watch: ['State the alcohol content on the label.'],
  },
  {
    key: 'oil',
    name: 'Oil (hair, body or massage oil)',
    match: /\boil\b|serum/i,
    parts: [
      ['Base / carrier oil', 'Most of the product, e.g. coconut, castor, olive oil.'],
      ['Active', 'Infused herbs or herbal extract in oil.'],
      ['Essential oil', 'Small amounts (usually 0.5–3%) for scent and effect.'],
      ['Antioxidant', 'Vitamin E (tocopherol) 0.5–1% slows the oil going rancid.'],
    ],
    packaging: 'Amber PET or glass bottle with dropper, pump or flip-top cap, and a shrink band for tamper evidence.',
    storage: 'Store below 30°C, away from direct sunlight.',
    shelfLife: 'About 12–24 months, set by how fast the oils go rancid.',
    steps: [
      'Weigh the carrier oils into a clean, dry steel pot.',
      'Warm gently; add the dried herbs and infuse at a low, controlled temperature for the set time.',
      'Strain through a fine cloth and allow to cool below 40°C.',
      'Add the essential oils and vitamin E; mix well.',
      'Fill into clean, dry amber bottles; cap, shrink-band, label and code.',
    ],
    watch: [
      'An oil with no water needs no preservative, but every tool and bottle must be completely dry.',
      'Herbs left in the oil can go mouldy: strain them out.',
    ],
  },
  {
    key: 'cream',
    name: 'Cream or lotion (oil and water emulsion)',
    match: /cream|lotion|emulsion/i,
    parts: [
      ['Water phase', 'Purified water and water-soluble ingredients.'],
      ['Oil phase', 'Oils, butters and oil-soluble ingredients.'],
      ['Emulsifier', 'Holds oil and water together, e.g. emulsifying wax; natural gums such as acacia for some products.'],
      ['Preservative', 'Essential in any product containing water.'],
      ['Antioxidant / fragrance', 'Vitamin E; essential oils in small amounts.'],
    ],
    packaging: 'Creams: jar or tube with a seal. Lotions: amber bottle with pump or flip cap.',
    storage: 'Store below 30°C.',
    shelfLife: 'Set from a stability test; check the cream does not separate.',
    steps: [
      'Heat the oil phase and the water phase separately to the same temperature (about 70–75°C).',
      'Add one phase to the other slowly while mixing to form the emulsion.',
      'Cool while stirring; add the preservative, fragrance and heat-sensitive actives below 40°C.',
      'Fill into clean containers; seal, label and code.',
    ],
    watch: ['Any product with water needs a preservative and a microbial test.'],
  },
  {
    key: 'balm',
    name: 'Butter, balm or ointment (no water)',
    match: /butter|balm|ointment|salve/i,
    parts: [
      ['Base', 'Shea butter, cocoa butter, beeswax and oils.'],
      ['Active', 'Infused herbs or extracts in oil.'],
      ['Antioxidant', 'Vitamin E slows rancidity.'],
      ['Fragrance', 'Essential oils in small amounts.'],
    ],
    packaging: 'Wide-mouth jar with an inner seal or shrink band, or a tin.',
    storage: 'Store below 30°C, away from direct sunlight (it softens or melts when hot).',
    shelfLife: 'About 12–24 months.',
    steps: [
      'Melt the butters and waxes gently in a clean, dry steel pot.',
      'Add the oils; cool slightly.',
      'Add the essential oils and vitamin E; stir well.',
      'Pour into clean, dry jars; allow to set; seal, label and code.',
    ],
    watch: ['No water means no preservative is needed, but tools and jars must be dry.'],
  },
];

export const guideFor = (dosageForm: string) => (dosageForm.trim() ? GUIDES.find((g) => g.match.test(dosageForm)) : undefined);

// Products clearly made for injection are out of scope for a herbal company:
// the handout's “infusions” are sterile injections, not herbal teas.
export const isInjection = (dosageForm: string) => /inject|i\.?v\.?\b|intravenous|parenteral|drip/i.test(dosageForm);
