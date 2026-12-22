// Seed catalogue of common blood, urine, semen and stool tests (one identity per biomarker), aimed at what
// Lebanese labs print in English and French reports. Clinically distinct measurements are separate tests
// (absolute vs % differentials, fasting vs random glucose, total vs free, standard vs high-sensitivity
// troponin, IgG vs IgM antibodies, spot vs 24-hour urine, serum vs urine).
// LOINC: a code is given only when it was checked, and then loincVerified is true. Codes were verified on
// 2026-12-12 with tools/catalogue/verify-loinc.mjs, which looks each code up in the NLM Clinical Table
// Search Service (LOINC content) and prints its long common name; a code was kept only when that name fits
// the test (analyte, specimen, and mass/moles/units/count/percent property matching defaultUnit), preferring
// the generic serum/plasma, non-method-specific code. Re-run the tool after changing any code.
// Ids are stored in users' databases: never rename or remove an id, name or alias (the seeder never
// deletes aliases). Bare labels that are ambiguous between two tests (e.g. "Troponin I", "CK-MB") are
// deliberately left off both, so the matcher offers both instead of guessing.
import type { Lang, TestDef } from '../../shared/types'

type Spec = TestDef['specimen']
type Kind = TestDef['kind']
type A = [string, Lang]

function t(
  id: string,
  name: string,
  description: string,
  category: string,
  specimen: Spec,
  kind: Kind,
  defaultUnit: string | null,
  loinc: string | null,
  icon: string,
  aliases: A[]
): TestDef {
  return {
    id,
    name,
    description,
    category,
    specimen,
    kind,
    defaultUnit,
    loinc,
    loincVerified: loinc !== null, // every code kept here has been checked (see the header)
    icon,
    aliases: aliases.map(([text, lang]) => ({ text, lang }))
  }
}

const Q: Kind = 'quantitative'
const QL: Kind = 'qualitative'

export const CATALOGUE: TestDef[] = [
  // ---- Complete blood count ----
  t('wbc', 'White blood cells', 'Cells that fight infection', 'Blood count', 'whole-blood', Q, '10*3/uL', '6690-2', 'blood', [['WBC', 'en'], ['Leukocytes', 'en'], ['Globules blancs', 'fr'], ['Leucocytes', 'fr'], ['GB', 'fr'], ['كريات الدم البيضاء', 'ar']]),
  t('rbc', 'Red blood cells', 'Cells that carry oxygen', 'Blood count', 'whole-blood', Q, '10*6/uL', '789-8', 'blood', [['RBC', 'en'], ['Erythrocytes', 'en'], ['Globules rouges', 'fr'], ['Hématies', 'fr'], ['GR', 'fr'], ['كريات الدم الحمراء', 'ar']]),
  t('haemoglobin', 'Haemoglobin', 'Oxygen-carrying protein in red cells', 'Blood count', 'whole-blood', Q, 'g/dL', '718-7', 'blood', [['Hemoglobin', 'en'], ['Hb', 'en'], ['Hgb', 'en'], ['Hémoglobine', 'fr'], ['Hemoglobine', 'fr'], ['خضاب الدم', 'ar'], ['الهيموغلوبين', 'ar']]),
  t('haematocrit', 'Haematocrit', 'Share of blood made of red cells', 'Blood count', 'whole-blood', Q, '%', '4544-3', 'percent', [['Hematocrit', 'en'], ['Hct', 'en'], ['PCV', 'en'], ['Hématocrite', 'fr'], ['Ht', 'fr'], ['الهيماتوكريت', 'ar']]),
  t('mcv', 'MCV', 'Average size of red cells', 'Blood count', 'whole-blood', Q, 'fL', '787-2', 'blood', [['Mean corpuscular volume', 'en'], ['VGM', 'fr'], ['Volume globulaire moyen', 'fr'], ['متوسط حجم الكرية', 'ar']]),
  t('mch', 'MCH', 'Average haemoglobin per red cell', 'Blood count', 'whole-blood', Q, 'pg', '785-6', 'blood', [['Mean corpuscular hemoglobin', 'en'], ['TCMH', 'fr'], ['Teneur corpusculaire moyenne en hémoglobine', 'fr']]),
  t('mchc', 'MCHC', 'Haemoglobin concentration in red cells', 'Blood count', 'whole-blood', Q, 'g/dL', '786-4', 'blood', [['Mean corpuscular hemoglobin concentration', 'en'], ['CCMH', 'fr']]),
  t('rdw', 'RDW', 'How much red cell size varies', 'Blood count', 'whole-blood', Q, '%', '788-0', 'percent', [['Red cell distribution width', 'en'], ['RDW-CV', 'en'], ["IDR", 'fr'], ["Indice de distribution des globules rouges", 'fr']]),
  t('platelets', 'Platelets', 'Cells that help blood clot', 'Blood count', 'whole-blood', Q, '10*3/uL', '777-3', 'blood', [['PLT', 'en'], ['Platelet count', 'en'], ['Plaquettes', 'fr'], ['الصفائح الدموية', 'ar']]),
  t('mpv', 'MPV', 'Average platelet size', 'Blood count', 'whole-blood', Q, 'fL', '32623-1', 'blood', [['Mean platelet volume', 'en'], ['VPM', 'fr'], ['Volume plaquettaire moyen', 'fr']]),
  t('neutrophils-abs', 'Neutrophils, absolute', 'Count of the main infection-fighting cells', 'Blood count', 'whole-blood', Q, '10*3/uL', '751-8', 'blood', [['ANC', 'en'], ['Neutrophils #', 'en'], ['Polynucléaires neutrophiles', 'fr'], ['PNN', 'fr'], ['NEUT#', 'en']]),
  t('neutrophils-pct', 'Neutrophils, %', 'Share of white cells that are neutrophils', 'Blood count', 'whole-blood', Q, '%', '770-8', 'percent', [['Neutrophils %', 'en'], ['Neutrophiles %', 'fr'], ['العدلات %', 'ar'], ['NEUT%', 'en']]),
  t('lymphocytes-abs', 'Lymphocytes, absolute', 'Count of immune cells that make antibodies', 'Blood count', 'whole-blood', Q, '10*3/uL', '731-0', 'blood', [['Lymphocytes #', 'en'], ['Lymphocytes', 'fr'], ['LYMPH#', 'en'], ['LYM#', 'en']]),
  t('lymphocytes-pct', 'Lymphocytes, %', 'Share of white cells that are lymphocytes', 'Blood count', 'whole-blood', Q, '%', '736-9', 'percent', [['Lymphocytes %', 'en'], ['Lymphocytes %', 'fr'], ['اللمفاويات %', 'ar'], ['LYMPH%', 'en'], ['LYM%', 'en']]),
  t('monocytes-abs', 'Monocytes, absolute', 'Count of cells that clear debris', 'Blood count', 'whole-blood', Q, '10*3/uL', '742-7', 'blood', [['Monocytes #', 'en'], ['Monocytes', 'fr'], ['MONO#', 'en']]),
  t('monocytes-pct', 'Monocytes, %', 'Share of white cells that are monocytes', 'Blood count', 'whole-blood', Q, '%', '5905-5', 'percent', [['Monocytes %', 'en'], ['Monocytes %', 'fr'], ['MONO%', 'en']]),
  t('eosinophils-abs', 'Eosinophils, absolute', 'Count of cells linked to allergy', 'Blood count', 'whole-blood', Q, '10*3/uL', '711-2', 'blood', [['Eosinophils #', 'en'], ['Polynucléaires éosinophiles', 'fr'], ['EO#', 'en'], ['EOS#', 'en']]),
  t('eosinophils-pct', 'Eosinophils, %', 'Share of white cells that are eosinophils', 'Blood count', 'whole-blood', Q, '%', '713-8', 'percent', [['Eosinophils %', 'en'], ['Éosinophiles %', 'fr'], ['EO%', 'en'], ['EOS%', 'en']]),
  t('basophils-abs', 'Basophils, absolute', 'Count of the rarest white cells', 'Blood count', 'whole-blood', Q, '10*3/uL', '704-7', 'blood', [['Basophils #', 'en'], ['Polynucléaires basophiles', 'fr'], ['BASO#', 'en']]),
  t('basophils-pct', 'Basophils, %', 'Share of white cells that are basophils', 'Blood count', 'whole-blood', Q, '%', '706-2', 'percent', [['Basophils %', 'en'], ['Basophiles %', 'fr'], ['BASO%', 'en']]),
  t('reticulocytes-pct', 'Reticulocytes, %', 'Young red cells, a sign of new production', 'Blood count', 'whole-blood', Q, '%', '4679-7', 'percent', [['Retic', 'en'], ['Réticulocytes', 'fr']]),
  t('esr', 'ESR', 'General sign of inflammation', 'Inflammation', 'whole-blood', Q, 'mm/h', '4537-7', 'activity', [['Sed rate', 'en'], ['Erythrocyte sedimentation rate', 'en'], ['VS', 'fr'], ['Vitesse de sédimentation', 'fr'], ['سرعة التثفل', 'ar']]),

  // ---- Glucose and diabetes ----
  t('glucose-fasting', 'Glucose, fasting', 'Blood sugar after not eating', 'Diabetes', 'serum', Q, 'mg/dL', '1558-6', 'cube', [['Fasting blood sugar', 'en'], ['FBS', 'en'], ['FBG', 'en'], ['Glycémie à jeun', 'fr'], ['Glycemie a jeun', 'fr'], ['سكر الدم الصيامي', 'ar'], ['السكر صائم', 'ar']]),
  t('glucose-random', 'Glucose, random', 'Blood sugar at any time of day', 'Diabetes', 'serum', Q, 'mg/dL', '2345-7', 'cube', [['Random blood sugar', 'en'], ['RBS', 'en'], ['Glucose', 'en'], ['Glycémie', 'fr'], ['سكر الدم العشوائي', 'ar']]),
  t('hba1c', 'HbA1c', 'Average blood sugar over about 3 months', 'Diabetes', 'whole-blood', Q, '%', '4548-4', 'percent', [['Glycated hemoglobin', 'en'], ['A1c', 'en'], ['Hémoglobine glyquée', 'fr'], ['HbA1c', 'fr'], ['الهيموغلوبين السكري', 'ar']]),
  t('insulin-fasting', 'Insulin, fasting', 'Hormone that lowers blood sugar', 'Diabetes', 'serum', Q, 'u[IU]/mL', '20448-7', 'flask', [['Insulin', 'en'], ['Insuline à jeun', 'fr'], ['Insulinémie', 'fr'], ['الأنسولين', 'ar']]),

  // ---- Kidney and electrolytes ----
  t('creatinine', 'Creatinine', 'Waste product cleared by the kidneys', 'Kidney', 'serum', Q, 'mg/dL', '2160-0', 'kidney', [['Creat', 'en'], ['Créatinine', 'fr'], ['Créatininémie', 'fr'], ['الكرياتينين', 'ar']]),
  t('egfr', 'eGFR', 'Estimated kidney filtering rate', 'Kidney', 'serum', Q, 'mL/min/{1.73_m2}', '98979-8', 'kidney', [['Estimated GFR', 'en'], ['DFG estimé', 'fr'], ['DFGe', 'fr'], ['معدل الترشيح الكبيبي', 'ar']]),
  t('urea', 'Urea', 'Waste product from protein', 'Kidney', 'serum', Q, 'mg/dL', '3091-6', 'kidney', [['Urea', 'en'], ['Urée', 'fr'], ['Urémie', 'fr'], ['اليوريا', 'ar']]),
  t('bun', 'Urea nitrogen (BUN)', 'Nitrogen part of urea in the blood', 'Kidney', 'serum', Q, 'mg/dL', '3094-0', 'kidney', [['BUN', 'en'], ['Blood urea nitrogen', 'en'], ["Azote uréique", 'fr']]),
  t('uric-acid', 'Uric acid', 'Waste product linked to gout', 'Kidney', 'serum', Q, 'mg/dL', '3084-1', 'kidney', [['Urate', 'en'], ['Acide urique', 'fr'], ['Uricémie', 'fr'], ['حمض اليوريك', 'ar']]),
  t('sodium', 'Sodium', 'Salt balance in the blood', 'Electrolytes', 'serum', Q, 'mmol/L', '2951-2', 'beaker', [['Na', 'en'], ['Na+', 'en'], ['Natrémie', 'fr'], ['الصوديوم', 'ar']]),
  t('potassium', 'Potassium', 'Mineral that keeps nerves and heart working', 'Electrolytes', 'serum', Q, 'mmol/L', '2823-3', 'beaker', [['K', 'en'], ['K+', 'en'], ['Kaliémie', 'fr'], ['البوتاسيوم', 'ar']]),
  t('chloride', 'Chloride', 'Salt partner of sodium', 'Electrolytes', 'serum', Q, 'mmol/L', '2075-0', 'beaker', [['Cl', 'en'], ['Chlorémie', 'fr'], ['Chlore', 'fr'], ['الكلورايد', 'ar']]),
  t('bicarbonate', 'Bicarbonate', 'Acid-base balance of the blood', 'Electrolytes', 'serum', Q, 'mmol/L', '2028-9', 'beaker', [['CO2', 'en'], ['HCO3', 'en'], ['Total CO2', 'en'], ['Bicarbonates', 'fr'], ['Réserve alcaline', 'fr']]),
  t('calcium', 'Calcium', 'Mineral for bones, nerves and muscles', 'Electrolytes', 'serum', Q, 'mg/dL', '17861-6', 'beaker', [['Ca', 'en'], ['Calcémie', 'fr'], ['الكالسيوم', 'ar']]),
  t('magnesium', 'Magnesium', 'Mineral for muscles and nerves', 'Electrolytes', 'serum', Q, 'mg/dL', '19123-9', 'beaker', [['Mg', 'en'], ['Magnésémie', 'fr'], ['المغنيسيوم', 'ar']]),
  t('phosphorus', 'Phosphorus', 'Mineral for bones and energy', 'Electrolytes', 'serum', Q, 'mg/dL', '2777-1', 'beaker', [['Phosphate', 'en'], ['P', 'en'], ['Phosphore', 'fr'], ['Phosphorémie', 'fr'], ['الفوسفور', 'ar']]),

  // ---- Proteins and liver ----
  t('total-protein', 'Total protein', 'All proteins in the blood', 'Liver', 'serum', Q, 'g/dL', '2885-2', 'liver', [['Protein, total', 'en'], ['Protéines totales', 'fr'], ['Protidémie', 'fr'], ['البروتين الكلي', 'ar']]),
  t('albumin', 'Albumin', 'Main blood protein, made by the liver', 'Liver', 'serum', Q, 'g/dL', '1751-7', 'liver', [['Alb', 'en'], ['Albumine', 'fr'], ['الألبومين', 'ar']]),
  t('alt', 'ALT', 'Liver enzyme', 'Liver', 'serum', Q, 'U/L', '1742-6', 'liver', [['SGPT', 'en'], ['Alanine aminotransferase', 'en'], ['ALAT', 'fr'], ['ALAT (SGPT)', 'fr'], ['TGP', 'fr'], ['إنزيم ALT', 'ar']]),
  t('ast', 'AST', 'Enzyme found in liver and muscle', 'Liver', 'serum', Q, 'U/L', '1920-8', 'liver', [['SGOT', 'en'], ['Aspartate aminotransferase', 'en'], ['ASAT', 'fr'], ['ASAT (SGOT)', 'fr'], ['TGO', 'fr']]),
  t('alp', 'Alkaline phosphatase', 'Enzyme from liver and bone', 'Liver', 'serum', Q, 'U/L', '6768-6', 'liver', [['ALP', 'en'], ['Alk phos', 'en'], ['PAL', 'fr'], ['Phosphatases alcalines', 'fr'], ['الفوسفاتاز القلوي', 'ar']]),
  t('ggt', 'GGT', 'Liver enzyme linked to bile flow and alcohol', 'Liver', 'serum', Q, 'U/L', '2324-2', 'liver', [['Gamma GT', 'en'], ['Gamma-glutamyl transferase', 'en'], ['GGT', 'fr'], ['Gamma-GT', 'fr']]),
  t('bilirubin-total', 'Bilirubin, total', 'Yellow pigment cleared by the liver', 'Liver', 'serum', Q, 'mg/dL', '1975-2', 'liver', [['T. Bili', 'en'], ['Total bilirubin', 'en'], ['Bilirubine totale', 'fr'], ['البيليروبين الكلي', 'ar']]),
  t('bilirubin-direct', 'Bilirubin, direct', 'Bilirubin already processed by the liver', 'Liver', 'serum', Q, 'mg/dL', '1968-7', 'liver', [['D. Bili', 'en'], ['Conjugated bilirubin', 'en'], ['Bilirubine directe', 'fr'], ['Bilirubine conjuguée', 'fr']]),
  t('bilirubin-indirect', 'Bilirubin, indirect', 'Bilirubin not yet processed by the liver', 'Liver', 'serum', Q, 'mg/dL', '1971-1', 'liver', [['Unconjugated bilirubin', 'en'], ['Bilirubine indirecte', 'fr'], ['Bilirubine libre', 'fr']]),
  t('ldh', 'LDH', 'Enzyme released when cells are damaged', 'Liver', 'serum', Q, 'U/L', '2532-0', 'flask', [['Lactate dehydrogenase', 'en'], ['LDH', 'fr'], ['Lactate déshydrogénase', 'fr']]),
  t('ck', 'Creatine kinase', 'Muscle enzyme', 'Muscle', 'serum', Q, 'U/L', '2157-6', 'activity', [['CK', 'en'], ['CPK', 'en'], ['Créatine kinase', 'fr'], ['CPK', 'fr']]),
  t('amylase', 'Amylase', 'Digestive enzyme from the pancreas', 'Pancreas', 'serum', Q, 'U/L', '1798-8', 'flask', [['Amylase', 'en'], ['Amylasémie', 'fr'], ['الأميلاز', 'ar']]),
  t('lipase', 'Lipase', 'Fat-digesting enzyme from the pancreas', 'Pancreas', 'serum', Q, 'U/L', '3040-3', 'flask', [['Lipase', 'en'], ['Lipasémie', 'fr'], ['الليباز', 'ar']]),

  // ---- Lipids ----
  t('cholesterol-total', 'Cholesterol, total', 'All cholesterol in the blood', 'Lipids', 'serum', Q, 'mg/dL', '2093-3', 'heart', [['Total cholesterol', 'en'], ['TC', 'en'], ['Cholestérol total', 'fr'], ['الكوليسترول الكلي', 'ar']]),
  t('ldl', 'LDL cholesterol', 'Cholesterol that can build up in arteries', 'Lipids', 'serum', Q, 'mg/dL', '2089-1', 'heart', [['LDL', 'en'], ['LDL-C', 'en'], ['Cholestérol LDL', 'fr'], ['LDL-cholestérol', 'fr'], ['الكوليسترول الضار', 'ar']]),
  t('hdl', 'HDL cholesterol', 'Cholesterol carried away from arteries', 'Lipids', 'serum', Q, 'mg/dL', '2085-9', 'heart', [['HDL', 'en'], ['HDL-C', 'en'], ['Cholestérol HDL', 'fr'], ['HDL-cholestérol', 'fr'], ['الكوليسترول النافع', 'ar']]),
  t('triglycerides', 'Triglycerides', 'Main type of fat in the blood', 'Lipids', 'serum', Q, 'mg/dL', '2571-8', 'droplet', [['TG', 'en'], ['Trigs', 'en'], ['Triglycérides', 'fr'], ['الدهون الثلاثية', 'ar']]),
  t('non-hdl', 'Non-HDL cholesterol', 'All cholesterol except HDL', 'Lipids', 'serum', Q, 'mg/dL', '43396-1', 'heart', [['Non-HDL-C', 'en'], ['Cholestérol non-HDL', 'fr']]),
  t('apob', 'Apolipoprotein B', 'Count of particles that carry LDL', 'Lipids', 'serum', Q, 'mg/dL', '1884-6', 'heart', [['ApoB', 'en'], ['Apo B', 'en'], ['Apolipoprotéine B', 'fr']]),
  t('lpa', 'Lipoprotein(a)', 'Inherited cholesterol particle', 'Lipids', 'serum', Q, 'mg/dL', '10835-7', 'heart', [['Lp(a)', 'en'], ['Lipoprotéine (a)', 'fr']]),

  // ---- Iron ----
  t('iron', 'Iron', 'Iron circulating in the blood', 'Iron', 'serum', Q, 'ug/dL', '2498-4', 'droplet', [['Serum iron', 'en'], ['Fe', 'en'], ['Fer sérique', 'fr'], ['Sidérémie', 'fr'], ['الحديد', 'ar']]),
  t('tibc', 'TIBC', 'How much iron the blood can carry', 'Iron', 'serum', Q, 'ug/dL', '2500-7', 'droplet', [['Total iron binding capacity', 'en'], ['CTF', 'fr'], ['Capacité totale de fixation du fer', 'fr']]),
  t('transferrin', 'Transferrin', 'Protein that carries iron', 'Iron', 'serum', Q, 'mg/dL', '3034-6', 'droplet', [['Transferrin', 'en'], ['Transferrine', 'fr'], ['الترانسفيرين', 'ar']]),
  t('transferrin-saturation', 'Transferrin saturation', 'Share of iron carriers that are loaded', 'Iron', 'serum', Q, '%', '2502-3', 'percent', [['TSAT', 'en'], ['Iron saturation', 'en'], ['Coefficient de saturation de la transferrine', 'fr'], ['CST', 'fr']]),
  t('ferritin', 'Ferritin', 'Iron storage protein', 'Iron', 'serum', Q, 'ng/mL', '2276-4', 'droplet', [['Ferritin', 'en'], ['Ferritine', 'fr'], ['Ferritinémie', 'fr'], ['الفيريتين', 'ar']]),

  // ---- Thyroid ----
  t('tsh', 'TSH', 'Hormone that tells the thyroid to work', 'Thyroid', 'serum', Q, 'm[IU]/L', '3016-3', 'thyroid', [['Thyroid stimulating hormone', 'en'], ['Thyrotropin', 'en'], ['TSH us', 'fr'], ['TSH ultrasensible', 'fr'], ['الهرمون المنبه للدرقية', 'ar']]),
  t('ft4', 'Free T4', 'Main thyroid hormone, unbound', 'Thyroid', 'serum', Q, 'ng/dL', '3024-7', 'thyroid', [['FT4', 'en'], ['Free thyroxine', 'en'], ['T4 libre', 'fr'], ['T4L', 'fr'], ['الثيروكسين الحر', 'ar']]),
  t('ft3', 'Free T3', 'Active thyroid hormone, unbound', 'Thyroid', 'serum', Q, 'pg/mL', '3051-0', 'thyroid', [['FT3', 'en'], ['Free triiodothyronine', 'en'], ['T3 libre', 'fr'], ['T3L', 'fr']]),
  t('t4-total', 'T4, total', 'All thyroxine, bound and free', 'Thyroid', 'serum', Q, 'ug/dL', '3026-2', 'thyroid', [['Total T4', 'en'], ['Thyroxine', 'en'], ['T4 totale', 'fr']]),
  t('t3-total', 'T3, total', 'All triiodothyronine, bound and free', 'Thyroid', 'serum', Q, 'ng/dL', '3053-6', 'thyroid', [['Total T3', 'en'], ['T3 totale', 'fr']]),
  t('anti-tpo', 'Anti-TPO antibodies', 'Antibodies against the thyroid', 'Thyroid', 'serum', Q, '[IU]/mL', '8099-4', 'thyroid', [['TPO Ab', 'en'], ['Thyroid peroxidase antibodies', 'en'], ['Anticorps anti-TPO', 'fr'], ['Anti-thyroperoxydase', 'fr']]),

  // ---- Vitamins ----
  t('vitamin-d', 'Vitamin D, 25-OH', 'Body’s vitamin D store', 'Vitamins', 'serum', Q, 'ng/mL', '62292-8', 'sun', [['25-OH Vitamin D', 'en'], ['25(OH)D', 'en'], ['Vitamin D total', 'en'], ['25-OH Vitamine D', 'fr'], ['Vitamine D', 'fr'], ['فيتامين د', 'ar']]),
  t('vitamin-b12', 'Vitamin B12', 'Vitamin for nerves and red cells', 'Vitamins', 'serum', Q, 'pg/mL', '2132-9', 'pill', [['B12', 'en'], ['Cobalamin', 'en'], ['Vitamine B12', 'fr'], ['Cobalamine', 'fr'], ['فيتامين ب12', 'ar']]),
  t('folate', 'Folate', 'Vitamin B9, for new cells', 'Vitamins', 'serum', Q, 'ng/mL', '2284-8', 'pill', [['Folic acid', 'en'], ['Vitamin B9', 'en'], ['Folates', 'fr'], ['Acide folique', 'fr'], ['حمض الفوليك', 'ar']]),

  // ---- Hormones ----
  t('testosterone-total', 'Testosterone, total', 'Main male hormone, bound and free', 'Hormones', 'serum', Q, 'ng/dL', '2986-8', 'flask', [['Total testosterone', 'en'], ['Testostérone totale', 'fr'], ['التستوستيرون الكلي', 'ar']]),
  t('testosterone-free', 'Testosterone, free', 'Testosterone not bound to proteins', 'Hormones', 'serum', Q, 'pg/mL', '2991-8', 'flask', [['Free testosterone', 'en'], ['Testostérone libre', 'fr'], ['التستوستيرون الحر', 'ar']]),
  t('shbg', 'SHBG', 'Protein that binds sex hormones', 'Hormones', 'serum', Q, 'nmol/L', '13967-5', 'flask', [['Sex hormone binding globulin', 'en'], ['SHBG', 'fr'], ['TeBG', 'fr']]),
  t('estradiol', 'Oestradiol', 'Main female hormone', 'Hormones', 'serum', Q, 'pg/mL', '2243-4', 'flask', [['Estradiol', 'en'], ['E2', 'en'], ['Œstradiol', 'fr'], ['Estradiol', 'fr'], ['الإستراديول', 'ar']]),
  t('progesterone', 'Progesterone', 'Hormone of the menstrual cycle and pregnancy', 'Hormones', 'serum', Q, 'ng/mL', '2839-9', 'flask', [['Progesterone', 'en'], ['Progestérone', 'fr'], ['البروجسترون', 'ar']]),
  t('lh', 'LH', 'Pituitary hormone for the ovaries and testes', 'Hormones', 'serum', Q, 'm[IU]/mL', '10501-5', 'flask', [['Luteinizing hormone', 'en'], ['Hormone lutéinisante', 'fr']]),
  t('fsh', 'FSH', 'Pituitary hormone for fertility', 'Hormones', 'serum', Q, 'm[IU]/mL', '15067-2', 'flask', [['Follicle stimulating hormone', 'en'], ['Hormone folliculo-stimulante', 'fr']]),
  t('prolactin', 'Prolactin', 'Pituitary hormone for milk production', 'Hormones', 'serum', Q, 'ng/mL', '2842-3', 'flask', [['PRL', 'en'], ['Prolactine', 'fr'], ['البرولاكتين', 'ar']]),
  t('cortisol', 'Cortisol', 'Stress hormone', 'Hormones', 'serum', Q, 'ug/dL', '2143-6', 'flask', [['Cortisol AM', 'en'], ['Cortisolémie', 'fr'], ['الكورتيزول', 'ar']]),
  t('dhea-s', 'DHEA-S', 'Adrenal hormone', 'Hormones', 'serum', Q, 'ug/dL', '2191-5', 'flask', [['DHEA sulfate', 'en'], ['SDHEA', 'fr'], ['Sulfate de DHEA', 'fr']]),
  t('psa-total', 'PSA, total', 'Prostate protein', 'Hormones', 'serum', Q, 'ng/mL', '2857-1', 'flask', [['PSA', 'en'], ['Prostate specific antigen', 'en'], ['PSA total', 'fr'], ['Antigène prostatique spécifique', 'fr']]),
  t('psa-free', 'PSA, free', 'Unbound share of the prostate protein', 'Hormones', 'serum', Q, 'ng/mL', '10886-0', 'flask', [['Free PSA', 'en'], ['PSA libre', 'fr']]),

  // ---- Inflammation and heart ----
  t('crp', 'CRP', 'Sign of inflammation or infection', 'Inflammation', 'serum', Q, 'mg/L', '1988-5', 'activity', [['C-reactive protein', 'en'], ['Protéine C réactive', 'fr'], ['CRP', 'fr'], ['البروتين التفاعلي C', 'ar']]),
  t('hs-crp', 'hs-CRP', 'Sensitive CRP used for heart risk', 'Inflammation', 'serum', Q, 'mg/L', '30522-7', 'activity', [['High sensitivity CRP', 'en'], ['CRP ultrasensible', 'fr'], ['CRP us', 'fr'], ['High sensitivity C-reactive protein', 'en'], ['Protéine C réactive ultrasensible', 'fr']]),
  t('homocysteine', 'Homocysteine', 'Amino acid linked to B vitamins', 'Heart', 'plasma', Q, 'umol/L', '13965-9', 'heart', [['Hcy', 'en'], ['Homocystéine', 'fr']]),
  t('nt-probnp', 'NT-proBNP', 'Heart strain marker', 'Heart', 'plasma', Q, 'pg/mL', '33762-6', 'heart', [['NT-proBNP', 'en'], ['NT-proBNP', 'fr']]),

  // ---- Coagulation ----
  t('pt', 'Prothrombin time', 'Time for blood to clot', 'Coagulation', 'plasma', Q, 's', '5902-2', 'activity', [['PT', 'en'], ['Temps de Quick', 'fr'], ['TQ', 'fr'], ['زمن البروثرومبين', 'ar']]),
  t('inr', 'INR', 'Standardised clotting time', 'Coagulation', 'plasma', Q, '{INR}', '6301-6', 'activity', [['International normalized ratio', 'en'], ['INR', 'fr']]),
  t('pt-activity', 'Prothrombin activity', 'Clotting activity as a percentage', 'Coagulation', 'plasma', Q, '%', null, 'percent', [['PT %', 'en'], ['Taux de prothrombine', 'fr'], ['TP', 'fr']]),
  t('aptt', 'aPTT', 'Clotting time of another pathway', 'Coagulation', 'plasma', Q, 's', '14979-9', 'activity', [['PTT', 'en'], ['Activated partial thromboplastin time', 'en'], ['TCA', 'fr'], ['Temps de céphaline activée', 'fr']]),
  t('fibrinogen', 'Fibrinogen', 'Protein that forms clots', 'Coagulation', 'plasma', Q, 'mg/dL', '3255-7', 'activity', [['Fibrinogen', 'en'], ['Fibrinogène', 'fr']]),
  t('d-dimer', 'D-dimer', 'Fragment released when clots break down', 'Coagulation', 'plasma', Q, 'ng/mL', '48065-7', 'activity', [['D-dimer', 'en'], ['D-dimères', 'fr']]),

  // ---- Urine ----
  t('urine-colour', 'Urine colour', 'Colour of the urine sample', 'Urinalysis', 'urine', QL, null, '5778-6', 'beaker', [['Color', 'en'], ['Couleur', 'fr'], ['اللون', 'ar']]),
  t('urine-appearance', 'Urine appearance', 'Clear or cloudy', 'Urinalysis', 'urine', QL, null, '5767-9', 'beaker', [['Clarity', 'en'], ['Aspect', 'fr'], ['المظهر', 'ar']]),
  t('urine-specific-gravity', 'Urine specific gravity', 'How concentrated the urine is', 'Urinalysis', 'urine', Q, '1', '5811-5', 'beaker', [['SG', 'en'], ['Densité urinaire', 'fr'], ['Densité', 'fr'], ['الكثافة النوعية', 'ar']]),
  t('urine-ph', 'Urine pH', 'How acidic the urine is', 'Urinalysis', 'urine', Q, '[pH]', '5803-2', 'beaker', [['pH', 'en'], ['pH urinaire', 'fr'], ['درجة الحموضة', 'ar']]),
  t('urine-protein', 'Urine protein', 'Protein leaking into urine', 'Urinalysis', 'urine', QL, null, '20454-5', 'beaker', [['Protein (dipstick)', 'en'], ['Protéines urinaires', 'fr'], ['Protéinurie', 'fr'], ['البروتين في البول', 'ar']]),
  t('urine-glucose', 'Urine glucose', 'Sugar in urine', 'Urinalysis', 'urine', QL, null, '25428-4', 'beaker', [['Glucose (dipstick)', 'en'], ['Glucose urinaire', 'fr'], ['Glycosurie', 'fr'], ['السكر في البول', 'ar']]),
  t('urine-ketones', 'Urine ketones', 'Fat-burning by-products in urine', 'Urinalysis', 'urine', QL, null, '2514-8', 'beaker', [['Ketones', 'en'], ['Corps cétoniques', 'fr'], ['Cétonurie', 'fr'], ['الكيتونات', 'ar']]),
  t('urine-blood', 'Urine blood', 'Blood in urine', 'Urinalysis', 'urine', QL, null, '5794-3', 'beaker', [['Blood (dipstick)', 'en'], ['Hemoglobin (urine)', 'en'], ['Sang', 'fr'], ['Hématurie', 'fr'], ['الدم في البول', 'ar']]),
  t('urine-nitrite', 'Urine nitrite', 'Sign of some bladder infections', 'Urinalysis', 'urine', QL, null, '5802-4', 'beaker', [['Nitrite', 'en'], ['Nitrites', 'fr'], ['النتريت', 'ar']]),
  t('urine-leukocyte-esterase', 'Urine leukocyte esterase', 'Sign of white cells in urine', 'Urinalysis', 'urine', QL, null, '5799-2', 'beaker', [['Leukocyte esterase', 'en'], ['Leucocytes (bandelette)', 'fr'], ['Estérase leucocytaire', 'fr']]),
  t('urine-bilirubin', 'Urine bilirubin', 'Bilirubin in urine', 'Urinalysis', 'urine', QL, null, '5770-3', 'beaker', [['Bilirubin (urine)', 'en'], ['Bilirubine urinaire', 'fr']]),
  t('urine-urobilinogen', 'Urine urobilinogen', 'Bilirubin breakdown product in urine', 'Urinalysis', 'urine', QL, null, '5818-0', 'beaker', [['Urobilinogen', 'en'], ['Urobilinogène', 'fr']]),
  t('urine-acr', 'Urine albumin/creatinine ratio', 'Early sign of kidney strain', 'Kidney', 'urine', Q, 'mg/g', '9318-7', 'kidney', [['ACR', 'en'], ['UACR', 'en'], ['Microalbuminuria', 'en'], ['Rapport albumine/créatinine', 'fr'], ['Microalbuminurie', 'fr']]),

  // ---- Blood count extras ----
  t('nrbc-abs', 'Nucleated red cells, absolute', 'Count of immature red cells in the blood', 'Blood count', 'whole-blood', Q, '10*3/uL', '771-6', 'blood', [['NRBC #', 'en'], ['Nucleated RBC #', 'en'], ['Érythroblastes #', 'fr']]),
  t('nrbc-pct', 'Nucleated red cells, %', 'Immature red cells per 100 white cells', 'Blood count', 'whole-blood', Q, '%', '58413-6', 'percent', [['NRBC %', 'en'], ['NRBC/100 WBC', 'en'], ['Érythroblastes %', 'fr']]),
  t('reticulocytes-abs', 'Reticulocytes, absolute', 'Count of young red cells', 'Blood count', 'whole-blood', Q, '10*3/uL', '60474-4', 'blood', [['Reticulocytes #', 'en'], ['Absolute reticulocyte count', 'en'], ['Réticulocytes #', 'fr']]),
  t('pdw', 'PDW', 'How much platelet size varies', 'Blood count', 'whole-blood', Q, 'fL', '32207-3', 'blood', [['Platelet distribution width', 'en'], ['IDP', 'fr'], ['Indice de distribution plaquettaire', 'fr']]),
  t('plateletcrit', 'Plateletcrit', 'Share of blood made of platelets', 'Blood count', 'whole-blood', Q, '%', '51637-7', 'percent', [['Thrombocrite', 'fr']]),
  t('p-lcr', 'P-LCR', 'Share of platelets that are large', 'Blood count', 'whole-blood', Q, '%', '48386-7', 'percent', [['Platelet large cell ratio', 'en'], ['Taux de grandes plaquettes', 'fr']]),
  t('luc-pct', 'Large unstained cells, %', 'Share of white cells the analyser could not classify', 'Blood count', 'whole-blood', Q, '%', '26463-0', 'percent', [['LUC %', 'en'], ['LUC', 'en'], ['Grandes cellules non colorées', 'fr']]),
  t('ig-abs', 'Immature granulocytes, absolute', 'Count of young infection-fighting cells', 'Blood count', 'whole-blood', Q, '10*3/uL', '53115-2', 'blood', [['IG #', 'en'], ['Immature granulocytes #', 'en'], ['Granulocytes immatures #', 'fr']]),
  t('ig-pct', 'Immature granulocytes, %', 'Share of white cells that are young granulocytes', 'Blood count', 'whole-blood', Q, '%', '71695-1', 'percent', [['IG %', 'en'], ['Immature granulocytes %', 'en'], ['Granulocytes immatures %', 'fr']]),
  t('rdw-sd', 'RDW-SD', 'Spread of red cell sizes, in femtolitres', 'Blood count', 'whole-blood', Q, 'fL', null, 'blood', [['Red cell distribution width SD', 'en'], ['IDR-SD', 'fr']]),
  t('blood-group', 'Blood group', 'ABO blood type', 'Blood count', 'whole-blood', QL, null, '883-9', 'droplet', [['ABO group', 'en'], ['ABO blood group', 'en'], ['Groupe sanguin', 'fr'], ['Groupage ABO', 'fr']]),
  t('rh-factor', 'Rh factor', 'Rhesus D type, positive or negative', 'Blood count', 'whole-blood', QL, null, '10331-7', 'droplet', [['Rhesus', 'en'], ['Rh (D)', 'en'], ['Facteur Rhésus', 'fr'], ['Rhésus', 'fr']]),
  t('g6pd', 'G6PD', 'Red cell enzyme; low levels can cause anaemia after some foods or drugs', 'Blood count', 'whole-blood', Q, 'U/g{Hb}', '32546-4', 'blood', [['G-6-PD', 'en'], ['Glucose-6-phosphate dehydrogenase', 'en'], ['Glucose-6-phosphate déshydrogénase', 'fr'], ['G6PD quantitative', 'en']]),
  t('hba', 'Haemoglobin A', 'Normal adult haemoglobin, share of the total', 'Blood count', 'whole-blood', Q, '%', '4546-8', 'percent', [['Hb A', 'en'], ['HbA', 'en'], ['Hémoglobine A', 'fr']]),
  t('hba2', 'Haemoglobin A2', 'Minor adult haemoglobin, raised in thalassaemia trait', 'Blood count', 'whole-blood', Q, '%', '4551-8', 'percent', [['Hb A2', 'en'], ['HbA2', 'en'], ['Hémoglobine A2', 'fr']]),
  t('hbf', 'Haemoglobin F', 'Fetal haemoglobin, share of the total', 'Blood count', 'whole-blood', Q, '%', '4576-5', 'percent', [['Hb F', 'en'], ['HbF', 'en'], ['Fetal hemoglobin', 'en'], ['Hémoglobine F', 'fr'], ['Hémoglobine fœtale', 'fr']]),
  t('hbs', 'Haemoglobin S', 'Sickle haemoglobin, share of the total', 'Blood count', 'whole-blood', Q, '%', '4625-0', 'percent', [['Hb S', 'en'], ['HbS', 'en'], ['Sickle hemoglobin', 'en'], ['Hémoglobine S', 'fr']]),

  // ---- Coagulation extras ----
  t('bleeding-time', 'Bleeding time', 'Time for a small skin cut to stop bleeding', 'Coagulation', 'other', Q, 'min', '11067-6', 'activity', [['BT', 'en'], ['Temps de saignement', 'fr'], ['TS', 'fr']]),
  t('clotting-time', 'Clotting time', 'Time for a blood sample to clot in a tube', 'Coagulation', 'whole-blood', Q, 'min', '3183-1', 'activity', [['CT', 'en'], ['Coagulation time', 'en'], ['Temps de coagulation', 'fr']]),
  t('thrombin-time', 'Thrombin time', 'Time for the last clotting step', 'Coagulation', 'plasma', Q, 's', '3243-3', 'activity', [['TT', 'en'], ['Temps de thrombine', 'fr']]),
  t('antithrombin', 'Antithrombin', 'Natural protein that stops clots growing', 'Coagulation', 'plasma', Q, '%', '27811-9', 'activity', [['Antithrombin III', 'en'], ['AT III', 'en'], ['Antithrombine', 'fr'], ['Antithrombine III', 'fr']]),
  t('protein-c', 'Protein C', 'Natural protein that keeps clotting in check', 'Coagulation', 'plasma', Q, '%', '27818-4', 'activity', [['Protein C activity', 'en'], ['Protéine C', 'fr'], ['Activité protéine C', 'fr']]),
  t('protein-s-free', 'Protein S, free', 'Helper of protein C that keeps clotting in check', 'Coagulation', 'plasma', Q, '%', '27821-8', 'activity', [['Free protein S', 'en'], ['Protein S free antigen', 'en'], ['Protéine S libre', 'fr']]),

  // ---- Diabetes extras ----
  t('c-peptide', 'C-peptide', 'Shows how much insulin the body makes', 'Diabetes', 'serum', Q, 'ng/mL', '1986-9', 'flask', [['C peptide', 'en'], ['Peptide C', 'fr']]),
  t('fructosamine', 'Fructosamine', 'Average blood sugar over about 2 to 3 weeks', 'Diabetes', 'serum', Q, 'umol/L', '15069-8', 'cube', [['Fructosamine', 'en'], ['Fructosamines', 'fr']]),
  t('glucose-pp', 'Glucose, 2 h after a meal', 'Blood sugar two hours after eating', 'Diabetes', 'serum', Q, 'mg/dL', '1521-4', 'cube', [['2h post-prandial glucose', 'en'], ['Post-prandial glucose', 'en'], ['PPBS', 'en'], ['2HPP', 'en'], ['Glucose PP', 'en'], ['Glycémie post-prandiale', 'fr'], ['Glycémie postprandiale', 'fr']]),
  t('ogtt-1h', 'Glucose tolerance test, 1 hour', 'Blood sugar 1 hour after a glucose drink', 'Diabetes', 'serum', Q, 'mg/dL', '1507-3', 'cube', [['OGTT 1 hour', 'en'], ['OGTT 1h', 'en'], ['OGTT 60 min', 'en'], ['HGPO 1h', 'fr'], ['HGPO 60 min', 'fr']]),
  t('ogtt-2h', 'Glucose tolerance test, 2 hours', 'Blood sugar 2 hours after a glucose drink', 'Diabetes', 'serum', Q, 'mg/dL', '1518-0', 'cube', [['OGTT 2 hours', 'en'], ['OGTT 2h', 'en'], ['OGTT 120 min', 'en'], ['HGPO 2h', 'fr'], ['HGPO 120 min', 'fr']]),
  t('ogtt-3h', 'Glucose tolerance test, 3 hours', 'Blood sugar 3 hours after a glucose drink', 'Diabetes', 'serum', Q, 'mg/dL', '1530-5', 'cube', [['OGTT 3 hours', 'en'], ['OGTT 3h', 'en'], ['OGTT 180 min', 'en'], ['HGPO 3h', 'fr'], ['HGPO 180 min', 'fr']]),
  t('glucose-challenge', 'Glucose challenge test, 50 g', 'Pregnancy sugar screen, 1 hour after a 50 g drink', 'Diabetes', 'serum', Q, 'mg/dL', '1504-0', 'cube', [['GCT 50 g', 'en'], ["O'Sullivan test", 'en'], ["Test de O'Sullivan", 'fr']]),
  t('homa-ir', 'HOMA-IR', 'Insulin resistance score from fasting sugar and insulin', 'Diabetes', 'serum', Q, '1', null, 'cube', [['HOMA index', 'en'], ['Indice HOMA', 'fr'], ['HOMA-IR index', 'en']]),

  // ---- Kidney extras ----
  t('cystatin-c', 'Cystatin C', 'Protein that shows how well the kidneys filter', 'Kidney', 'serum', Q, 'mg/L', '33863-2', 'kidney', [['Cystatin-C', 'en'], ['Cystatine C', 'fr']]),
  t('bun-creatinine-ratio', 'BUN/creatinine ratio', 'Helps tell kidney problems from dehydration', 'Kidney', 'serum', Q, '{ratio}', '3097-3', 'kidney', [['BUN/Creatinine ratio', 'en'], ['Urea nitrogen/creatinine ratio', 'en'], ['Rapport azote uréique/créatinine', 'fr']]),
  t('beta2-microglobulin', 'Beta-2 microglobulin', 'Small protein linked to the kidneys and some blood cancers', 'Kidney', 'serum', Q, 'mg/L', '1952-1', 'kidney', [['B2M', 'en'], ['Beta 2 microglobulin', 'en'], ['Bêta-2 microglobuline', 'fr']]),
  t('creatinine-clearance', 'Creatinine clearance', 'Kidney filtering measured with a 24-hour urine', 'Kidney', 'urine', Q, 'mL/min', '2164-2', 'kidney', [['CrCl', 'en'], ['Clairance de la créatinine', 'fr']]),
  t('urine-creatinine', 'Urine creatinine', 'Creatinine in a urine sample', 'Urine chemistry', 'urine', Q, 'mg/dL', '2161-8', 'kidney', [['Creatinine (urine)', 'en'], ['Créatinine urinaire', 'fr']]),
  t('urine-creatinine-24h', 'Urine creatinine, 24 hours', 'Creatinine passed in a day of urine', 'Urine chemistry', 'urine', Q, 'mg/(24.h)', '2162-6', 'kidney', [['24-hour urine creatinine', 'en'], ['Créatininurie des 24 heures', 'fr'], ['Créatinine urinaire des 24h', 'fr']]),
  t('urine-volume-24h', 'Urine volume, 24 hours', 'Amount of urine collected over a day', 'Urine chemistry', 'urine', Q, 'mL', '3167-4', 'beaker', [['24-hour urine volume', 'en'], ['Diurèse des 24 heures', 'fr'], ['Diurèse', 'fr'], ['Volume urinaire des 24h', 'fr']]),
  t('urine-microalbumin', 'Urine microalbumin', 'Small amounts of albumin in urine, an early kidney sign', 'Kidney', 'urine', Q, 'mg/L', '14957-5', 'kidney', [['Microalbumin', 'en'], ['Microalbumin (spot urine)', 'en'], ['Microalbumine', 'fr']]),
  t('urine-albumin-24h', 'Urine albumin, 24 hours', 'Albumin passed in a day of urine', 'Kidney', 'urine', Q, 'mg/(24.h)', '14956-7', 'kidney', [['24-hour urine albumin', 'en'], ['Microalbumin, 24 hours', 'en'], ['Albuminurie des 24 heures', 'fr'], ['Microalbuminurie des 24h', 'fr']]),
  t('urine-protein-quant', 'Urine protein, quantitative', 'Measured amount of protein in a urine sample', 'Kidney', 'urine', Q, 'mg/dL', '2888-6', 'kidney', [['Protein (urine, quantitative)', 'en'], ['Urine total protein', 'en'], ['Protéines urinaires (dosage)', 'fr']]),
  t('urine-protein-24h', 'Urine protein, 24 hours', 'Protein passed in a day of urine', 'Kidney', 'urine', Q, 'mg/(24.h)', '2889-4', 'kidney', [['24-hour urine protein', 'en'], ['Protéinurie des 24 heures', 'fr'], ['Protéinurie des 24h', 'fr']]),
  t('urine-pcr', 'Urine protein/creatinine ratio', 'Protein leak corrected for urine strength', 'Kidney', 'urine', Q, 'mg/g', '2890-2', 'kidney', [['UPCR', 'en'], ['Protein/creatinine ratio', 'en'], ['Rapport protéines/créatinine urinaire', 'fr'], ['Rapport protéinurie/créatininurie', 'fr']]),

  // ---- Urine chemistry ----
  t('urine-sodium', 'Urine sodium', 'Salt passed in the urine', 'Urine chemistry', 'urine', Q, 'mmol/L', '2955-3', 'beaker', [['Sodium (urine)', 'en'], ['Sodium urinaire', 'fr'], ['Natriurèse', 'fr']]),
  t('urine-potassium', 'Urine potassium', 'Potassium passed in the urine', 'Urine chemistry', 'urine', Q, 'mmol/L', '2828-2', 'beaker', [['Potassium (urine)', 'en'], ['Potassium urinaire', 'fr'], ['Kaliurèse', 'fr']]),
  t('urine-chloride', 'Urine chloride', 'Chloride passed in the urine', 'Urine chemistry', 'urine', Q, 'mmol/L', '2078-4', 'beaker', [['Chloride (urine)', 'en'], ['Chlore urinaire', 'fr'], ['Chlorurie', 'fr']]),
  t('urine-calcium', 'Urine calcium', 'Calcium in a urine sample', 'Urine chemistry', 'urine', Q, 'mg/dL', '17862-4', 'beaker', [['Calcium (urine)', 'en'], ['Calcium urinaire', 'fr'], ['Calciurie', 'fr']]),
  t('urine-calcium-24h', 'Urine calcium, 24 hours', 'Calcium passed in a day of urine', 'Urine chemistry', 'urine', Q, 'mg/(24.h)', '6874-2', 'beaker', [['24-hour urine calcium', 'en'], ['Calciurie des 24 heures', 'fr'], ['Calciurie des 24h', 'fr']]),
  t('urine-uric-acid', 'Urine uric acid', 'Uric acid in a urine sample', 'Urine chemistry', 'urine', Q, 'mg/dL', '3086-6', 'beaker', [['Uric acid (urine)', 'en'], ['Acide urique urinaire', 'fr'], ['Uricurie', 'fr']]),
  t('urine-uric-acid-24h', 'Urine uric acid, 24 hours', 'Uric acid passed in a day of urine', 'Urine chemistry', 'urine', Q, 'mg/(24.h)', '3087-4', 'beaker', [['24-hour urine uric acid', 'en'], ['Uricurie des 24 heures', 'fr']]),
  t('urine-phosphorus', 'Urine phosphorus', 'Phosphate passed in the urine', 'Urine chemistry', 'urine', Q, 'mg/dL', '2778-9', 'beaker', [['Phosphorus (urine)', 'en'], ['Phosphore urinaire', 'fr'], ['Phosphaturie', 'fr']]),
  t('urine-urea', 'Urine urea', 'Urea passed in the urine', 'Urine chemistry', 'urine', Q, 'g/L', '3092-4', 'beaker', [['Urea (urine)', 'en'], ['Urée urinaire', 'fr']]),
  t('urine-osmolality', 'Urine osmolality', 'How concentrated the urine is, measured exactly', 'Urine chemistry', 'urine', Q, 'mosm/kg', '2695-5', 'beaker', [['Osmolality (urine)', 'en'], ['Osmolalité urinaire', 'fr']]),

  // ---- Urine microscopy and culture ----
  t('urine-rbc', 'Urine red cells', 'Red cells seen in the urine under the microscope', 'Urinalysis', 'urine', Q, '/[HPF]', '13945-1', 'beaker', [['RBC (urine)', 'en'], ['RBC/HPF', 'en'], ['Red blood cells (urine)', 'en'], ['Hématies (urine)', 'fr'], ['Hématies/champ', 'fr']]),
  t('urine-wbc', 'Urine white cells', 'White cells seen in the urine under the microscope', 'Urinalysis', 'urine', Q, '/[HPF]', '5821-4', 'beaker', [['WBC (urine)', 'en'], ['WBC/HPF', 'en'], ['Pus cells', 'en'], ['White blood cells (urine)', 'en'], ['Leucocytes/champ', 'fr'], ['Leukocytes (urine sediment)', 'en'], ['Leucocytes (sédiment urinaire)', 'fr']]),
  t('urine-epithelial-cells', 'Urine epithelial cells', 'Lining cells shed into the urine', 'Urinalysis', 'urine', QL, null, '105114-3', 'beaker', [['Epithelial cells', 'en'], ['Cellules épithéliales', 'fr']]),
  t('urine-casts', 'Urine casts', 'Tube-shaped clumps formed in the kidneys', 'Urinalysis', 'urine', QL, null, '24124-0', 'beaker', [['Casts', 'en'], ['Cylindres', 'fr']]),
  t('urine-crystals', 'Urine crystals', 'Mineral crystals seen in the urine', 'Urinalysis', 'urine', QL, null, '49755-2', 'beaker', [['Crystals', 'en'], ['Cristaux', 'fr']]),
  t('urine-bacteria', 'Urine bacteria', 'Germs seen in the urine under the microscope', 'Urinalysis', 'urine', QL, null, '25145-4', 'beaker', [['Bacteria', 'en'], ['Bactéries', 'fr']]),
  t('urine-yeast', 'Urine yeast', 'Yeast cells seen in the urine', 'Urinalysis', 'urine', QL, null, '105099-6', 'beaker', [['Yeast', 'en'], ['Yeast cells', 'en'], ['Levures', 'fr']]),
  t('urine-mucus', 'Urine mucus', 'Mucus threads seen in the urine', 'Urinalysis', 'urine', QL, null, '8247-9', 'beaker', [['Mucus', 'en'], ['Filaments muqueux', 'fr']]),
  t('urine-culture', 'Urine culture', 'Grows any germs in the urine to identify them', 'Urinalysis', 'urine', QL, null, '630-4', 'beaker', [['Uroculture', 'fr'], ['Culture urinaire', 'fr'], ['Urine C/S', 'en']]),

  // ---- Liver and protein extras ----
  t('ast-alt-ratio', 'AST/ALT ratio', 'AST divided by ALT (De Ritis ratio)', 'Liver', 'serum', Q, '{ratio}', null, 'liver', [['De Ritis ratio', 'en'], ['AST/ALT', 'en'], ['Rapport ASAT/ALAT', 'fr']]),
  t('globulin', 'Globulin', 'Proteins other than albumin, including antibodies', 'Liver', 'serum', Q, 'g/dL', '10834-0', 'liver', [['Globulins', 'en'], ['Globulines', 'fr']]),
  t('ag-ratio', 'Albumin/globulin ratio', 'Balance of the two main blood protein groups', 'Liver', 'serum', Q, '{ratio}', '1759-0', 'liver', [['A/G ratio', 'en'], ['Rapport albumine/globulines', 'fr'], ['Rapport A/G', 'fr']]),
  t('ammonia', 'Ammonia', 'Waste product the liver normally clears', 'Liver', 'plasma', Q, 'umol/L', '16362-6', 'liver', [['NH3', 'en'], ['Ammoniémie', 'fr'], ['Ammoniaque', 'fr']]),
  t('cholinesterase', 'Cholinesterase', 'Enzyme made by the liver', 'Liver', 'serum', Q, 'U/L', '2098-2', 'liver', [['Pseudocholinesterase', 'en'], ['Cholinestérase', 'fr'], ['Pseudocholinestérase', 'fr']]),
  t('ceruloplasmin', 'Ceruloplasmin', 'Protein that carries copper', 'Liver', 'serum', Q, 'mg/dL', '2064-4', 'liver', [['Caeruloplasmin', 'en'], ['Céruloplasmine', 'fr']]),
  t('alpha1-antitrypsin', 'Alpha-1 antitrypsin', 'Protein that protects the lungs and liver', 'Liver', 'serum', Q, 'mg/dL', '1825-9', 'liver', [['AAT', 'en'], ['A1AT', 'en'], ['Alpha-1 antitrypsine', 'fr']]),
  t('haptoglobin', 'Haptoglobin', 'Protein that drops when red cells break down', 'Liver', 'serum', Q, 'mg/dL', '4542-7', 'blood', [['Hapto', 'en'], ['Haptoglobine', 'fr']]),

  // ---- Protein electrophoresis ----
  t('spep-albumin', 'Albumin fraction', 'Albumin share measured by protein electrophoresis', 'Protein electrophoresis', 'serum', Q, 'g/dL', '2862-1', 'liver', [['Albumin (electrophoresis)', 'en'], ['Albumine (électrophorèse)', 'fr']]),
  t('spep-alpha1', 'Alpha-1 globulin', 'Alpha-1 protein band on electrophoresis', 'Protein electrophoresis', 'serum', Q, 'g/dL', '2865-4', 'liver', [['Alpha 1 globulin', 'en'], ['Alpha-1 globulins', 'en'], ['Alpha-1 globulines', 'fr'], ['Alpha 1 globulines', 'fr']]),
  t('spep-alpha2', 'Alpha-2 globulin', 'Alpha-2 protein band on electrophoresis', 'Protein electrophoresis', 'serum', Q, 'g/dL', '2868-8', 'liver', [['Alpha 2 globulin', 'en'], ['Alpha-2 globulins', 'en'], ['Alpha-2 globulines', 'fr'], ['Alpha 2 globulines', 'fr']]),
  t('spep-beta', 'Beta globulin', 'Beta protein band on electrophoresis', 'Protein electrophoresis', 'serum', Q, 'g/dL', '2871-2', 'liver', [['Beta globulins', 'en'], ['Bêta-globulines', 'fr'], ['Beta globulines', 'fr']]),
  t('spep-gamma', 'Gamma globulin', 'Antibody band on electrophoresis', 'Protein electrophoresis', 'serum', Q, 'g/dL', '2874-6', 'liver', [['Gamma globulins', 'en'], ['Gammaglobulines', 'fr'], ['Gamma-globulines', 'fr']]),

  // ---- Lipids extras ----
  t('vldl', 'VLDL cholesterol', 'Cholesterol carried by very-low-density particles', 'Lipids', 'serum', Q, 'mg/dL', '13458-5', 'heart', [['VLDL', 'en'], ['VLDL-C', 'en'], ['Cholestérol VLDL', 'fr']]),
  t('ldl-direct', 'LDL cholesterol, direct', 'LDL measured directly rather than calculated', 'Lipids', 'serum', Q, 'mg/dL', '18262-6', 'heart', [['Direct LDL', 'en'], ['LDL direct', 'en'], ['LDL-cholestérol direct', 'fr'], ['Cholestérol LDL direct', 'fr']]),
  t('apoa1', 'Apolipoprotein A1', 'Main protein of HDL particles', 'Lipids', 'serum', Q, 'mg/dL', '1869-7', 'heart', [['ApoA1', 'en'], ['Apo A1', 'en'], ['Apolipoprotéine A1', 'fr']]),
  t('apob-apoa1-ratio', 'ApoB/ApoA1 ratio', 'Balance of harmful to protective lipid particles', 'Lipids', 'serum', Q, '{ratio}', '1874-7', 'heart', [['Apo B/Apo A1', 'en'], ['Rapport ApoB/ApoA1', 'fr']]),
  t('chol-hdl-ratio', 'Total/HDL cholesterol ratio', 'Total cholesterol divided by HDL', 'Lipids', 'serum', Q, '{ratio}', '9830-1', 'heart', [['Cholesterol/HDL ratio', 'en'], ['TC/HDL', 'en'], ['Rapport CT/HDL', 'fr'], ['Rapport cholestérol total/HDL', 'fr']]),
  t('ldl-hdl-ratio', 'LDL/HDL ratio', 'LDL cholesterol divided by HDL', 'Lipids', 'serum', Q, '{ratio}', '11054-4', 'heart', [['LDL/HDL', 'en'], ['Rapport LDL/HDL', 'fr']]),
  t('tg-hdl-ratio', 'TG/HDL ratio', 'Triglycerides divided by HDL cholesterol, both in mg/dL', 'Lipids', 'serum', Q, '{ratio}', null, 'heart', [['Triglyceride/HDL ratio', 'en'], ['TG/HDL', 'en'], ['TG/HDL-C ratio', 'en'], ['Rapport TG/HDL', 'fr']]),

  // ---- Iron extras ----
  t('uibc', 'UIBC', 'Spare iron-carrying room in the blood', 'Iron', 'serum', Q, 'ug/dL', '2501-5', 'droplet', [['Unsaturated iron binding capacity', 'en'], ['Capacité latente de fixation du fer', 'fr'], ['CLF', 'fr']]),
  t('stfr', 'Soluble transferrin receptor', 'Rises when the body is short of iron', 'Iron', 'serum', Q, 'mg/L', '30248-9', 'droplet', [['sTfR', 'en'], ['Récepteur soluble de la transferrine', 'fr'], ['RsTf', 'fr']]),

  // ---- Electrolytes extras ----
  t('calcium-ionised', 'Calcium, ionised', 'Free, active calcium in the blood', 'Electrolytes', 'serum', Q, 'mmol/L', '1995-0', 'beaker', [['Ionized calcium', 'en'], ['Ionised calcium', 'en'], ['iCa', 'en'], ['Ca++', 'en'], ['Calcium ionisé', 'fr']]),
  t('calcium-corrected', 'Calcium, corrected', 'Calcium adjusted for the albumin level', 'Electrolytes', 'serum', Q, 'mg/dL', '46099-8', 'beaker', [['Corrected calcium', 'en'], ['Adjusted calcium', 'en'], ['Calcium corrigé', 'fr']]),
  t('anion-gap', 'Anion gap', 'Helps find hidden acids in the blood', 'Electrolytes', 'serum', Q, 'mmol/L', '33037-3', 'beaker', [['AG', 'en'], ['Trou anionique', 'fr']]),
  t('lactate', 'Lactate', 'Rises when tissues lack oxygen', 'Electrolytes', 'plasma', Q, 'mmol/L', '2524-7', 'beaker', [['Lactic acid', 'en'], ['Acide lactique', 'fr'], ['Lactates', 'fr']]),
  t('osmolality', 'Osmolality', 'Concentration of dissolved particles in the blood', 'Electrolytes', 'serum', Q, 'mosm/kg', '2692-2', 'beaker', [['Serum osmolality', 'en'], ['Osmolalité plasmatique', 'fr'], ['Osmolalité sérique', 'fr']]),

  // ---- Vitamins extras ----
  t('vitamin-a', 'Vitamin A', 'Vitamin for eyesight and skin', 'Vitamins', 'serum', Q, 'ug/dL', '2923-1', 'sun', [['Retinol', 'en'], ['Vitamine A', 'fr'], ['Rétinol', 'fr']]),
  t('vitamin-e', 'Vitamin E', 'Vitamin that protects cells', 'Vitamins', 'serum', Q, 'mg/L', '1823-4', 'sun', [['Alpha-tocopherol', 'en'], ['Tocopherol', 'en'], ['Vitamine E', 'fr'], ['Alpha-tocophérol', 'fr']]),
  t('vitamin-b1', 'Vitamin B1', 'Vitamin for nerves and energy', 'Vitamins', 'whole-blood', Q, 'nmol/L', '32554-8', 'pill', [['Thiamine', 'en'], ['Vitamine B1', 'fr']]),
  t('vitamin-b6', 'Vitamin B6', 'Vitamin for nerves and blood', 'Vitamins', 'plasma', Q, 'nmol/L', '62236-5', 'pill', [['Pyridoxal phosphate', 'en'], ['PLP', 'en'], ['Vitamine B6', 'fr'], ['Phosphate de pyridoxal', 'fr']]),
  t('vitamin-c', 'Vitamin C', 'Vitamin for skin, gums and healing', 'Vitamins', 'plasma', Q, 'mg/dL', '1903-4', 'pill', [['Ascorbic acid', 'en'], ['Vitamine C', 'fr'], ['Acide ascorbique', 'fr']]),
  t('vitamin-d-125', 'Vitamin D, 1,25-dihydroxy', 'Active form of vitamin D made by the kidneys', 'Vitamins', 'serum', Q, 'pg/mL', '1649-3', 'sun', [['1,25-dihydroxy vitamin D', 'en'], ['1,25(OH)2 vitamin D', 'en'], ['Calcitriol', 'en'], ['1,25-dihydroxyvitamine D', 'fr']]),
  t('folate-rbc', 'Folate, red cell', 'Longer-term folate store inside red cells', 'Vitamins', 'whole-blood', Q, 'ng/mL', '2283-0', 'pill', [['RBC folate', 'en'], ['Red cell folate', 'en'], ['Folates érythrocytaires', 'fr']]),

  // ---- Minerals ----
  t('zinc', 'Zinc', 'Mineral for immunity and healing', 'Minerals', 'serum', Q, 'ug/dL', '5763-8', 'beaker', [['Zn', 'en'], ['Zincémie', 'fr']]),
  t('copper', 'Copper', 'Mineral for blood and nerves', 'Minerals', 'serum', Q, 'ug/dL', '5631-7', 'beaker', [['Cu', 'en'], ['Cuivre', 'fr'], ['Cuprémie', 'fr']]),
  t('selenium', 'Selenium', 'Mineral that protects cells and the thyroid', 'Minerals', 'serum', Q, 'ug/L', '5724-0', 'beaker', [['Se', 'en'], ['Sélénium', 'fr']]),

  // ---- Hormones extras ----
  t('amh', 'AMH', 'Hormone that reflects the egg reserve', 'Hormones', 'serum', Q, 'ng/mL', '38476-8', 'flask', [['Anti-Müllerian hormone', 'en'], ['Anti-Mullerian hormone', 'en'], ['Hormone anti-müllérienne', 'fr']]),
  t('cortisol-pm', 'Cortisol, evening', 'Stress hormone measured in the late afternoon or evening', 'Hormones', 'serum', Q, 'ug/dL', null, 'flask', [['Cortisol PM', 'en'], ['Cortisol 4 PM', 'en'], ['Cortisol du soir', 'fr'], ['Cortisol 16h', 'fr']]),
  t('cortisol-urine-24h', 'Cortisol, 24-hour urine', 'Free cortisol passed in a day of urine', 'Hormones', 'urine', Q, 'ug/(24.h)', '2147-7', 'flask', [['Urinary free cortisol', 'en'], ['UFC', 'en'], ['Cortisol libre urinaire', 'fr'], ['Cortisolurie des 24 heures', 'fr']]),
  t('acth', 'ACTH', 'Pituitary hormone that drives cortisol', 'Hormones', 'plasma', Q, 'pg/mL', '2141-0', 'flask', [['Corticotropin', 'en'], ['Adrenocorticotropic hormone', 'en'], ['Corticotropine', 'fr']]),
  t('gh', 'Growth hormone', 'Pituitary hormone for growth', 'Hormones', 'serum', Q, 'ng/mL', '2963-7', 'flask', [['GH', 'en'], ['hGH', 'en'], ['Somatotropin', 'en'], ['Hormone de croissance', 'fr']]),
  t('igf-1', 'IGF-1', 'Growth factor that reflects growth hormone levels', 'Hormones', 'serum', Q, 'ng/mL', '2484-4', 'flask', [['Insulin-like growth factor 1', 'en'], ['Somatomedin C', 'en'], ['Somatomédine C', 'fr']]),
  t('pth', 'PTH', 'Hormone that controls blood calcium', 'Hormones', 'serum', Q, 'pg/mL', '2731-8', 'flask', [['Parathyroid hormone', 'en'], ['Intact PTH', 'en'], ['PTH intacte', 'fr'], ['Parathormone', 'fr']]),
  t('calcitonin', 'Calcitonin', 'Thyroid hormone used to watch some thyroid tumours', 'Hormones', 'serum', Q, 'pg/mL', '1992-7', 'thyroid', [['Calcitonine', 'fr'], ['Thyrocalcitonine', 'fr']]),
  t('aldosterone', 'Aldosterone', 'Adrenal hormone that controls salt and blood pressure', 'Hormones', 'plasma', Q, 'ng/dL', '1763-2', 'flask', [['Aldo', 'en'], ['Aldostérone', 'fr']]),
  t('renin-direct', 'Renin, direct', 'Kidney hormone that controls blood pressure', 'Hormones', 'plasma', Q, 'u[IU]/mL', '30895-7', 'flask', [['Direct renin', 'en'], ['Direct renin concentration', 'en'], ['Rénine active', 'fr'], ['Rénine directe', 'fr']]),
  t('renin-activity', 'Renin activity', 'Kidney hormone activity that controls blood pressure', 'Hormones', 'plasma', Q, 'ng/mL/h', '2915-7', 'flask', [['Plasma renin activity', 'en'], ['PRA', 'en'], ['Activité rénine plasmatique', 'fr'], ['ARP', 'fr']]),
  t('17-oh-progesterone', '17-OH progesterone', 'Adrenal hormone checked for hormone imbalance', 'Hormones', 'serum', Q, 'ng/mL', '1668-3', 'flask', [['17-hydroxyprogesterone', 'en'], ['17-OHP', 'en'], ['17-OH progestérone', 'fr'], ['17-hydroxyprogestérone', 'fr']]),
  t('androstenedione', 'Androstenedione', 'Adrenal and ovarian hormone', 'Hormones', 'serum', Q, 'ng/mL', '1854-9', 'flask', [['Delta-4 androstenedione', 'en'], ['Androstènedione', 'fr'], ['Delta-4 androstènedione', 'fr']]),
  t('testosterone-free-calc', 'Testosterone, free (calculated)', 'Free testosterone worked out from total testosterone and SHBG', 'Hormones', 'serum', Q, 'pg/mL', '103227-5', 'flask', [['Calculated free testosterone', 'en'], ['Free testosterone, calculated', 'en'], ['Testostérone libre calculée', 'fr']]),
  t('free-androgen-index', 'Free androgen index', 'Testosterone compared with SHBG', 'Hormones', 'serum', Q, '%', '24125-7', 'flask', [['FAI', 'en'], ["Index d'androgènes libres", 'fr'], ['IAL', 'fr']]),
  t('beta-hcg', 'Beta-hCG', 'Pregnancy hormone in the blood', 'Hormones', 'serum', Q, 'm[IU]/mL', '21198-7', 'flask', [['Beta HCG', 'en'], ['β-hCG', 'en'], ['B-HCG', 'en'], ['hCG', 'en'], ['Quantitative hCG', 'en'], ['Bêta-HCG', 'fr'], ['HCG quantitatif', 'fr']]),
  t('urine-hcg', 'Pregnancy test, urine', 'Pregnancy hormone in the urine, yes or no', 'Hormones', 'urine', QL, null, '2106-3', 'flask', [['Urine hCG', 'en'], ['Urine pregnancy test', 'en'], ['Test de grossesse urinaire', 'fr'], ['hCG urinaire', 'fr']]),
  t('erythropoietin', 'Erythropoietin', 'Kidney hormone that drives red cell production', 'Hormones', 'serum', Q, 'm[IU]/mL', '15061-5', 'flask', [['EPO', 'en'], ['Érythropoïétine', 'fr']]),

  // ---- Thyroid extras ----
  t('thyroglobulin', 'Thyroglobulin', 'Thyroid protein used to watch thyroid cancer', 'Thyroid', 'serum', Q, 'ng/mL', '3013-0', 'thyroid', [['Thyroglobuline', 'fr']]),
  t('anti-tg', 'Anti-thyroglobulin antibodies', 'Antibodies against a thyroid protein', 'Thyroid', 'serum', Q, '[IU]/mL', '8098-6', 'thyroid', [['Anti-Tg', 'en'], ['TgAb', 'en'], ['Anticorps anti-thyroglobuline', 'fr'], ['Ac anti-thyroglobuline', 'fr']]),
  t('trab', 'TSH receptor antibodies', 'Antibodies behind Graves’ disease', 'Thyroid', 'serum', Q, '[IU]/L', '5385-0', 'thyroid', [['TRAb', 'en'], ['Anti-TSH receptor antibodies', 'en'], ['Anticorps anti-récepteurs de la TSH', 'fr'], ['Ac anti-RTSH', 'fr'], ['TRAK', 'fr']]),

  // ---- Heart extras ----
  t('troponin-i', 'Troponin I (standard)', 'Heart muscle protein released when the heart is damaged', 'Heart', 'serum', Q, 'ng/mL', '10839-9', 'heart', [['cTnI', 'en'], ['Cardiac troponin I', 'en'], ['Troponine I cardiaque', 'fr']]),
  t('troponin-i-hs', 'hs-Troponin I', 'Very sensitive test for heart muscle damage', 'Heart', 'serum', Q, 'ng/L', '89579-7', 'heart', [['hs-cTnI', 'en'], ['hsTnI', 'en'], ['Troponin I hs', 'en'], ['Troponine I hs', 'fr'], ['Troponine I ultrasensible', 'fr']]),
  t('troponin-t', 'Troponin T (standard)', 'Heart muscle protein released when the heart is damaged', 'Heart', 'serum', Q, 'ng/mL', '6598-7', 'heart', [['cTnT', 'en'], ['Cardiac troponin T', 'en'], ['Troponine T cardiaque', 'fr']]),
  t('troponin-t-hs', 'hs-Troponin T', 'Very sensitive test for heart muscle damage', 'Heart', 'serum', Q, 'ng/L', '67151-1', 'heart', [['hs-cTnT', 'en'], ['hsTnT', 'en'], ['Troponin T hs', 'en'], ['Troponine T hs', 'fr'], ['Troponine T ultrasensible', 'fr']]),
  t('ck-mb', 'CK-MB activity', 'Heart form of the muscle enzyme, measured as activity', 'Heart', 'serum', Q, 'U/L', '32673-6', 'heart', [['CK-MB (activity)', 'en'], ['CPK-MB', 'en'], ['CK-MB activité', 'fr']]),
  t('ck-mb-mass', 'CK-MB mass', 'Heart form of the muscle enzyme, measured as amount', 'Heart', 'serum', Q, 'ng/mL', '13969-1', 'heart', [['CK-MB (mass)', 'en'], ['CK-MB massique', 'fr']]),
  t('bnp', 'BNP', 'Heart strain marker', 'Heart', 'plasma', Q, 'pg/mL', '30934-4', 'heart', [['B-type natriuretic peptide', 'en'], ['Brain natriuretic peptide', 'en'], ['Peptide natriurétique de type B', 'fr']]),
  t('myoglobin', 'Myoglobin', 'Muscle protein released after muscle or heart damage', 'Heart', 'serum', Q, 'ng/mL', '2639-3', 'activity', [['Myoglobine', 'fr']]),

  // ---- Inflammation extras ----
  t('procalcitonin', 'Procalcitonin', 'Rises with serious bacterial infection', 'Inflammation', 'serum', Q, 'ng/mL', '33959-8', 'activity', [['Procalcitonine', 'fr'], ['PCT (procalcitonin)', 'en']]),
  t('il-6', 'Interleukin 6', 'Messenger protein of inflammation', 'Inflammation', 'serum', Q, 'pg/mL', '26881-3', 'activity', [['IL-6', 'en'], ['Interleukine 6', 'fr']]),

  // ---- Infection: hepatitis, HIV, syphilis ----
  t('hbsag', 'Hepatitis B surface antigen', 'Shows a current hepatitis B infection', 'Infection', 'serum', QL, null, '5196-1', 'liver', [['HBsAg', 'en'], ['HBs Ag', 'en'], ['Antigène HBs', 'fr'], ['Ag HBs', 'fr']]),
  t('anti-hbs', 'Hepatitis B surface antibody', 'Protection against hepatitis B from vaccine or past infection', 'Infection', 'serum', Q, 'm[IU]/mL', '16935-9', 'liver', [['Anti-HBs', 'en'], ['HBsAb', 'en'], ['Anticorps anti-HBs', 'fr'], ['Ac anti-HBs', 'fr']]),
  t('anti-hbc', 'Hepatitis B core antibody, total', 'Sign of a past or current hepatitis B infection', 'Infection', 'serum', QL, null, '16933-4', 'liver', [['Anti-HBc', 'en'], ['Anti-HBc total', 'en'], ['HBcAb total', 'en'], ['Ac anti-HBc totaux', 'fr'], ['Anticorps anti-HBc', 'fr']]),
  t('anti-hbc-igm', 'Hepatitis B core antibody, IgM', 'Sign of a recent hepatitis B infection', 'Infection', 'serum', QL, null, '31204-1', 'liver', [['Anti-HBc IgM', 'en'], ['HBcAb IgM', 'en'], ['Ac anti-HBc IgM', 'fr']]),
  t('hbeag', 'Hepatitis B e antigen', 'Shows active hepatitis B virus copying', 'Infection', 'serum', QL, null, '13954-3', 'liver', [['HBeAg', 'en'], ['Antigène HBe', 'fr'], ['Ag HBe', 'fr']]),
  t('anti-hbe', 'Hepatitis B e antibody', 'Sign that hepatitis B is less active', 'Infection', 'serum', QL, null, '13953-5', 'liver', [['Anti-HBe', 'en'], ['HBeAb', 'en'], ['Ac anti-HBe', 'fr']]),
  t('anti-hcv', 'Hepatitis C antibody', 'Sign of a past or current hepatitis C infection', 'Infection', 'serum', QL, null, '16128-1', 'liver', [['Anti-HCV', 'en'], ['HCV Ab', 'en'], ['Ac anti-VHC', 'fr'], ['Anticorps anti-VHC', 'fr'], ['Sérologie hépatite C', 'fr']]),
  t('hav-igm', 'Hepatitis A antibody, IgM', 'Sign of a recent hepatitis A infection', 'Infection', 'serum', QL, null, '13950-1', 'liver', [['Anti-HAV IgM', 'en'], ['HAV IgM', 'en'], ['Ac anti-VHA IgM', 'fr']]),
  t('hav-igg', 'Hepatitis A antibody, IgG', 'Protection against hepatitis A', 'Infection', 'serum', QL, null, '32018-4', 'liver', [['Anti-HAV IgG', 'en'], ['HAV IgG', 'en'], ['Ac anti-VHA IgG', 'fr']]),
  t('hiv-ag-ab', 'HIV 1/2 antigen and antibody', 'Screening test for HIV', 'Infection', 'serum', QL, null, '56888-1', 'droplet', [['HIV Ag/Ab', 'en'], ['HIV 1/2 Ag/Ab', 'en'], ['HIV combo', 'en'], ['HIV', 'en'], ['VIH 1/2 Ag/Ac', 'fr'], ['Sérologie VIH', 'fr']]),
  t('vdrl', 'VDRL', 'Screening test for syphilis', 'Infection', 'serum', QL, null, '5292-8', 'droplet', [['VDRL test', 'en'], ['Syphilis VDRL', 'en'], ['Sérologie syphilitique VDRL', 'fr']]),
  t('tpha', 'TPHA', 'Confirmation test for syphilis', 'Infection', 'serum', QL, null, '8041-6', 'droplet', [['Treponema pallidum hemagglutination', 'en'], ['TPHA test', 'en'], ['Sérologie syphilitique TPHA', 'fr']]),

  // ---- Infection: bacteria and parasites ----
  t('aso', 'ASO', 'Antibodies after a strep throat infection', 'Infection', 'serum', Q, '[IU]/mL', '5370-2', 'activity', [['Antistreptolysin O', 'en'], ['ASO titre', 'en'], ['ASLO', 'fr'], ['Antistreptolysine O', 'fr']]),
  t('widal-typhi-o', 'Widal, Salmonella Typhi O', 'Antibodies to typhoid fever germ, O type', 'Infection', 'serum', QL, null, '42959-7', 'droplet', [['S. Typhi O', 'en'], ['Typhi O', 'en'], ['Salmonella typhi O', 'en'], ['Widal TO', 'en']]),
  t('widal-typhi-h', 'Widal, Salmonella Typhi H', 'Antibodies to typhoid fever germ, H type', 'Infection', 'serum', QL, null, '42960-5', 'droplet', [['S. Typhi H', 'en'], ['Typhi H', 'en'], ['Salmonella typhi H', 'en'], ['Widal TH', 'en']]),
  t('widal-paratyphi-a', 'Widal, Salmonella Paratyphi A H', 'Antibodies to paratyphoid A germ', 'Infection', 'serum', QL, null, '22518-5', 'droplet', [['S. Paratyphi AH', 'en'], ['Paratyphi A', 'en'], ['Salmonella paratyphi A', 'en']]),
  t('widal-paratyphi-b', 'Widal, Salmonella Paratyphi B H', 'Antibodies to paratyphoid B germ', 'Infection', 'serum', QL, null, '22522-7', 'droplet', [['S. Paratyphi BH', 'en'], ['Paratyphi B', 'en'], ['Salmonella paratyphi B', 'en']]),
  t('brucella-agglutination', 'Brucella agglutination (Wright)', 'Antibodies to brucella, a germ from raw milk and cheese', 'Infection', 'serum', QL, null, '22159-8', 'droplet', [['Wright test', 'en'], ['Brucella agglutination', 'en'], ['Brucella antibodies', 'en'], ['Sérodiagnostic de Wright', 'fr'], ['Wright', 'fr']]),
  t('brucella-igg', 'Brucella IgG', 'Antibodies to brucella, longer-term', 'Infection', 'serum', QL, null, '24396-4', 'droplet', [['Brucella IgG antibodies', 'en'], ['Brucella IgG (ELISA)', 'en'], ['Brucellose IgG', 'fr']]),
  t('brucella-igm', 'Brucella IgM', 'Antibodies to brucella, recent', 'Infection', 'serum', QL, null, '24397-2', 'droplet', [['Brucella IgM antibodies', 'en'], ['Brucella IgM (ELISA)', 'en'], ['Brucellose IgM', 'fr']]),
  t('hpylori-igg', 'H. pylori IgG', 'Antibodies to a stomach germ', 'Infection', 'serum', QL, null, '16126-5', 'droplet', [['Helicobacter pylori IgG', 'en'], ['H pylori antibodies', 'en'], ['Ac anti-Helicobacter pylori IgG', 'fr']]),
  t('quantiferon', 'QuantiFERON-TB', 'Blood test for tuberculosis exposure', 'Infection', 'whole-blood', QL, null, '71773-6', 'droplet', [['QuantiFERON-TB Gold', 'en'], ['QuantiFERON', 'en'], ['IGRA', 'en'], ['Quantiféron', 'fr']]),
  t('blood-culture', 'Blood culture', 'Grows any germs in the blood to identify them', 'Infection', 'whole-blood', QL, null, '600-7', 'droplet', [['Hémoculture', 'fr'], ['Hemoculture', 'en']]),

  // ---- Infection: viruses and toxoplasma ----
  t('cmv-igg', 'CMV IgG', 'Past infection with cytomegalovirus', 'Infection', 'serum', Q, 'U/mL', '7852-7', 'droplet', [['Cytomegalovirus IgG', 'en'], ['Cytomégalovirus IgG', 'fr'], ['CMV IgG antibodies', 'en']]),
  t('cmv-igm', 'CMV IgM', 'Recent infection with cytomegalovirus', 'Infection', 'serum', QL, null, '30325-5', 'droplet', [['Cytomegalovirus IgM', 'en'], ['Cytomégalovirus IgM', 'fr'], ['CMV IgM antibodies', 'en']]),
  t('ebv-vca-igm', 'EBV VCA IgM', 'Recent glandular fever (mono) infection', 'Infection', 'serum', QL, null, '30340-4', 'droplet', [['Epstein-Barr VCA IgM', 'en'], ['EBV IgM', 'en'], ['EBV VCA IgM antibodies', 'en']]),
  t('ebv-vca-igg', 'EBV VCA IgG', 'Past or recent glandular fever (mono) infection', 'Infection', 'serum', QL, null, '30339-6', 'droplet', [['Epstein-Barr VCA IgG', 'en'], ['EBV IgG', 'en'], ['EBV VCA IgG antibodies', 'en']]),
  t('ebv-ebna-igg', 'EBV EBNA IgG', 'Past glandular fever (mono) infection', 'Infection', 'serum', QL, null, '5156-5', 'droplet', [['EBNA IgG', 'en'], ['Epstein-Barr nuclear antigen IgG', 'en'], ['EBV EBNA', 'en']]),
  t('monospot', 'Monospot', 'Quick test for glandular fever (mono)', 'Infection', 'serum', QL, null, '31418-7', 'droplet', [['Mononucleosis test', 'en'], ['Heterophile antibodies', 'en'], ['MNI test', 'fr'], ['Test de Paul-Bunnell', 'fr']]),
  t('toxo-igg', 'Toxoplasma IgG', 'Past infection with toxoplasma, a parasite from cats and raw meat', 'Infection', 'serum', Q, '[IU]/mL', '8039-0', 'droplet', [['Toxo IgG', 'en'], ['Toxoplasma gondii IgG', 'en'], ['Toxoplasmose IgG', 'fr']]),
  t('toxo-igm', 'Toxoplasma IgM', 'Recent infection with toxoplasma', 'Infection', 'serum', QL, null, '25542-2', 'droplet', [['Toxo IgM', 'en'], ['Toxoplasma gondii IgM', 'en'], ['Toxoplasmose IgM', 'fr']]),
  t('rubella-igg', 'Rubella IgG', 'Protection against German measles', 'Infection', 'serum', Q, '[IU]/mL', '8014-3', 'droplet', [['Rubella virus IgG', 'en'], ['Rubéole IgG', 'fr']]),
  t('rubella-igm', 'Rubella IgM', 'Recent German measles infection', 'Infection', 'serum', QL, null, '31616-6', 'droplet', [['Rubella virus IgM', 'en'], ['Rubéole IgM', 'fr']]),
  t('varicella-igg', 'Varicella IgG', 'Protection against chickenpox', 'Infection', 'serum', QL, null, '19162-7', 'droplet', [['VZV IgG', 'en'], ['Varicella zoster IgG', 'en'], ['Varicelle IgG', 'fr']]),

  // ---- Stool ----
  t('stool-occult-blood', 'Stool occult blood', 'Hidden blood in the stool', 'Stool', 'stool', QL, null, '2335-8', 'droplet', [['Fecal occult blood', 'en'], ['FOBT', 'en'], ['FIT', 'en'], ['Sang occulte dans les selles', 'fr'], ['Recherche de sang occulte', 'fr']]),
  t('calprotectin', 'Calprotectin', 'Sign of gut inflammation', 'Stool', 'stool', Q, 'ug/g', '38445-3', 'activity', [['Fecal calprotectin', 'en'], ['Calprotectine fécale', 'fr'], ['Calprotectine', 'fr']]),
  t('hpylori-stool-ag', 'H. pylori stool antigen', 'Stomach germ found in the stool', 'Stool', 'stool', QL, null, '17780-8', 'droplet', [['H. pylori antigen (stool)', 'en'], ['Helicobacter pylori stool antigen', 'en'], ['Antigène Helicobacter pylori dans les selles', 'fr'], ['Ag H. pylori selles', 'fr']]),
  t('stool-parasites', 'Stool parasites', 'Looks for worms and parasites in the stool', 'Stool', 'stool', QL, null, '10701-1', 'droplet', [['Ova and parasites', 'en'], ['Stool examination', 'en'], ['Examen parasitologique des selles', 'fr']]),
  t('stool-culture', 'Stool culture', 'Grows any germs in the stool to identify them', 'Stool', 'stool', QL, null, '625-4', 'droplet', [['Coproculture', 'fr'], ['Stool C/S', 'en']]),

  // ---- Semen analysis (N-033; the WHO 2021 laboratory manual's basic examination, 6th edition) ----
  // No LOINC codes yet: none were checked with tools/catalogue/verify-loinc.mjs.
  t('semen-volume', 'Semen volume', 'Amount of semen in the sample', 'Semen analysis', 'semen', Q, 'mL', null, 'flask', [['Ejaculate volume', 'en'], ['Volume of ejaculate', 'en'], ["Volume de l'éjaculat", 'fr'], ['Volume du sperme', 'fr']]),
  t('semen-ph', 'Semen pH', 'How acidic the semen is', 'Semen analysis', 'semen', Q, '[pH]', null, 'flask', [['pH du sperme', 'fr']]),
  t('semen-appearance', 'Semen appearance', 'How the semen looks', 'Semen analysis', 'semen', QL, null, null, 'flask', [['Aspect du sperme', 'fr']]),
  t('semen-colour', 'Semen colour', 'Colour of the semen', 'Semen analysis', 'semen', QL, null, null, 'flask', [['Semen color', 'en'], ['Couleur du sperme', 'fr']]),
  t('semen-liquefaction', 'Semen liquefaction', 'Whether the semen became liquid in time', 'Semen analysis', 'semen', QL, null, null, 'flask', [['Liquefaction', 'en'], ['Liquefaction time', 'en'], ['Liquéfaction', 'fr']]),
  t('semen-viscosity', 'Semen viscosity', 'How thick the semen is', 'Semen analysis', 'semen', QL, null, null, 'flask', [['Viscosity', 'en'], ['Viscosité', 'fr']]),
  t('sperm-concentration', 'Sperm concentration', 'Sperm in each millilitre of semen', 'Semen analysis', 'semen', Q, '10*6/mL', null, 'flask', [['Sperm count', 'en'], ['Sperm density', 'en'], ['Spermatozoa concentration', 'en'], ['Concentration des spermatozoïdes', 'fr'], ['Numération des spermatozoïdes', 'fr']]),
  t('sperm-total-number', 'Total sperm number', 'Sperm in the whole sample', 'Semen analysis', 'semen', Q, '10*6', null, 'flask', [['Total sperm count', 'en'], ['Total number of spermatozoa', 'en'], ['Total sperm per ejaculate', 'en'], ['Nombre total de spermatozoïdes', 'fr']]),
  t('sperm-motility-total', 'Total motility', 'Share of sperm that move', 'Semen analysis', 'semen', Q, '%', null, 'flask', [['Total motility (PR+NP)', 'en'], ['Sperm motility', 'en'], ['Mobilité totale', 'fr'], ['Motilité totale', 'fr']]),
  t('sperm-motility-progressive', 'Progressive motility', 'Share of sperm that swim forward', 'Semen analysis', 'semen', Q, '%', null, 'flask', [['Progressive motility (PR)', 'en'], ['Mobilité progressive', 'fr'], ['Motilité progressive', 'fr']]),
  t('sperm-motility-nonprogressive', 'Non-progressive motility', 'Share of sperm that move without swimming forward', 'Semen analysis', 'semen', Q, '%', null, 'flask', [['Non-progressive motility (NP)', 'en'], ['Mobilité non progressive', 'fr'], ['Motilité non progressive', 'fr']]),
  t('sperm-immotile', 'Immotile sperm', 'Share of sperm that do not move', 'Semen analysis', 'semen', Q, '%', null, 'flask', [['Immotile spermatozoa', 'en'], ['Immotile (IM)', 'en'], ['Spermatozoïdes immobiles', 'fr']]),
  t('sperm-vitality', 'Sperm vitality', 'Share of sperm that are alive', 'Semen analysis', 'semen', Q, '%', null, 'flask', [['Vitality', 'en'], ['Live spermatozoa', 'en'], ['Vitalité', 'fr']]),
  t('sperm-normal-forms', 'Normal sperm forms', 'Share of sperm with a normal shape', 'Semen analysis', 'semen', Q, '%', null, 'flask', [['Normal forms', 'en'], ['Normal morphology', 'en'], ['Formes typiques', 'fr'], ['Formes normales', 'fr']]),
  t('semen-round-cells', 'Semen round cells', 'Immature sperm cells and white cells in the semen', 'Semen analysis', 'semen', Q, '10*6/mL', null, 'flask', [['Round cells', 'en'], ['Cellules rondes', 'fr']]),
  t('semen-rbc', 'Semen red cells', 'Red cells seen in the semen under the microscope', 'Semen analysis', 'semen', Q, '/[HPF]', null, 'flask', [['RBC (semen)', 'en'], ['Red blood cells (semen)', 'en'], ['Hématies (sperme)', 'fr']]),
  t('semen-leukocytes', 'Semen white cells', 'White cells in the semen, a sign of infection', 'Semen analysis', 'semen', Q, '10*6/mL', null, 'flask', [['Leukocytes (semen)', 'en'], ['Peroxidase-positive leukocytes', 'en'], ['Leucocytes (sperme)', 'fr']]),
  t('sperm-agglutination', 'Sperm agglutination', 'Sperm stuck to each other', 'Semen analysis', 'semen', QL, null, null, 'flask', [['Agglutination', 'en'], ['Agglutinats', 'fr']]),

  // ---- Immunology ----
  t('iga', 'Immunoglobulin A', 'Antibodies that guard the gut and airways', 'Immunology', 'serum', Q, 'mg/dL', '2458-8', 'activity', [['IgA', 'en'], ['IgA total', 'en'], ['Immunoglobuline A', 'fr'], ['IgA totales', 'fr']]),
  t('igg', 'Immunoglobulin G', 'Main long-term antibodies', 'Immunology', 'serum', Q, 'mg/dL', '2465-3', 'activity', [['IgG', 'en'], ['IgG total', 'en'], ['Immunoglobuline G', 'fr'], ['IgG totales', 'fr']]),
  t('igm', 'Immunoglobulin M', 'First antibodies made in an infection', 'Immunology', 'serum', Q, 'mg/dL', '2472-9', 'activity', [['IgM', 'en'], ['IgM total', 'en'], ['Immunoglobuline M', 'fr'], ['IgM totales', 'fr']]),
  t('ige', 'IgE, total', 'Antibodies linked to allergy', 'Immunology', 'serum', Q, '[IU]/mL', '19113-0', 'activity', [['Total IgE', 'en'], ['IgE', 'en'], ['Immunoglobulin E', 'en'], ['IgE totales', 'fr'], ['Immunoglobuline E', 'fr']]),
  t('c3', 'Complement C3', 'Immune protein used up in some inflammations', 'Immunology', 'serum', Q, 'mg/dL', '4485-9', 'activity', [['C3', 'en'], ['Complément C3', 'fr'], ['Fraction C3 du complément', 'fr']]),
  t('c4', 'Complement C4', 'Immune protein used up in some inflammations', 'Immunology', 'serum', Q, 'mg/dL', '4498-2', 'activity', [['C4', 'en'], ['Complément C4', 'fr'], ['Fraction C4 du complément', 'fr']]),

  // ---- Autoimmune ----
  t('rf', 'Rheumatoid factor', 'Antibody often found in rheumatoid arthritis', 'Autoimmune', 'serum', Q, '[IU]/mL', '11572-5', 'activity', [['RF', 'en'], ['Facteur rhumatoïde', 'fr'], ['Facteurs rhumatoïdes', 'fr']]),
  t('ana', 'Antinuclear antibodies', 'Screening test for autoimmune disease', 'Autoimmune', 'serum', QL, null, '8061-4', 'activity', [['ANA', 'en'], ['Anticorps antinucléaires', 'fr'], ['AAN', 'fr'], ['FAN', 'fr']]),
  t('anti-dsdna', 'Anti-dsDNA antibodies', 'Antibodies linked to lupus', 'Autoimmune', 'serum', Q, '[IU]/mL', '5130-0', 'activity', [['Anti-dsDNA', 'en'], ['Anti-DNA double stranded', 'en'], ['Anticorps anti-ADN natif', 'fr'], ['Ac anti-ADN double brin', 'fr']]),
  t('anti-ccp', 'Anti-CCP antibodies', 'Antibodies specific to rheumatoid arthritis', 'Autoimmune', 'serum', Q, 'U/mL', '32218-0', 'activity', [['Anti-CCP', 'en'], ['ACPA', 'en'], ['Anticorps anti-CCP', 'fr'], ['Anti-peptides cycliques citrullinés', 'fr']]),
  t('ttg-iga', 'Tissue transglutaminase IgA', 'Screening test for coeliac disease', 'Autoimmune', 'serum', Q, 'U/mL', '31017-7', 'activity', [['tTG IgA', 'en'], ['Anti-tTG IgA', 'en'], ['Anti-transglutaminase IgA', 'fr'], ['Ac anti-transglutaminase IgA', 'fr']]),
  t('ttg-igg', 'Tissue transglutaminase IgG', 'Coeliac test used when IgA is low', 'Autoimmune', 'serum', Q, 'U/mL', '32998-7', 'activity', [['tTG IgG', 'en'], ['Anti-tTG IgG', 'en'], ['Anti-transglutaminase IgG', 'fr'], ['Ac anti-transglutaminase IgG', 'fr']]),
  t('anticardiolipin-igg', 'Anticardiolipin IgG', 'Antibodies linked to blood clots and miscarriage', 'Autoimmune', 'serum', Q, "[GPL'U]/mL", '3181-5', 'activity', [['aCL IgG', 'en'], ['Cardiolipin IgG', 'en'], ['Anticorps anticardiolipine IgG', 'fr']]),
  t('anticardiolipin-igm', 'Anticardiolipin IgM', 'Antibodies linked to blood clots and miscarriage', 'Autoimmune', 'serum', Q, "[MPL'U]/mL", '3182-3', 'activity', [['aCL IgM', 'en'], ['Cardiolipin IgM', 'en'], ['Anticorps anticardiolipine IgM', 'fr']]),
  t('hla-b27', 'HLA-B27', 'Gene marker linked to some spine and joint inflammation', 'Autoimmune', 'whole-blood', QL, null, '4821-5', 'activity', [['HLA B27', 'en'], ['Antigène HLA-B27', 'fr']]),

  // ---- Tumour markers ----
  t('cea', 'CEA', 'Marker used to watch some bowel and other cancers', 'Tumour markers', 'serum', Q, 'ng/mL', '2039-6', 'flask', [['Carcinoembryonic antigen', 'en'], ['Antigène carcino-embryonnaire', 'fr']]),
  t('ca-125', 'CA 125', 'Marker used to watch some ovarian conditions', 'Tumour markers', 'serum', Q, 'U/mL', '10334-1', 'flask', [['CA125', 'en'], ['Cancer antigen 125', 'en']]),
  t('ca-15-3', 'CA 15-3', 'Marker used to watch some breast cancers', 'Tumour markers', 'serum', Q, 'U/mL', '6875-9', 'flask', [['CA15-3', 'en'], ['Cancer antigen 15-3', 'en']]),
  t('ca-19-9', 'CA 19-9', 'Marker used to watch some pancreas and bowel cancers', 'Tumour markers', 'serum', Q, 'U/mL', '24108-3', 'flask', [['CA19-9', 'en'], ['Cancer antigen 19-9', 'en']]),
  t('ca-72-4', 'CA 72-4', 'Marker used to watch some stomach cancers', 'Tumour markers', 'serum', Q, 'U/mL', '17843-4', 'flask', [['CA72-4', 'en'], ['Cancer antigen 72-4', 'en']]),
  t('afp', 'AFP', 'Marker used to watch some liver and testicular conditions', 'Tumour markers', 'serum', Q, 'ng/mL', '1834-1', 'flask', [['Alpha-fetoprotein', 'en'], ['Alpha-foetoprotéine', 'fr'], ['Alphafœtoprotéine', 'fr']]),
  t('psa-ratio', 'PSA, free/total ratio', 'Share of PSA that is free; helps read a raised PSA', 'Tumour markers', 'serum', Q, '%', '12841-3', 'percent', [['Free/total PSA ratio', 'en'], ['% free PSA', 'en'], ['Rapport PSA libre/PSA total', 'fr'], ['PSA libre/total', 'fr']]),
  t('nse', 'NSE', 'Marker used to watch some lung and nerve tumours', 'Tumour markers', 'serum', Q, 'ng/mL', '15060-7', 'flask', [['Neuron-specific enolase', 'en'], ['Énolase neurospécifique', 'fr']]),
  t('he4', 'HE4', 'Marker used with CA 125 for ovarian conditions', 'Tumour markers', 'serum', Q, 'pmol/L', '55180-4', 'flask', [['Human epididymis protein 4', 'en']]),
  t('chromogranin-a', 'Chromogranin A', 'Marker used to watch some hormone-making tumours', 'Tumour markers', 'serum', Q, 'ng/mL', '9811-1', 'flask', [['CgA', 'en'], ['Chromogranine A', 'fr']]),

  // ---- Drug levels ----
  t('digoxin', 'Digoxin', 'Level of a heart medicine', 'Drug levels', 'serum', Q, 'ng/mL', '10535-3', 'pill', [['Digoxin level', 'en'], ['Digoxine', 'fr'], ['Digoxinémie', 'fr']]),
  t('lithium', 'Lithium', 'Level of a mood medicine', 'Drug levels', 'serum', Q, 'mmol/L', '14334-7', 'pill', [['Li', 'en'], ['Lithium level', 'en'], ['Lithémie', 'fr']]),
  t('valproate', 'Valproic acid', 'Level of an epilepsy and mood medicine', 'Drug levels', 'serum', Q, 'ug/mL', '4086-5', 'pill', [['Valproate', 'en'], ['Valproic acid level', 'en'], ['Acide valproïque', 'fr']]),
  t('carbamazepine', 'Carbamazepine', 'Level of an epilepsy medicine', 'Drug levels', 'serum', Q, 'ug/mL', '3432-2', 'pill', [['Carbamazepine level', 'en'], ['Carbamazépine', 'fr']]),
  t('phenytoin', 'Phenytoin', 'Level of an epilepsy medicine', 'Drug levels', 'serum', Q, 'ug/mL', '3968-5', 'pill', [['Phenytoin level', 'en'], ['Phénytoïne', 'fr']]),
  t('vancomycin', 'Vancomycin', 'Level of an antibiotic', 'Drug levels', 'serum', Q, 'ug/mL', '20578-1', 'pill', [['Vancomycin trough', 'en'], ['Vancomycine', 'fr']])
]
