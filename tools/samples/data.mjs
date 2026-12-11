// Invented sample reports for HealthLine. Every lab, patient, doctor, address,
// phone number and value below is made up for software testing.
//
// Row shape: { label, alt?, value, unit, ref, fk?, prev?: { value, fk? }, brk? }
//   fk   = flag kind: H, L, HH (critical high), LL (critical low), A (abnormal, qualitative)
//   prev = the previous result printed beside the current one (cumulative layouts)
//   brk  = this row starts a new page

export const LABS = {
  qadisha: {
    name: 'Qadisha Ridge Laboratories',
    address: '12 Example Street, Jounieh (invented address)',
    phone: '+961 9 000 001'
  },
  hillside: {
    name: 'Hillside Example Medical Laboratory',
    address: 'Invented Building, 3rd floor, Beirut',
    phone: '+961 1 000 002'
  },
  zeitoun: {
    name: "Laboratoire d'Analyses Médicales Bayt Zeitoun",
    address: 'Rue Imaginaire, Zahlé (adresse fictive)',
    phone: '+961 8 000 003'
  },
  sindyan: {
    name: 'Wadi al-Sindyan Medical Laboratory',
    nameAr: 'مختبر وادي السنديان الطبي',
    address: 'شارع وهمي، طرابلس (عنوان مختلق)',
    phone: '+961 6 000 004'
  },
  corniche: {
    name: 'Corniche Point Diagnostics',
    address: 'Fictional Seafront Road, Saida',
    phone: '+961 7 000 005'
  },
  pins: {
    name: 'Laboratoire Central des Pins',
    address: 'Place Fictive, Batroun',
    phone: '+961 6 000 006'
  },
  tallet: {
    name: 'Tallet al-Ward Clinical Labs',
    nameAr: 'مختبرات تلة الورد السريرية',
    address: 'حي مختلق، بعلبك (عنوان وهمي)',
    phone: '+961 8 000 007'
  }
};

export const PATIENTS = {
  rami: { name: 'Rami Haddad', nameFr: 'M. Rami HADDAD', nameAr: 'رامي حداد', dob: '1984-03-12', sex: 'M' },
  nour: { name: 'Nour Haddad', nameFr: 'Mme Nour HADDAD', nameAr: 'نور حداد', dob: '1987-09-25', sex: 'F' }
};

const DOC = 'Dr. Karim Nassar (fictional)';

export const REPORTS = [
  // ---------------------------------------------------------------- TUNE
  {
    id: 't01-qadisha-en-text', split: 'tune', template: 'T1', lang: 'en', kind: 'text-pdf', units: 'conventional',
    lab: 'qadisha', patient: 'rami', doctor: DOC, accession: 'QR-25-00731',
    collected: { date: '2025-02-14', time: '08:10' }, reported: { date: '2025-02-14', time: '13:40' },
    cases: ['Range formats "3.5 - 5.0" and "< 200"', 'Baseline report for main profile'],
    sections: [
      { title: 'Biochemistry', rows: [
        { label: 'Glucose (fasting)', value: '98', unit: 'mg/dL', ref: '70 - 100' },
        { label: 'Urea', value: '31', unit: 'mg/dL', ref: '15 - 45' },
        { label: 'Creatinine', value: '1.02', unit: 'mg/dL', ref: '0.70 - 1.30' },
        { label: 'Sodium', value: '140', unit: 'mmol/L', ref: '135 - 145' },
        { label: 'Potassium', value: '4.3', unit: 'mmol/L', ref: '3.5 - 5.0' },
        { label: 'Chloride', value: '102', unit: 'mmol/L', ref: '98 - 107' }
      ] },
      { title: 'Lipid profile', rows: [
        { label: 'Total cholesterol', value: '212', unit: 'mg/dL', ref: '< 200', fk: 'H' },
        { label: 'HDL cholesterol', value: '44', unit: 'mg/dL', ref: '> 40' },
        { label: 'LDL cholesterol', value: '141', unit: 'mg/dL', ref: '< 130', fk: 'H' },
        { label: 'Triglycerides', value: '135', unit: 'mg/dL', ref: '< 150' }
      ] },
      { title: 'Endocrinology', rows: [
        { label: 'TSH', value: '2.14', unit: 'µIU/mL', ref: '0.27 - 4.20' },
        { label: 'Hemoglobin A1c', value: '5.6', unit: '%', ref: '4.0 - 5.6' },
        { label: 'Ferritin', value: '42', unit: 'ng/mL', ref: '30 - 400' }
      ] }
    ]
  },
  {
    id: 't02-hillside-en-cumulative', split: 'tune', template: 'T2', lang: 'en', kind: 'text-pdf', units: 'conventional',
    lab: 'hillside', patient: 'rami', doctor: DOC, accession: 'HS-2025-118842',
    collected: { date: '2025-06-20', time: '07:45' }, reported: { date: '2025-06-20', time: '15:05' },
    previousDate: '2025-02-14',
    cases: ['Current / Previous / Reference range columns', 'Table runs across two pages', 'Thousands separators (6,800 and 248,000)'],
    sections: [
      { title: 'Complete blood count', rows: [
        { label: 'WBC', value: '6,800', unit: '/µL', ref: '4,000 - 11,000', prev: { value: '7,200' } },
        { label: 'RBC', value: '4.92', unit: 'x10^6/µL', ref: '4.50 - 5.90', prev: { value: '5.01' } },
        { label: 'Hemoglobin', value: '14.6', unit: 'g/dL', ref: '13.5 - 17.5', prev: { value: '14.9' } },
        { label: 'Hematocrit', value: '43.1', unit: '%', ref: '41.0 - 53.0', prev: { value: '44.0' } },
        { label: 'MCV', value: '87.6', unit: 'fL', ref: '80 - 100', prev: { value: '87.8' } },
        { label: 'MCH', value: '29.7', unit: 'pg', ref: '27 - 33', prev: { value: '29.7' } },
        { label: 'MCHC', value: '33.9', unit: 'g/dL', ref: '32 - 36', prev: { value: '33.9' } },
        { label: 'Platelets', value: '248,000', unit: '/µL', ref: '150,000 - 400,000', prev: { value: '231,000' } },
        { label: 'Neutrophils', value: '58', unit: '%', ref: '40 - 75', prev: { value: '61' } },
        { label: 'Lymphocytes', value: '31', unit: '%', ref: '20 - 45', prev: { value: '28' } },
        { label: 'Monocytes', value: '7', unit: '%', ref: '2 - 10', prev: { value: '7' } },
        { label: 'Eosinophils', value: '3', unit: '%', ref: '1 - 6', prev: { value: '3' } },
        { label: 'Basophils', value: '1', unit: '%', ref: '0 - 2', prev: { value: '1' } },
        { label: 'ESR (1st hour)', value: '12', unit: 'mm/h', ref: '< 15', prev: { value: '9' } }
      ] },
      { title: 'Clinical chemistry', rows: [
        { label: 'Glucose (fasting)', value: '104', unit: 'mg/dL', ref: '70 - 100', fk: 'H', prev: { value: '98' } },
        { label: 'Creatinine', value: '1.05', unit: 'mg/dL', ref: '0.70 - 1.30', prev: { value: '1.02' } },
        { label: 'ALT (SGPT)', value: '38', unit: 'U/L', ref: '< 41', prev: null, brk: true },
        { label: 'AST (SGOT)', value: '29', unit: 'U/L', ref: '< 40', prev: null },
        { label: 'GGT', value: '41', unit: 'U/L', ref: '10 - 71', prev: null },
        { label: 'Alkaline phosphatase', value: '72', unit: 'U/L', ref: '40 - 129', prev: null },
        { label: 'Total bilirubin', value: '0.8', unit: 'mg/dL', ref: '0.2 - 1.2', prev: null },
        { label: 'Uric acid', value: '6.9', unit: 'mg/dL', ref: '3.4 - 7.0', prev: null },
        { label: 'Total cholesterol', value: '198', unit: 'mg/dL', ref: '< 200', prev: { value: '212', fk: 'H' } },
        { label: 'HDL cholesterol', value: '46', unit: 'mg/dL', ref: '> 40', prev: { value: '44' } },
        { label: 'LDL cholesterol', value: '128', unit: 'mg/dL', ref: '< 130', prev: { value: '141', fk: 'H' } },
        { label: 'Triglycerides', value: '120', unit: 'mg/dL', ref: '< 150', prev: { value: '135' } }
      ] },
      { title: 'Vitamins and iron', rows: [
        { label: '25-OH Vitamin D', value: '21', unit: 'ng/mL', ref: '30 - 100', fk: 'L', prev: { value: '18', fk: 'L' } },
        { label: 'Vitamin B12', value: '412', unit: 'pg/mL', ref: '197 - 771', prev: null },
        { label: 'Ferritin', value: '51', unit: 'ng/mL', ref: '30 - 400', prev: { value: '42' } }
      ] }
    ]
  },
  {
    id: 't03-qadisha-en-scan-si', split: 'tune', template: 'T1', lang: 'en', kind: 'scan-pdf', units: 'SI',
    lab: 'qadisha', patient: 'rami', doctor: DOC, accession: 'QR-25-02210',
    collected: { date: '2025-09-03', time: '08:25' }, reported: { date: '2025-09-03', time: '16:10' },
    cases: ['Bounded value "<0.01"', 'SI units (mmol/L, µmol/L)', 'Image-only scan PDF'],
    scan: { angle: 0.6, seed: 31 },
    sections: [
      { title: 'Biochemistry', rows: [
        { label: 'Glucose (fasting)', value: '5.4', unit: 'mmol/L', ref: '3.9 - 5.6' },
        { label: 'Urea', value: '5.8', unit: 'mmol/L', ref: '2.5 - 7.5' },
        { label: 'Creatinine', value: '93', unit: 'µmol/L', ref: '62 - 115' },
        { label: 'Uric acid', value: '398', unit: 'µmol/L', ref: '202 - 416' },
        { label: 'Potassium', value: '4.1', unit: 'mmol/L', ref: '3.5 - 5.0' }
      ] },
      { title: 'Lipid profile', rows: [
        { label: 'Total cholesterol', value: '5.3', unit: 'mmol/L', ref: '< 5.2', fk: 'H' },
        { label: 'LDL cholesterol', value: '3.5', unit: 'mmol/L', ref: '< 3.4', fk: 'H' },
        { label: 'HDL cholesterol', value: '1.15', unit: 'mmol/L', ref: '> 1.04' },
        { label: 'Triglycerides', value: '1.42', unit: 'mmol/L', ref: '< 1.70' }
      ] },
      { title: 'Other', rows: [
        { label: 'Hemoglobin A1c (IFCC)', value: '38', unit: 'mmol/mol', ref: '< 42' },
        { label: 'Ferritin', value: '47', unit: 'µg/L', ref: '30 - 400' },
        { label: 'Troponin I', value: '<0.01', unit: 'µg/L', ref: '< 0.04' }
      ] }
    ]
  },
  {
    id: 't04-zeitoun-fr-text-si', split: 'tune', template: 'T3', lang: 'fr', kind: 'text-pdf', units: 'SI',
    lab: 'zeitoun', patient: 'rami', doctor: 'Dr Karim Nassar (fictif)', accession: 'BZ/25/03317',
    collected: { date: '2025-05-04', time: '07:55' }, reported: { date: '2025-05-04', time: '12:30' },
    ambiguousDate: { printed: '04/05/2025', meaning: 'DD/MM/YYYY: 4 May 2025 (could be misread as 5 April)' },
    cases: ['Ambiguous date 04/05/2025', 'Decimal commas', 'Thousands separated by spaces (7 800, 265 000)'],
    sections: [
      { title: 'Hématologie', rows: [
        { label: 'Leucocytes', value: '7 800', unit: '/mm³', ref: '4 000 - 10 000' },
        { label: 'Hématies', value: '4,87', unit: 'M/mm³', ref: '4,50 - 5,80' },
        { label: 'Hémoglobine', value: '14,2', unit: 'g/dL', ref: '13,0 - 17,0' },
        { label: 'Hématocrite', value: '42,5', unit: '%', ref: '40,0 - 52,0' },
        { label: 'Plaquettes', value: '265 000', unit: '/mm³', ref: '150 000 - 400 000' }
      ] },
      { title: 'Biochimie', rows: [
        { label: 'Glycémie à jeun', value: '5,6', unit: 'mmol/L', ref: '3,9 - 5,8' },
        { label: 'Créatinine', value: '88', unit: 'µmol/L', ref: '62 - 106' },
        { label: 'Cholestérol total', value: '5,02', unit: 'mmol/L', ref: '< 5,20' },
        { label: 'Triglycérides', value: '1,21', unit: 'mmol/L', ref: '< 1,70' },
        { label: 'Fer sérique', value: '17,3', unit: 'µmol/L', ref: '11,6 - 31,3' },
        { label: 'Ferritine', value: '58', unit: 'µg/L', ref: '30 - 400' }
      ] },
      { title: 'Hormonologie - Vitamines', rows: [
        { label: 'TSH ultrasensible', value: '1,92', unit: 'mUI/L', ref: '0,27 - 4,20' },
        { label: '25-OH Vitamine D', value: '48,5', unit: 'nmol/L', ref: '75 - 250', fk: 'L' }
      ] }
    ]
  },
  {
    id: 't05-sindyan-ar-text', split: 'tune', template: 'T4', lang: 'ar', kind: 'text-pdf', units: 'conventional',
    lab: 'sindyan', patient: 'rami', doctor: 'د. كريم نصار (اسم مختلق)', accession: 'WS-77120',
    collected: { date: '2025-07-11', time: '09:05' }, reported: { date: '2025-07-11', time: '14:20' },
    cases: ['Arabic RTL page with Latin test names and units', 'Qualitative results (Negative, Trace)'],
    sections: [
      { title: 'الكيمياء الحيوية', titleEn: 'Biochemistry', rows: [
        { label: 'Glucose (fasting)', alt: 'السكر الصيامي', value: '101', unit: 'mg/dL', ref: '70 - 100', fk: 'H' },
        { label: 'HbA1c', alt: 'السكر التراكمي', value: '5.8', unit: '%', ref: '4.0 - 5.6', fk: 'H' },
        { label: 'Creatinine', alt: 'الكرياتينين', value: '0.98', unit: 'mg/dL', ref: '0.70 - 1.30' },
        { label: 'Urea', alt: 'اليوريا', value: '34', unit: 'mg/dL', ref: '15 - 45' }
      ] },
      { title: 'فحص البول', titleEn: 'Urinalysis', rows: [
        { label: 'Color', alt: 'اللون', value: 'Yellow', unit: '', ref: 'Yellow' },
        { label: 'Appearance', alt: 'المظهر', value: 'Clear', unit: '', ref: 'Clear' },
        { label: 'pH', alt: 'الحموضة', value: '6.0', unit: '', ref: '5.0 - 8.0' },
        { label: 'Specific gravity', alt: 'الكثافة النوعية', value: '1.020', unit: '', ref: '1.005 - 1.030' },
        { label: 'Protein', alt: 'البروتين', value: 'Negative', unit: '', ref: 'Negative' },
        { label: 'Glucose (urine)', alt: 'السكر في البول', value: 'Negative', unit: '', ref: 'Negative' },
        { label: 'Ketones', alt: 'الكيتونات', value: 'Trace', unit: '', ref: 'Negative', fk: 'A' },
        { label: 'Blood', alt: 'الدم', value: 'Negative', unit: '', ref: 'Negative' },
        { label: 'Leukocytes', alt: 'الكريات البيضاء', value: 'Trace', unit: '', ref: 'Negative', fk: 'A' }
      ] }
    ]
  },
  {
    id: 't06-sindyan-ar-photo-critical', split: 'tune', template: 'T4', lang: 'ar', kind: 'photo-jpg', units: 'conventional',
    lab: 'sindyan', patient: 'rami', doctor: 'د. كريم نصار (اسم مختلق)', accession: 'WS-81944',
    collected: { date: '2025-10-02', time: '08:40' }, reported: { date: '2025-10-02', time: '10:15' },
    cases: ['Critical flag with urgent lab comment', 'Phone photo (rotated, perspective, uneven light)'],
    photo: { angle: -4.2, persp: 0.06, skew: 18, light: [0.25, 0.2], blur: 0.9, seed: 61 },
    comments: [{ urgent: true, text: 'قيمة حرجة: تم إبلاغ الطبيب المعالج هاتفياً الساعة 10:12. CRITICAL VALUE: Potassium 6.8 mmol/L. Physician notified by phone at 10:12. Urgent repeat sample recommended (rule out hemolysis).' }],
    sections: [
      { title: 'الكيمياء الحيوية', titleEn: 'Biochemistry', rows: [
        { label: 'Potassium', alt: 'البوتاسيوم', value: '6.8', unit: 'mmol/L', ref: '3.5 - 5.0', fk: 'HH' },
        { label: 'Sodium', alt: 'الصوديوم', value: '138', unit: 'mmol/L', ref: '135 - 145' },
        { label: 'Creatinine', alt: 'الكرياتينين', value: '1.10', unit: 'mg/dL', ref: '0.70 - 1.30' },
        { label: 'Urea', alt: 'اليوريا', value: '40', unit: 'mg/dL', ref: '15 - 45' },
        { label: 'Glucose', alt: 'السكر', value: '92', unit: 'mg/dL', ref: '70 - 140' }
      ] }
    ]
  },
  {
    id: 't07a-qadisha-en-original', split: 'tune', template: 'T1', lang: 'en', kind: 'text-pdf', units: 'conventional',
    lab: 'qadisha', patient: 'rami', doctor: DOC, accession: 'QR-25-04418',
    collected: { date: '2025-11-04', time: '08:00' }, reported: { date: '2025-11-05', time: '11:00' },
    cases: ['Original report later superseded by t07b (same accession)'],
    sections: [
      { title: 'Iron studies', rows: [
        { label: 'Serum iron', value: '52', unit: 'µg/dL', ref: '65 - 175', fk: 'L' },
        { label: 'TIBC', value: '380', unit: 'µg/dL', ref: '250 - 450' },
        { label: 'Transferrin saturation', value: '14', unit: '%', ref: '20 - 50', fk: 'L' },
        { label: 'Ferritin', value: '18', unit: 'ng/mL', ref: '30 - 400', fk: 'L' },
        { label: 'Vitamin B12', value: '389', unit: 'pg/mL', ref: '197 - 771' }
      ] }
    ]
  },
  {
    id: 't07b-qadisha-en-amended', split: 'tune', template: 'T1', lang: 'en', kind: 'text-pdf', units: 'conventional',
    lab: 'qadisha', patient: 'rami', doctor: DOC, accession: 'QR-25-04418',
    collected: { date: '2025-11-04', time: '08:00' }, reported: { date: '2025-11-06', time: '09:30' },
    amended: { supersedes: 't07a-qadisha-en-original', note: 'AMENDED REPORT. This report supersedes the report issued 05/11/2025 11:00 for the same accession. Ferritin corrected (transcription error).' },
    cases: ['Amended report superseding t07a (same accession, "AMENDED")'],
    sections: [
      { title: 'Iron studies', rows: [
        { label: 'Serum iron', value: '52', unit: 'µg/dL', ref: '65 - 175', fk: 'L' },
        { label: 'TIBC', value: '380', unit: 'µg/dL', ref: '250 - 450' },
        { label: 'Transferrin saturation', value: '14', unit: '%', ref: '20 - 50', fk: 'L' },
        { label: 'Ferritin', value: '81', unit: 'ng/mL', ref: '30 - 400' },
        { label: 'Vitamin B12', value: '389', unit: 'pg/mL', ref: '197 - 771' }
      ] }
    ]
  },
  {
    id: 't08-zeitoun-fr-photo', split: 'tune', template: 'T3', lang: 'fr', kind: 'photo-png', units: 'SI',
    lab: 'zeitoun', patient: 'rami', doctor: 'Dr Karim Nassar (fictif)', accession: 'BZ/25/05102',
    collected: { date: '2025-08-19', time: '08:15' }, reported: { date: '2025-08-19', time: '13:00' },
    cases: ['Phone photo PNG of a French report', 'Decimal commas'],
    photo: { angle: 2.6, persp: 0.04, skew: -12, light: [0.8, 0.85], blur: 0.7, seed: 82 },
    sections: [
      { title: 'Biochimie', rows: [
        { label: 'Glycémie à jeun', value: '5,9', unit: 'mmol/L', ref: '3,9 - 5,8', fk: 'H' },
        { label: 'Hémoglobine glyquée (HbA1c)', value: '6,0', unit: '%', ref: '4,0 - 6,0' },
        { label: 'Créatinine', value: '91', unit: 'µmol/L', ref: '62 - 106' },
        { label: 'ALAT', value: '34', unit: 'UI/L', ref: '< 45' },
        { label: 'ASAT', value: '27', unit: 'UI/L', ref: '< 35' },
        { label: 'Gamma GT', value: '39', unit: 'UI/L', ref: '10 - 71' },
        { label: 'CRP', value: '2,1', unit: 'mg/L', ref: '< 5,0' }
      ] }
    ]
  },
  {
    id: 't09a-qadisha-en-sameday-am', split: 'tune', template: 'T1', lang: 'en', kind: 'text-pdf', units: 'conventional',
    lab: 'qadisha', patient: 'rami', doctor: DOC, accession: 'QR-25-05530',
    collected: { date: '2025-12-01', time: '07:40' }, reported: { date: '2025-12-01', time: '10:05' },
    cases: ['Same-day draw 1 of 2: same glucose value as t09b, different collection time and accession'],
    sections: [
      { title: 'Biochemistry', rows: [
        { label: 'Glucose', value: '112', unit: 'mg/dL', ref: '70 - 100', fk: 'H' },
        { label: 'Creatinine', value: '1.01', unit: 'mg/dL', ref: '0.70 - 1.30' }
      ] }
    ]
  },
  {
    id: 't09b-qadisha-en-sameday-pm', split: 'tune', template: 'T1', lang: 'en', kind: 'text-pdf', units: 'conventional',
    lab: 'qadisha', patient: 'rami', doctor: DOC, accession: 'QR-25-05561',
    collected: { date: '2025-12-01', time: '16:15' }, reported: { date: '2025-12-01', time: '18:30' },
    cases: ['Same-day draw 2 of 2: same glucose value as t09a, different collection time and accession'],
    sections: [
      { title: 'Biochemistry', rows: [
        { label: 'Glucose', value: '112', unit: 'mg/dL', ref: '70 - 100', fk: 'H' }
      ] }
    ]
  },
  {
    id: 't10-hillside-en-family', split: 'tune', template: 'T2', lang: 'en', kind: 'text-pdf', units: 'conventional',
    lab: 'hillside', patient: 'nour', doctor: DOC, accession: 'HS-2025-120376',
    collected: { date: '2025-06-20', time: '08:30' }, reported: { date: '2025-06-20', time: '15:40' },
    previousDate: '2025-01-09',
    cases: ['Family-member report (Nour Haddad, not the main profile) for mismatch warnings', 'Current / Previous columns'],
    sections: [
      { title: 'Haematology and iron', rows: [
        { label: 'Hemoglobin', value: '12.1', unit: 'g/dL', ref: '12.0 - 15.5', prev: { value: '11.8', fk: 'L' } },
        { label: 'Ferritin', value: '23', unit: 'ng/mL', ref: '13 - 150', prev: { value: '19' } },
        { label: 'TSH', value: '3.10', unit: 'µIU/mL', ref: '0.27 - 4.20', prev: { value: '2.85' } },
        { label: '25-OH Vitamin D', value: '27', unit: 'ng/mL', ref: '30 - 100', fk: 'L', prev: null }
      ] }
    ]
  },
  {
    id: 't11-qadisha-en-mixed', split: 'tune', template: 'T1', lang: 'en', kind: 'mixed-pdf', units: 'conventional',
    lab: 'qadisha', patient: 'rami', doctor: DOC, accession: 'QR-25-01290',
    collected: { date: '2025-04-22', time: '08:05' }, reported: { date: '2025-04-22', time: '14:45' },
    imagePages: [2], scan: { angle: -0.5, seed: 11 },
    cases: ['Mixed PDF: page 1 is text, page 2 is a scanned image'],
    sections: [
      { title: 'Biochemistry', rows: [
        { label: 'Glucose (fasting)', value: '95', unit: 'mg/dL', ref: '70 - 100' },
        { label: 'Creatinine', value: '0.99', unit: 'mg/dL', ref: '0.70 - 1.30' },
        { label: 'ALT (SGPT)', value: '31', unit: 'U/L', ref: '< 41' },
        { label: 'Total cholesterol', value: '205', unit: 'mg/dL', ref: '< 200', fk: 'H' }
      ] },
      { title: 'Complete blood count', rows: [
        { label: 'WBC', value: '7,100', unit: '/µL', ref: '4,000 - 11,000', brk: true },
        { label: 'Hemoglobin', value: '15.0', unit: 'g/dL', ref: '13.5 - 17.5' },
        { label: 'Platelets', value: '239,000', unit: '/µL', ref: '150,000 - 400,000' },
        { label: 'MCV', value: '88.1', unit: 'fL', ref: '80 - 100' }
      ] }
    ]
  },

  // ------------------------------------------------------------- HOLDOUT
  {
    id: 'h01-corniche-en-text-si', split: 'holdout', template: 'T5', lang: 'en', kind: 'text-pdf', units: 'SI',
    lab: 'corniche', patient: 'rami', doctor: DOC, accession: 'CPD-0318-0442',
    collected: { date: '2025-03-18', time: '09:20' }, reported: { date: '2025-03-18', time: '17:00' },
    cases: ['Bounded value "<0.01" (unseen layout)', 'SI units'],
    sections: [
      { title: 'Cardiac and inflammation', rows: [
        { label: 'Troponin I, high sensitivity', value: '<0.01', unit: 'µg/L', ref: '< 0.04' },
        { label: 'C-reactive protein', value: '1.8', unit: 'mg/L', ref: '< 5.0' }
      ] },
      { title: 'Metabolic panel', rows: [
        { label: 'Glucose, fasting', value: '6.1', unit: 'mmol/L', ref: '3.9 - 5.6', fk: 'H' },
        { label: 'Creatinine', value: '97', unit: 'µmol/L', ref: '62 - 115' },
        { label: 'eGFR (CKD-EPI 2021)', value: '84', unit: 'mL/min/1.73m²', ref: '> 60' },
        { label: 'Sodium', value: '141', unit: 'mmol/L', ref: '136 - 145' },
        { label: 'Potassium', value: '4.6', unit: 'mmol/L', ref: '3.5 - 5.1' },
        { label: 'Cholesterol, total', value: '4.9', unit: 'mmol/L', ref: '< 5.2' },
        { label: 'Ferritin', value: '66', unit: 'µg/L', ref: '30 - 400' },
        { label: 'PSA, total', value: '0.62', unit: 'µg/L', ref: '< 4.0' }
      ] }
    ]
  },
  {
    id: 'h02-corniche-en-photo', split: 'holdout', template: 'T5', lang: 'en', kind: 'photo-jpg', units: 'conventional',
    lab: 'corniche', patient: 'rami', doctor: DOC, accession: 'CPD-0729-1187',
    collected: { date: '2025-07-29', time: '10:10' }, reported: { date: '2025-07-29', time: '16:20' },
    cases: ['Phone photo JPG (unseen layout)', 'Thousands separators'],
    photo: { angle: 5.8, persp: 0.07, skew: -20, light: [0.15, 0.75], blur: 1.2, seed: 93 },
    sections: [
      { title: 'Haematology', rows: [
        { label: 'White blood cells', value: '9,400', unit: '/µL', ref: '4,000 - 11,000' },
        { label: 'Haemoglobin', value: '13.2', unit: 'g/dL', ref: '13.5 - 17.5', fk: 'L' },
        { label: 'Platelets', value: '412,000', unit: '/µL', ref: '150,000 - 400,000', fk: 'H' },
        { label: 'MCV', value: '79.4', unit: 'fL', ref: '80.0 - 100.0', fk: 'L' }
      ] },
      { title: 'Chemistry', rows: [
        { label: 'Glucose, fasting', value: '99', unit: 'mg/dL', ref: '70 - 99' },
        { label: 'Ferritin', value: '24', unit: 'ng/mL', ref: '30 - 400', fk: 'L' }
      ] }
    ]
  },
  {
    id: 'h03-pins-fr-scan', split: 'holdout', template: 'T6', lang: 'fr', kind: 'scan-pdf', units: 'conventional',
    lab: 'pins', patient: 'rami', doctor: 'Dr Karim Nassar (fictif)', accession: '25-PIN-00981',
    collected: { date: '2025-01-12', time: '08:20' }, reported: { date: '2025-01-13', time: '09:00' },
    previousDate: '2024-07-03',
    cases: ['Scan PDF, French mass units (g/L, mg/L)', 'Qualitative result (Négatif)', 'Previous results printed inline (unseen layout)'],
    scan: { angle: -0.9, seed: 44 },
    sections: [
      { title: 'BIOCHIMIE SANGUINE', rows: [
        { label: 'Glycémie à jeun', value: '0,97', unit: 'g/L', ref: '0,70 - 1,10', prev: { value: '0,92' } },
        { label: 'Urée', value: '0,32', unit: 'g/L', ref: '0,15 - 0,45', prev: null },
        { label: 'Créatinine', value: '9,8', unit: 'mg/L', ref: '7,0 - 12,0', prev: { value: '10,1' } },
        { label: 'Cholestérol total', value: '1,94', unit: 'g/L', ref: '< 2,00', prev: { value: '2,08', fk: 'H' } },
        { label: 'Triglycérides', value: '1,12', unit: 'g/L', ref: '< 1,50', prev: null }
      ] },
      { title: 'SÉROLOGIE', rows: [
        { label: 'Antigène HBs', value: 'Négatif', unit: '', ref: 'Négatif', prev: null }
      ] }
    ]
  },
  {
    id: 'h04-tallet-ar-scan-si', split: 'holdout', template: 'T7', lang: 'ar', kind: 'scan-pdf', units: 'SI',
    lab: 'tallet', patient: 'rami', doctor: 'د. كريم نصار (اسم مختلق)', accession: 'TW-25-6631',
    collected: { date: '2025-10-27', time: '07:30' }, reported: { date: '2025-10-27', time: '13:15' },
    previousDate: '2025-09-03',
    cases: ['Arabic scan PDF with Current / Previous columns (unseen layout)', 'SI units', 'Arabic flag words'],
    scan: { angle: 0.8, seed: 57 },
    sections: [
      { title: 'الكيمياء الحيوية', titleEn: 'Biochemistry', rows: [
        { label: 'Glucose (fasting)', alt: 'السكر الصيامي', value: '5.7', unit: 'mmol/L', ref: '3.9 - 5.6', fk: 'H', prev: { value: '5.4' } },
        { label: 'Creatinine', alt: 'الكرياتينين', value: '95', unit: 'µmol/L', ref: '62 - 115', prev: { value: '93' } },
        { label: 'Cholesterol, total', alt: 'الكولسترول', value: '5.0', unit: 'mmol/L', ref: '< 5.2', prev: { value: '5.3', fk: 'H' } },
        { label: 'Triglycerides', alt: 'الدهون الثلاثية', value: '1.38', unit: 'mmol/L', ref: '< 1.70', prev: { value: '1.42' } },
        { label: 'Ferritin', alt: 'الفيريتين', value: '62', unit: 'µg/L', ref: '30 - 400', prev: { value: '47' } },
        { label: 'Vitamin D, 25-OH', alt: 'فيتامين د', value: '58', unit: 'nmol/L', ref: '75 - 250', fk: 'L', prev: null }
      ] }
    ]
  },
  {
    id: 'h05-tallet-ar-photo-family', split: 'holdout', template: 'T7', lang: 'ar', kind: 'photo-png', units: 'conventional',
    lab: 'tallet', patient: 'nour', doctor: 'د. كريم نصار (اسم مختلق)', accession: 'TW-25-7012',
    collected: { date: '2025-11-14', time: '09:50' }, reported: { date: '2025-11-14', time: '14:00' },
    previousDate: '2025-06-20',
    cases: ['Family-member report (Nour Haddad) as a phone photo', 'Qualitative results (Negative, Trace)'],
    photo: { angle: -2.3, persp: 0.05, skew: 10, light: [0.7, 0.15], blur: 0.8, seed: 105 },
    sections: [
      { title: 'تعداد الدم والحديد', titleEn: 'Blood count and iron', rows: [
        { label: 'Hemoglobin', alt: 'الهيموغلوبين', value: '11.6', unit: 'g/dL', ref: '12.0 - 15.5', fk: 'L', prev: { value: '12.1' } },
        { label: 'Ferritin', alt: 'الفيريتين', value: '15', unit: 'ng/mL', ref: '13 - 150', prev: { value: '23' } }
      ] },
      { title: 'فحص البول', titleEn: 'Urinalysis', rows: [
        { label: 'Protein', alt: 'البروتين', value: 'Trace', unit: '', ref: 'Negative', fk: 'A', prev: null },
        { label: 'Glucose (urine)', alt: 'السكر في البول', value: 'Negative', unit: '', ref: 'Negative', prev: null },
        { label: 'Nitrite', alt: 'النتريت', value: 'Negative', unit: '', ref: 'Negative', prev: null }
      ] }
    ]
  },
  {
    id: 'h06-pins-fr-text-critical', split: 'holdout', template: 'T6', lang: 'fr', kind: 'text-pdf', units: 'conventional',
    lab: 'pins', patient: 'rami', doctor: 'Dr Karim Nassar (fictif)', accession: '25-PIN-04107',
    collected: { date: '2025-06-03', time: '11:40' }, reported: { date: '2025-06-03', time: '13:05' },
    previousDate: '2025-01-12',
    ambiguousDate: { printed: '03/06/2025', meaning: 'DD/MM/YYYY: 3 June 2025 (could be misread as 6 March)' },
    cases: ['Critical flag with urgent lab comment (unseen layout)', 'Table runs across two pages', 'Thousands separated by spaces'],
    comments: [{ urgent: true, text: 'VALEUR CRITIQUE : glycémie 4,52 g/L. Résultat communiqué par téléphone au Dr Nassar à 12h58. Contrôle urgent recommandé.' }],
    sections: [
      { title: 'BIOCHIMIE SANGUINE', rows: [
        { label: 'Glycémie', value: '4,52', unit: 'g/L', ref: '0,70 - 1,40', fk: 'HH', prev: { value: '0,97' } },
        { label: 'Urée', value: '0,41', unit: 'g/L', ref: '0,15 - 0,45', prev: { value: '0,32' } },
        { label: 'Créatinine', value: '10,6', unit: 'mg/L', ref: '7,0 - 12,0', prev: { value: '9,8' } },
        { label: 'Sodium', value: '134', unit: 'mmol/L', ref: '136 - 145', fk: 'L', prev: null },
        { label: 'Potassium', value: '4,4', unit: 'mmol/L', ref: '3,5 - 5,1', prev: null },
        { label: 'Chlore', value: '99', unit: 'mmol/L', ref: '98 - 107', prev: null },
        { label: 'Bicarbonates', value: '22', unit: 'mmol/L', ref: '22 - 29', prev: null },
        { label: 'Cholestérol total', value: '1,88', unit: 'g/L', ref: '< 2,00', prev: { value: '1,94' }, brk: true },
        { label: 'Triglycérides', value: '1,35', unit: 'g/L', ref: '< 1,50', prev: { value: '1,12' } },
        { label: 'Acide urique', value: '61', unit: 'mg/L', ref: '35 - 72', prev: null },
        { label: 'Hémoglobine glyquée', value: '8,9', unit: '%', ref: '4,0 - 6,0', fk: 'H', prev: null }
      ] },
      { title: 'HÉMATOLOGIE', rows: [
        { label: 'Leucocytes', value: '8 300', unit: '/mm³', ref: '4 000 - 10 000', prev: null },
        { label: 'Hématies', value: '4,95', unit: 'M/mm³', ref: '4,50 - 5,80', prev: null },
        { label: 'Hémoglobine', value: '14,8', unit: 'g/dL', ref: '13,0 - 17,0', prev: null },
        { label: 'Hématocrite', value: '44,0', unit: '%', ref: '40,0 - 52,0', prev: null },
        { label: 'VGM', value: '88,9', unit: 'fL', ref: '80,0 - 100,0', prev: null },
        { label: 'Plaquettes', value: '254 000', unit: '/mm³', ref: '150 000 - 400 000', prev: null }
      ] }
    ]
  }
];
