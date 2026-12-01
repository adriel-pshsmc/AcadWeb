// Canonical PSHS campus affiliations shared by repository and forum filters.
const USER_AFFILIATIONS = Object.freeze([
  'PSHS - Main Campus (Diliman)',
  'PSHS - Ilocos Region Campus',
  'PSHS - Cagayan Valley Campus',
  'PSHS - Cordillera Administrative Region Campus',
  'PSHS - Central Luzon Campus',
  'PSHS - Calabarzon Region Campus',
  'PSHS - MIMAROPA Region Campus',
  'PSHS - Bicol Region Campus',
  'PSHS - Western Visayas Campus',
  'PSHS - Negros Island Region Campus',
  'PSHS - Central Visayas Campus',
  'PSHS - Eastern Visayas Campus',
  'PSHS - Central Mindanao Campus',
  'PSHS - Southern Mindanao Campus',
  'PSHS - SOCCSKSARGEN Region Campus',
  'PSHS - Caraga Region Campus',
  'PSHS - Zamboanga Peninsula Region Campus',
  'Teacher / Faculty',
  'Outsider / Guest'
]);

// Canonical PSHS Grades 7–10 subjects shared by repository and forum filters.
const ACADEMIC_SUBJECTS = [
  'Integrated Science',
  'Biology',
  'Chemistry',
  'Physics',
  'Earth Science',
  'Mathematics',
  'Statistics & Probability',
  'Computer Science',
  'STEM Research',
  'Art, Design, and Technology (ADTech)',
  'English',
  'Filipino',
  'Social Science',
  'Values Education & PEHM'
];

// Supported international Olympiads; localOrg is null when the project
// baseline does not specify a local training-group mapping for that event.
const INTERNATIONAL_OLYMPIADS = [
  { code: 'IMO', name: 'International Mathematical Olympiad', localOrg: 'MTP' },
  { code: 'IPhO', name: 'International Physics Olympiad', localOrg: 'TrOPhy' },
  { code: 'IChO', name: 'International Chemistry Olympiad', localOrg: null },
  { code: 'IOI', name: 'International Olympiad in Informatics', localOrg: 'NOI.PH' },
  { code: 'IBO', name: 'International Biology Olympiad', localOrg: 'Jr. Team Bio' },
  { code: 'IAO', name: 'International Astronomy Olympiad', localOrg: 'AstroPhy' },
  { code: 'IOAA', name: 'International Olympiad on Astronomy and Astrophysics', localOrg: 'AstroPhy' },
  { code: 'IJSO', name: 'International Junior Science Olympiad', localOrg: null },
  { code: 'IESO', name: 'International Earth Science Olympiad', localOrg: null },
  { code: 'IOAI', name: 'International Olympiad in Artificial Intelligence', localOrg: 'AI/WebDev' },
  { code: 'iGeo', name: 'International Geography Olympiad', localOrg: null },
  { code: 'IOL', name: 'International Olympiad in Linguistics', localOrg: null },
  { code: 'IHO', name: 'International History Olympiad', localOrg: null },
  { code: 'IEO', name: 'International Economics Olympiad', localOrg: null }
];

// Each deposit earns publication points immediately and the remaining weight
// after panel accreditation; the total weight preserves the existing ladder.
const MATERIAL_CATEGORIES = {
  self_written_material: {
    label: 'Self-Written Material',
    points: 15,
    publicationPoints: 2
  },
  self_written_exam: {
    label: 'Self-Written Exam Set',
    points: 25,
    publicationPoints: 2
  },
  solution_key: {
    label: 'Solution Key',
    points: 10,
    publicationPoints: 2
  }
};

// CommonJS export keeps these canonical values available to Express modules.
module.exports = {
  ACADEMIC_SUBJECTS,
  INTERNATIONAL_OLYMPIADS,
  MATERIAL_CATEGORIES
};