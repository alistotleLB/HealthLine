// Seed catalogue of common blood and urine tests (one identity per biomarker).
// LOINC codes are given only where we are fairly confident, and every entry has loincVerified: false:
// checking each code against loinc.org is Stage 3 work. Clinically distinct measurements are separate
// tests (absolute vs % differentials, fasting vs random glucose, total vs free testosterone, urea vs BUN).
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
    loincVerified: false,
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
  t('neutrophils-abs', 'Neutrophils, absolute', 'Count of the main infection-fighting cells', 'Blood count', 'whole-blood', Q, '10*3/uL', '751-8', 'blood', [['ANC', 'en'], ['Neutrophils #', 'en'], ['Polynucléaires neutrophiles', 'fr'], ['PNN', 'fr']]),
  t('neutrophils-pct', 'Neutrophils, %', 'Share of white cells that are neutrophils', 'Blood count', 'whole-blood', Q, '%', '770-8', 'percent', [['Neutrophils %', 'en'], ['Neutrophiles %', 'fr'], ['العدلات %', 'ar']]),
  t('lymphocytes-abs', 'Lymphocytes, absolute', 'Count of immune cells that make antibodies', 'Blood count', 'whole-blood', Q, '10*3/uL', '731-0', 'blood', [['Lymphocytes #', 'en'], ['Lymphocytes', 'fr']]),
  t('lymphocytes-pct', 'Lymphocytes, %', 'Share of white cells that are lymphocytes', 'Blood count', 'whole-blood', Q, '%', '736-9', 'percent', [['Lymphocytes %', 'en'], ['Lymphocytes %', 'fr'], ['اللمفاويات %', 'ar']]),
  t('monocytes-abs', 'Monocytes, absolute', 'Count of cells that clear debris', 'Blood count', 'whole-blood', Q, '10*3/uL', '742-7', 'blood', [['Monocytes #', 'en'], ['Monocytes', 'fr']]),
  t('monocytes-pct', 'Monocytes, %', 'Share of white cells that are monocytes', 'Blood count', 'whole-blood', Q, '%', '5905-5', 'percent', [['Monocytes %', 'en'], ['Monocytes %', 'fr']]),
  t('eosinophils-abs', 'Eosinophils, absolute', 'Count of cells linked to allergy', 'Blood count', 'whole-blood', Q, '10*3/uL', '711-2', 'blood', [['Eosinophils #', 'en'], ['Polynucléaires éosinophiles', 'fr']]),
  t('eosinophils-pct', 'Eosinophils, %', 'Share of white cells that are eosinophils', 'Blood count', 'whole-blood', Q, '%', '713-8', 'percent', [['Eosinophils %', 'en'], ['Éosinophiles %', 'fr']]),
  t('basophils-abs', 'Basophils, absolute', 'Count of the rarest white cells', 'Blood count', 'whole-blood', Q, '10*3/uL', '704-7', 'blood', [['Basophils #', 'en'], ['Polynucléaires basophiles', 'fr']]),
  t('basophils-pct', 'Basophils, %', 'Share of white cells that are basophils', 'Blood count', 'whole-blood', Q, '%', '706-2', 'percent', [['Basophils %', 'en'], ['Basophiles %', 'fr']]),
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
  t('progesterone', 'Progesterone', 'Hormone of the menstrual cycle and pregnancy', 'Hormones', 'serum', Q, 'ng/mL', '2839-6', 'flask', [['Progesterone', 'en'], ['Progestérone', 'fr'], ['البروجسترون', 'ar']]),
  t('lh', 'LH', 'Pituitary hormone for the ovaries and testes', 'Hormones', 'serum', Q, 'm[IU]/mL', '10501-5', 'flask', [['Luteinizing hormone', 'en'], ['Hormone lutéinisante', 'fr']]),
  t('fsh', 'FSH', 'Pituitary hormone for fertility', 'Hormones', 'serum', Q, 'm[IU]/mL', '15067-2', 'flask', [['Follicle stimulating hormone', 'en'], ['Hormone folliculo-stimulante', 'fr']]),
  t('prolactin', 'Prolactin', 'Pituitary hormone for milk production', 'Hormones', 'serum', Q, 'ng/mL', '2842-0', 'flask', [['PRL', 'en'], ['Prolactine', 'fr'], ['البرولاكتين', 'ar']]),
  t('cortisol', 'Cortisol', 'Stress hormone', 'Hormones', 'serum', Q, 'ug/dL', '2143-6', 'flask', [['Cortisol AM', 'en'], ['Cortisolémie', 'fr'], ['الكورتيزول', 'ar']]),
  t('dhea-s', 'DHEA-S', 'Adrenal hormone', 'Hormones', 'serum', Q, 'ug/dL', '2191-5', 'flask', [['DHEA sulfate', 'en'], ['SDHEA', 'fr'], ['Sulfate de DHEA', 'fr']]),
  t('psa-total', 'PSA, total', 'Prostate protein', 'Hormones', 'serum', Q, 'ng/mL', '2857-1', 'flask', [['PSA', 'en'], ['Prostate specific antigen', 'en'], ['PSA total', 'fr'], ['Antigène prostatique spécifique', 'fr']]),
  t('psa-free', 'PSA, free', 'Unbound share of the prostate protein', 'Hormones', 'serum', Q, 'ng/mL', '10886-0', 'flask', [['Free PSA', 'en'], ['PSA libre', 'fr']]),

  // ---- Inflammation and heart ----
  t('crp', 'CRP', 'Sign of inflammation or infection', 'Inflammation', 'serum', Q, 'mg/L', '1988-5', 'activity', [['C-reactive protein', 'en'], ['Protéine C réactive', 'fr'], ['CRP', 'fr'], ['البروتين التفاعلي C', 'ar']]),
  t('hs-crp', 'hs-CRP', 'Sensitive CRP used for heart risk', 'Inflammation', 'serum', Q, 'mg/L', '30522-7', 'activity', [['High sensitivity CRP', 'en'], ['CRP ultrasensible', 'fr'], ['CRP us', 'fr']]),
  t('homocysteine', 'Homocysteine', 'Amino acid linked to B vitamins', 'Heart', 'plasma', Q, 'umol/L', '13965-9', 'heart', [['Hcy', 'en'], ['Homocystéine', 'fr']]),
  t('nt-probnp', 'NT-proBNP', 'Heart strain marker', 'Heart', 'plasma', Q, 'pg/mL', '33762-6', 'heart', [['NT-proBNP', 'en'], ['NT-proBNP', 'fr']]),

  // ---- Coagulation ----
  t('pt', 'Prothrombin time', 'Time for blood to clot', 'Coagulation', 'plasma', Q, 's', '5902-2', 'activity', [['PT', 'en'], ['Temps de Quick', 'fr'], ['TQ', 'fr'], ['زمن البروثرومبين', 'ar']]),
  t('inr', 'INR', 'Standardised clotting time', 'Coagulation', 'plasma', Q, '{INR}', '6301-6', 'activity', [['International normalized ratio', 'en'], ['INR', 'fr']]),
  t('pt-activity', 'Prothrombin activity', 'Clotting activity as a percentage', 'Coagulation', 'plasma', Q, '%', null, 'percent', [['PT %', 'en'], ['Taux de prothrombine', 'fr'], ['TP', 'fr']]),
  t('aptt', 'aPTT', 'Clotting time of another pathway', 'Coagulation', 'plasma', Q, 's', '3173-2', 'activity', [['PTT', 'en'], ['Activated partial thromboplastin time', 'en'], ['TCA', 'fr'], ['Temps de céphaline activée', 'fr']]),
  t('fibrinogen', 'Fibrinogen', 'Protein that forms clots', 'Coagulation', 'plasma', Q, 'mg/dL', '3255-7', 'activity', [['Fibrinogen', 'en'], ['Fibrinogène', 'fr']]),
  t('d-dimer', 'D-dimer', 'Fragment released when clots break down', 'Coagulation', 'plasma', Q, 'ng/mL', null, 'activity', [['D-dimer', 'en'], ['D-dimères', 'fr']]),

  // ---- Urine ----
  t('urine-colour', 'Urine colour', 'Colour of the urine sample', 'Urinalysis', 'urine', QL, null, '5778-6', 'beaker', [['Color', 'en'], ['Couleur', 'fr'], ['اللون', 'ar']]),
  t('urine-appearance', 'Urine appearance', 'Clear or cloudy', 'Urinalysis', 'urine', QL, null, '5767-9', 'beaker', [['Clarity', 'en'], ['Aspect', 'fr'], ['المظهر', 'ar']]),
  t('urine-specific-gravity', 'Urine specific gravity', 'How concentrated the urine is', 'Urinalysis', 'urine', Q, '1', '5811-5', 'beaker', [['SG', 'en'], ['Densité urinaire', 'fr'], ['Densité', 'fr'], ['الكثافة النوعية', 'ar']]),
  t('urine-ph', 'Urine pH', 'How acidic the urine is', 'Urinalysis', 'urine', Q, '[pH]', '5803-2', 'beaker', [['pH', 'en'], ['pH urinaire', 'fr'], ['درجة الحموضة', 'ar']]),
  t('urine-protein', 'Urine protein', 'Protein leaking into urine', 'Urinalysis', 'urine', QL, null, null, 'beaker', [['Protein (dipstick)', 'en'], ['Protéines urinaires', 'fr'], ['Protéinurie', 'fr'], ['البروتين في البول', 'ar']]),
  t('urine-glucose', 'Urine glucose', 'Sugar in urine', 'Urinalysis', 'urine', QL, null, null, 'beaker', [['Glucose (dipstick)', 'en'], ['Glucose urinaire', 'fr'], ['Glycosurie', 'fr'], ['السكر في البول', 'ar']]),
  t('urine-ketones', 'Urine ketones', 'Fat-burning by-products in urine', 'Urinalysis', 'urine', QL, null, null, 'beaker', [['Ketones', 'en'], ['Corps cétoniques', 'fr'], ['Cétonurie', 'fr'], ['الكيتونات', 'ar']]),
  t('urine-blood', 'Urine blood', 'Blood in urine', 'Urinalysis', 'urine', QL, null, null, 'beaker', [['Blood (dipstick)', 'en'], ['Hemoglobin (urine)', 'en'], ['Sang', 'fr'], ['Hématurie', 'fr'], ['الدم في البول', 'ar']]),
  t('urine-nitrite', 'Urine nitrite', 'Sign of some bladder infections', 'Urinalysis', 'urine', QL, null, null, 'beaker', [['Nitrite', 'en'], ['Nitrites', 'fr'], ['النتريت', 'ar']]),
  t('urine-leukocyte-esterase', 'Urine leukocyte esterase', 'Sign of white cells in urine', 'Urinalysis', 'urine', QL, null, null, 'beaker', [['Leukocyte esterase', 'en'], ['Leucocytes (bandelette)', 'fr'], ['Estérase leucocytaire', 'fr']]),
  t('urine-bilirubin', 'Urine bilirubin', 'Bilirubin in urine', 'Urinalysis', 'urine', QL, null, null, 'beaker', [['Bilirubin (urine)', 'en'], ['Bilirubine urinaire', 'fr']]),
  t('urine-urobilinogen', 'Urine urobilinogen', 'Bilirubin breakdown product in urine', 'Urinalysis', 'urine', QL, null, null, 'beaker', [['Urobilinogen', 'en'], ['Urobilinogène', 'fr']]),
  t('urine-acr', 'Urine albumin/creatinine ratio', 'Early sign of kidney strain', 'Kidney', 'urine', Q, 'mg/g', '9318-7', 'kidney', [['ACR', 'en'], ['UACR', 'en'], ['Microalbuminuria', 'en'], ['Rapport albumine/créatinine', 'fr'], ['Microalbuminurie', 'fr']])
]
