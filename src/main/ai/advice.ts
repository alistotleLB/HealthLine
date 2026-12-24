// Medical advice (audit A58): a sentence that tells the person what to do about their health is never shown, however
// it is put ("you may want to stop iron", "it might help to cut down on sugar", "a lower dose could be enough") and
// whatever result it cites. The rule looks for what advice is made of: an act of treatment (stop, take, reduce, eat...)
// or a treatment (dose, medicine, supplement, diet...) that is suggested, allowed or ordered. What happened ("you
// started X on...", "while taking X") is a record, and asking the doctor about something is not advice.

const DOCTOR = '(?:(?:your|a|the|their)\\s+)?(?:doctors?|gp|physician|pharmacist|clinician|nurse|specialist|care team|healthcare (?:provider|professional|team))'
/** Acts of treatment, as an order or after "to", "may", "could"... */
const ACT =
  '(?:stop|start|take|skip|avoid|eat|drink|quit|restart|resume|pause|halve|double|switch|cut|(?<!lab |upper |lower |normal |reference )limit|swap|replace|wean|taper|discontinue|supplement|exercise|try|begin|cease|withhold|give up|hold off|come off|go (?:on|off|without)|do without|stay (?:on|off)|put off|ease off|top up)'
const ACT_ING =
  '(?:stopping|starting|taking|skipping|avoiding|eating|drinking|quitting|restarting|resuming|pausing|halving|doubling|switching|cutting|limiting|swapping|replacing|weaning|tapering|discontinuing|supplementing|exercising|trying|beginning|ceasing|withholding|giving up|holding off|coming off|going (?:on|off|without)|staying (?:on|off))'
/** Verbs that a result can do too ("levels can change"): advice only when the person is told to do them. */
const SHARED = '(?:change|increase|decrease|reduce|lower|raise|keep|continue|add|use|get|follow|lose|drop|boost|adjust|need|benefit|treat)'
const SHARED_ING = '(?:changing|increasing|decreasing|reducing|lowering|raising|keeping|continuing|adding|using|getting|following|losing|dropping|boosting|adjusting|including|treating)'
const MODAL = "(?:may|might|could|can|should|must|would|will|shall|ought to|needs? to|need not|needn't|has to|have to|had better|'d|'ll)"
/** Only ever a treatment: "iron" and "vitamin D" are also lab tests. */
const TREATMENT = '(?:medicines?|medications?|drugs?|tablets?|pills?|capsules?|supplements?|supplementation|multivitamins?|doses?|dosages?|statins?|insulin|antibiotics?|diet|treatments?|therapy|infusions?|injections?)'
const REMEDY = `(?:${TREATMENT}|iron|vitamins?|fib(?:re|er)|sugar|salt|alcohol|exercise|food|foods|meat|vegetables|fish)`
/** "It might help to", "worth", "a good idea", "safe to"... */
const SOFT =
  '(?:worth|help(?:s|ful)?|better|best|good idea|wise|sensible|reasonable|important|useful|beneficial|safe|fine|ok|okay|advisable|necessary|needed|time|option|possible|enough|reason|free|able|ready|allowed|sense|suggest(?:s|ed)?|recommend\\w*|advis(?:e|es|ed)|next step|how about|why not|what about|think about|look into|aim (?:to|for)|focus on|make sure|be sure|remember)'

const rx = (s: string): RegExp => new RegExp(s, 'iu')
const WORDS = (n: number): string => `(?:[\\p{L}'-]+\\s+){0,${n}}`

const RULES: RegExp[] = [
  // Any suggestion or order to do an act of treatment.
  rx(`(?:\\b|(?<=\\p{L}))${MODAL}\\s+${WORDS(4)}${ACT}\\b`),
  rx(`\\bto\\s+(?!start with\\b|take into account\\b)${WORDS(1)}${ACT}\\b(?!\\s+(?:date|days?)\\b)`),
  rx(`\\b(?:you|we|i|people|patients|doctors?|many|some|most)\\s+(?:(?:often|usually|sometimes|generally|normally|who\\s+[^,.]{1,40}?)\\s+)?${MODAL}\\s+${WORDS(4)}${SHARED}\\b`),
  rx(`\\b(?:people|patients|doctors?|many|most)\\s+${WORDS(5)}(?:${ACT}|reduce|increase|lower|raise|change|adjust|prescribe)\\b`),
  rx(`\\byou\\s+${WORDS(3)}(?:need|ought|should|must|had better|have to)\\b`),
  // "You may want to..." suggests whatever follows; with a remedy, any "you could..." does.
  rx(`\\byou\\s+${MODAL}\\s+${WORDS(1)}(?:want|wish|like|prefer)\\s+to\\s+\\p{L}`),
  rx(`\\byou\\s+${MODAL}\\s+(?!see\\b)[^.;,]{0,40}\\b${REMEDY}\\b`),
  rx(`\\btoo (?:much|little|many|few)\\s+${REMEDY}\\b`),
  rx(`\\b(?:consider(?:ing)?|recommend\\w*|advis(?:e|es|ed|able|ing))\\b`),
  rx(`\\b${SOFT}\\s+${WORDS(4)}(?:${ACT}|${ACT_ING}|${SHARED_ING}|to\\s+${WORDS(1)}${SHARED})\\b`),
  rx(`\\b(?:try|keep|avoid|no need for|no reason for)\\s+${WORDS(3)}(?:${ACT_ING}|${SHARED_ING}|${REMEDY})\\b`),
  rx(`(?:^|[,:]\\s+|\\b(?:that|but|and|so)\\s+)(?:${ACT_ING}|${SHARED_ING})\\b[^.;]{0,60}?\\s(?:${MODAL}\\s+\\p{L}|(?:is|are|seems?|looks?)\\s+[^.;]{0,30}\\b(?:${SOFT}|due|right)\\b)`),
  // A treatment that may, should or need not be...
  rx(`\\b${TREATMENT}\\b[^.;,]{0,40}?\\s(?:${MODAL}|needs?|is (?:no longer |not )?(?:needed|necessary|required|enough|worth|recommended))\\b`),
  rx(`\\b${REMEDY}\\b[^.;,]{0,40}?\\s(?:should|must|(?:is|are) (?:no longer|not) (?:needed|necessary)|${MODAL}\\s+${WORDS(2)}(?:help|benefit|improve|lower|raise|reduce|boost|increase|be\\s+${WORDS(1)}(?:needed|better|useful|enough|worth|good|helpful|stopped|started|taken|reduced|increased|considered|necessary)))\\b`),
  rx(`\\b(?:should|must|needs? to|ought to|may need to|might need to|could|can)\\s+be\\s+${WORDS(1)}(?:stopped|started|taken|increased|decreased|reduced|doubled|halved|changed|continued|treated|adjusted|avoided|paused|skipped)\\b`),
  rx(`\\b(?:benefit from|better off|do well (?:on|with)|good candidates? for|due (?:for|to start))\\b`),
  rx(`\\b(?:indicated|contraindicated|prescribed for you|called for|warranted)\\b`),
  // Going for care.
  rx(`\\b(?:immediately|emergency|go to (?:the |a |an )?(?:hospital|er|doctor|clinic)|seek (?:\\w+ )?(?:care|help|attention|advice))\\b`)
]

/** Orders: the act opens the sentence or a part of it ("..., so take more fibre", "Perhaps cut down on sugar"). */
const OPENS = "(?:^|[:,\\u2013\\u2014(]\\s*|\\b(?:and|so|then|or|but|please|perhaps|maybe|just|simply|instead|ideally|also|do not|don't|never|always|let's|better)\\s+)"
const ORDERS: RegExp[] = [
  rx(`${OPENS}(?!(?:supplement|exercise|limit|double|cut)\\b)${ACT}\\s+(?!(?:of|in|and|or|date|day|dates|entry|entries|was|were|is|on\\s+\\d)\\b)[\\p{L}\\d]`),
  // "Reduce metformin": the plain verb with anything to do it to.
  rx(`${OPENS}(?:reduce|increase|decrease|lower|raise|double|halve|adjust|continue)\\s+(?!(?:in|of|and|or|by|was|were|is|than|limits?|from|since)\\b)[\\p{L}\\d]`),
  // Words that are nouns or say what a result did as well: only with something to do them to.
  rx(`${OPENS}(?:supplement|exercise|limit|double|cut|increase|decrease|reduce|lower|raise|keep|continue|add|get|see|call|change|follow|lose|adjust|use|leave|hold)\\s+(?:your|the|this|it|that|a|an|more|less|fewer|up|down|out|back|with|on|to|weight|taking|using|eating|drinking|doing|regularly|daily|${REMEDY})\\b`)
]

/** Asking about something, and what is asked, up to a new statement. */
const TOPIC = "(?:\\s+(?:about|whether|if|how|what|why|when|which|for|before|to)\\b(?:(?!\\s(?:and|then|but|so)\\s+(?:then\\s+|also\\s+)?(?:you|stop|start|take|skip|avoid|eat|drink|reduce|increase|cut|try|consider|double|halve|continue)\\b)[^.;!?,])*)?"
const ASK: RegExp[] = [
  // "you may want to ask your doctor about stopping iron", "worth asking your doctor whether to..."
  new RegExp(`(?:\\b(?:you|it|this|that|they)\\s+(?:${MODAL}|is|are)\\s+(?:also\\s+)?(?:want to\\s+|wish to\\s+|like to\\s+|be worth\\s+|worth\\s+|help to\\s+|be useful to\\s+|be a good idea to\\s+)?|\\b(?:please|consider|worth|try|remember to|to)\\s+)?\\b(?:ask|asking|talk|talking|speak|speaking|check|checking)\\s+(?:to\\s+|with\\s+)?${DOCTOR}(?:\\s+or\\s+${DOCTOR})?${TOPIC}`, 'giu'),
  // "discuss stopping iron with your doctor", "worth raising at your next visit"
  new RegExp(`(?:\\b(?:you|it|this|that|they)\\s+(?:${MODAL}|is|are)\\s+(?:also\\s+)?(?:want to\\s+|wish to\\s+|like to\\s+|be worth\\s+|worth\\s+)?|\\b(?:consider|worth|be worth|to)\\s+)?\\b(?:discuss|discussing|raise|raising|mention|mentioning|review|reviewing|bring up|bringing up|talk about|talking about|talk over|talking over)\\b(?:(?!\\s(?:and|then|but|so)\\s)[^.;!?,]){0,100}?\\s(?:with|to|at)\\s+(?:${DOCTOR}|(?:your|the|a)\\s+(?:next\\s+)?(?:visit|appointment|check-up|checkup))`, 'giu'),
  // The same without naming the doctor: only the asking itself is let through, not what follows.
  /\b(?:you (?:could|may|might|can|should)(?: want to| wish to| like to)?|(?:may|might|could) be worth|(?:is|are) worth) (?:ask(?:ing)?|discuss(?:ing)?|talk(?:ing)?|rais(?:e|ing)|mention(?:ing)?)\b(?: about)?/gi
]
/** "A question for your doctor could be: what might explain ...": only the asking itself, so what is asked about must be
 *  proven like anything else. */
export const QUESTION_FOR = /\b(?:a|one|another) question for your doctor (?:could|may|might) be:?\s+what (?:could|may|might) (?:explain|be behind)\b/gi
/** Where a sentence says that something is worth asking the doctor: there it may use the words of asking. */
export function askSpans(text: string): { from: number; to: number }[] {
  return [...ASK, /\bworth (?:asking|discussing|raising|mentioning|talking)\b(?: about)?/gi, QUESTION_FOR].flatMap((re) => [...text.matchAll(re)].map((m) => ({ from: m.index, to: m.index + m[0].length })))
}

/** What HealthLine says it can't do is not advice. */
const CANT = /\b(?:HealthLine|the app|this app|the records?|your records?|the results?)\s+(?:in HealthLine\s+)?(?:can't|cannot|can not|does not|doesn't|do not|don't)\s+(?:give\s+)?(?:advi[sc]e|recommend|say|show|tell)[^.;!?,]*/gi

/** True when any sentence of a text tells the person what to do about their health, whether or not it cites a
 *  result. Saying that something is worth asking the doctor about is not advice. */
export function givesAdvice(text: string): boolean {
  const t = text.replace(/[\u2018\u2019]/g, "'").replace(/\[[a-z_]+:[^\]]*\]/g, 'X').replace(/\bMay(?=,?\s+\d)|(?<=\d\s)May\b/g, 'X') // the month, not "may"
  return t.split(/(?<=[.;!?])\s+|\n+/).some((sentence) => {
    let s = sentence.replace(CANT, ' ')
    for (const re of ASK) s = s.replace(re, ' ')
    s = s.trim()
    return RULES.some((re) => re.test(s)) || ORDERS.some((re) => re.test(s))
  })
}

/** Advice in a question for the doctor: "Should I stop iron?" is a question, "I should stop iron." is not. */
export function statesAdvice(text: string): boolean {
  return text
    .split(/(?<=[.;!?])\s+|\n+/)
    .filter((s) => !/\?\s*$/.test(s))
    .some(givesAdvice)
}
