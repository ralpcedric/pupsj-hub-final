const pool = require('../config/database');
const directorsFacts = require('./facts/directors.json');
const officialsFacts = require('./facts/officials.json');

const DIRECTORS_RESPONSE_TEXT =
  `### **PUP San Juan Campus Directors (2008–Present)**\n\n` +
  directorsFacts.terms
    .map(t => `${t.order}. **${t.name}** — ${t.title} (**${t.startYear} – ${t.endYear || 'Present'}**)`)
    .join('\n');

const OFFICIALS_RESPONSE_TEXT =
  `### **PUP San Juan Campus — Officials and Offices**\n\n` +
  officialsFacts.officials
    .map(o => `* **${o.role}:** **${o.name}** (${o.rank})`)
    .join('\n') +
  `\n\nSource: ${officialsFacts.source}`;

/**
 * Structured PUP & PUP San Juan Knowledge Base extracted from PUP_Knowledge_Base_(1).pdf (Sections 1-34).
 * Pure matcher + idempotent MySQL `handbook_chunks` synchronization (`source = 'pup_kb_pdf'`).
 */

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'am', 'be', 'been', 'being',
  'of', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'with', 'about', 'as',
  'and', 'or', 'but', 'if', 'so', 'than', 'that', 'this', 'these', 'those',
  'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how',
  'do', 'does', 'did', 'can', 'could', 'will', 'would', 'should', 'may', 'might',
  'i', 'me', 'my', 'we', 'our', 'you', 'your', 'they', 'their', 'it', 'its',
  'ang', 'ng', 'sa', 'na', 'at', 'ay', 'mga', 'po', 'ba', 'ko', 'mo', 'ni',
  'ano', 'sino', 'saan', 'kailan', 'paano', 'bakit', 'ilang', 'ilan', 'anong',
  'pup', 'university', 'campus', 'tell', 'please', 'know', 'give', 'list'
]);

function normalizeQuery(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d'"]/g, ' ')
    .replace(/[^a-z0-9\s\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeQuery(text) {
  return normalizeQuery(text)
    .split(/\s+/)
    .filter(w => w.length >= 2 && !STOP_WORDS.has(w));
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPhrase(normText, rawPhrase) {
  const phrase = normalizeQuery(rawPhrase);
  if (!phrase) return false;
  if (phrase.includes(' ')) {
    const tokens = phrase.split(' ');
    const re = new RegExp(`\\b${tokens.map(escapeRegExp).join('\\s+')}\\b`, 'i');
    return re.test(normText);
  }
  const re = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'i');
  return re.test(normText);
}

const PUP_KB_ENTRIES = [
  {
    id: 'kb_sec_01_quick_facts',
    section: 'Section 1 & 14: Quick Facts',
    title: 'PUP Quick Facts & Profile',
    tags: [
      'pup quick facts', 'what is pup', 'meaning of pup', 'pup stands for', 'full name', 'full name of pup',
      'polytechnic university of the philippines', 'politeknikong unibersidad ng pilipinas',
      'pup motto', 'tanglaw ng bayan', 'light of the nation', 'pup colors', 'maroon and gold',
      'pup mascot', 'pup nickname', 'pup radicals', 'mighty maroons', 'pupoy',
      'pupians', 'iskolar ng bayan', 'medium of instruction', 'sintang paaralan meaning'
    ],
    keywords: [
      'quick facts', 'full name', 'motto', 'tanglaw', 'colors', 'mascot', 'radicals', 'iskolar',
      'pupoy', 'pylon mascot', 'sintang paaralan', 'founded', 'student population', '83000', '107000'
    ],
    antiKeywords: ['san juan', 'pupsj', 'dambana', 'imno lyrics', 'vision', 'mission', 'history of pup', 'pup sinta', 'sinta'],
    response: `### **PUP Quick Facts & Identity**

* **Full Name:** Polytechnic University of the Philippines (*Politeknikong Unibersidad ng Pilipinas*)
* **Type:** Public, coeducational, research state university
* **Founded:** **October 19, 1904** (122nd Founding Anniversary celebrated October 2026)
* **Main Campus:** A. Mabini Campus, Anonas Street, Santa Mesa, Manila
* **Motto:** *"Tanglaw ng Bayan"* (Light of the Nation)
* **Colors & Mascot:** Maroon and Gold; mascot is the **Pylon** (older sources also mention *PUPOY*)
* **Athletic Teams:** PUP Radicals (older sources also use *Mighty Maroons*)
* **Hymn & Nickname:** *Imno ng PUP* ("Sintang Paaralan" — meaning *beloved school*)
* **Medium of Instruction:** Filipino and English
* **Current President:** Dr. Manuel M. Muhi (appointed February 2020; second term 2024–2028)
* **Community:** Members are called **"PUPians"** and **"Iskolar ng Bayan"**
* **Scale:** ~83,000 students as of 2023 (Wikipedia), with recent 2026 reports citing **over 107,000 students across 27 campuses and learning centers** and ~1,200 academic staff (2023).`,
  },
  {
    id: 'kb_sec_02_former_names',
    section: 'Section 2: Former Names',
    title: 'Former Names of PUP (Timeline)',
    tags: [
      'former names', 'former name of pup', 'what was pup called before',
      'old name of pup', 'previous names of pup', 'timeline of names',
      'manila business school', 'philippine school of commerce', 'philippine college of commerce'
    ],
    keywords: ['former', 'called before', 'old name', 'previous name', 'renamed', '1904', '1908', '1952', '1978'],
    response: `### **Former Names of PUP (1904–Present)**

* **1904–1908:** Manila Business School *(first called Manila Business School / sometimes Manila School of Commerce)*
* **1908–1952:** Philippine School of Commerce *(after becoming an insular/national school)*
* **1952–1978:** Philippine College of Commerce *(elevated into a college by Republic Act 778)*
* **1978–Present:** Polytechnic University of the Philippines *(converted to a chartered state university on April 1, 1978 via Presidential Decree 1341)*`,
  },
  {
    id: 'kb_sec_03_09_history',
    section: 'Sections 3–9: History of PUP (1904–Present)',
    title: 'History of PUP (1904 to Present)',
    tags: [
      'history of pup', 'when was pup founded', 'founding of pup', 'early years of pup',
      'first pup classroom', 'where was the first pup classroom', 'gunao street', 'arlegui', 'quiapo',
      'goldenberg mansion', 'lepanto campus', 'when did pup become a university',
      'presidential decree 1341', 'pd 1341', 'republic act 778', 'ra 778',
      '100th anniversary', 'pup centennial', 'centennial year', 'human rainbow', 'rizal park',
      'national polytechnic university', 'npu bill', 'vetoed'
    ],
    keywords: [
      'history', 'founded', '1904', 'october 19', 'gunao', 'arlegui', 'quiapo',
      'oreilly', 'luis reyes', 'centennial', '2004', '1978', '1989', 'ndc compound',
      'world war', 'normal hall', 'electrifilter', 'organ donation', 'nine storey', 'npu'
    ],
    antiKeywords: ['san juan', 'pupsj', 'ra 11348', 'ejercito', '2008'],
    response: `### **History of the Polytechnic University of the Philippines (1904–Present)**

* **Founding (Oct 19, 1904):** Created as **Manila Business School** under City Schools Superintendent Gabriel A. O'Reilly; first classes held in a small two-storey building at **38 Gunao Street corner Arlegui, Quiapo, Manila**.
* **1908–1947:** Became an insular school (**Philippine School of Commerce**, 1908), moved to Goldenberg Mansion (San Miguel), temporarily merged with Philippine Normal School & PSAT (1933–1945), rebuilt after WWII under Luis F. Reyes, and moved to the **Lepanto** site in Sampaloc on August 4, 1947.
* **College Era (1952–1977):** **Republic Act 778 (1952)** elevated it into the **Philippine College of Commerce (PCC)** with Luis F. Reyes as first president; **Dr. Nemesio E. Prudente** became president in 1962; gained use of **A. Mabini Campus** in 1968 and completed transfer from Lepanto in 1971.
* **University Charter (April 1, 1978):** **Presidential Decree 1341** converted PCC into a chartered state university (**PUP**), with Sta. Mesa designated as the flagship campus.
* **1979–1990:** Completed NALLRC (Main Library), Interfaith Chapel, Sampaguita Canteen (1979); created Institute of Technology; adopted "cluster colleges" (1984); Dr. Prudente returned in 1986 and named **A. Mabini Campus** in 1988; NDC Compound transferred via Memorandum Order No. 214 (Jan 6, 1989).
* **1990s–2000s:** **Dr. Zenaida A. Olonan** became first female president (1990s); CHED CODE in IT (2000); **Centennial Year (2004)** proclaimed by Pres. Arroyo with **30,365-person world-record human rainbow** at Rizal Park; Freedom Plaza finished (2007); PUP iApply and Railway Academy (2005–2007).
* **2010s–2026:** World record organ donation pledges (2014); ELECTRIFILTER 3rd place in Paris (2015); Senior High School separated (2015); **RA 10931 Free Tuition (2017)** replaced the ₱12/unit rate set in 1979; **Dr. Manuel M. Muhi** appointed Feb 2020; **National Polytechnic University** bills were vetoed in 2019 (Duterte) and 2025 (Marcos); new 9-storey Main Building North Wing started 2022.`,
  },
  {
    id: 'kb_sec_10_presidents',
    section: 'Section 10 & 25: PUP Presidents & University Leadership',
    title: 'PUP Presidents & Current University Leadership',
    tags: [
      'pup president', 'current pup president', 'who is the president of pup',
      'list of pup presidents', 'past presidents', 'first female president',
      'manuel muhi', 'nemesio prudente', 'zenaida olonan', 'emanuel de guzman',
      'luis reyes', 'dante guevarra', 'ronald adamat', 'board of regents chairman'
    ],
    keywords: [
      'president', 'presidents', 'muhi', 'olonan', 'prudente', 'guevarra', 'de guzman',
      'luis reyes', 'vpaa', 'board of regents', 'chairman', 'adamat'
    ],
    antiKeywords: ['campus director', 'san juan director', 'alagon', 'gutierrez', 'sarmiento', 'delmo'],
    response: `### **PUP Presidents & Current Executive Leadership**

**Current Executive Officials (2024–2028 Term):**
* **University President:** **Dr. Manuel M. Muhi** *(13th President; first appointed Feb 2020, reappointed for a second term **2024–2028**; named "Asia's Modern Hero" awardee in 2026; former editor of The Catalyst)*
* **Vice President for Academic Affairs (VPAA):** **Dr. Emanuel C. De Guzman** *(per 2026 PUP news)*
* **Board of Regents Chairman:** **Ronald L. Adamat** *(per Wikipedia infobox)*

**Notable Presidents in University History:**
* **Luis F. Reyes:** First president of the Philippine College of Commerce (1952)
* **Nemesio E. Prudente:** President from 1962; returned in 1986; revitalized campuses, logo, hymn, and named A. Mabini Campus
* **Dr. Zenaida A. Olonan:** **First female president of PUP** (1990s)
* **Dr. Dante G. Guevarra:** OIC from 2005, acting president 2006 (suspended after controversies; signed 2008 PUP San Juan MOA)
* **Dr. Emanuel C. De Guzman:** 12th President (also former editor-in-chief of *The Catalyst* 1989–1990)

*Note: Verify current directory updates on **www.pup.edu.ph**.*`,
  },
  {
    id: 'kb_sec_11_21_sta_mesa_landmarks',
    section: 'Sections 11 & 21: Sta. Mesa Campus & Landmarks',
    title: 'PUP Sta. Mesa Main Campus, Compounds & Facilities',
    tags: [
      'pup main campus', 'where is the pup main campus', 'sta mesa campus', 'a mabini campus',
      'why is main campus called a mabini', 'ndc compound', 'm h del pilar campus',
      'rizal lepanto campus', 'sta mesa facilities', 'ovpsas', 'anonas street',
      'mabini shrine', 'nallrc', 'carriedo mansion', 'hasmin hostel', 'how to get to pup sta mesa'
    ],
    keywords: [
      'sta mesa', 'mabini', 'ndc compound', 'del pilar', 'lepanto', 'anonas', '1008',
      'pureza', 'pasig river ferry', 'ovpsas', 'carriedo', 'condotel', 'hasmin',
      'nallrc', 'freedom plaza', 'interfaith chapel', 'linear park', 'lagoon', 'grandstand'
    ],
    antiKeywords: ['san juan', 'addition hills', 'ortega', 'nursing', 'nursing program'],
    response: `### **PUP Sta. Mesa (Main Campus) — Compounds & Landmarks**

**A. Mabini Campus (Flagship — named after Apolinario Mabini in 1988):**
* **Address:** Anonas Street, Sta. Mesa, Manila **1008** (~10.71 hectares)
* **Getting There:** Near **LRT-2 Pureza Station**, **PNR Santa Mesa Station**, and the **Pasig River Ferry** riverside stop.
* **Key Landmarks & Facilities:** PUP Pylon & Mural, Nine-storey Main Academic Building (replacing old Main Academic Building; North Wing started 2022), **Ninoy Aquino Library and Learning Resources Center (NALLRC)**, **Mabini Shrine**, Lagoon with Fort Santiago-style walls, Freedom Plaza, Interfaith Chapel, Charlie del Rosario Student Development Center, Amphitheater, PUP ICT Center, Laboratory High School, Gymnasium & Sports Center, Olympic-size swimming pool, oval & grandstand, Sampaguita Building, Tahanan ng Alumni, PUP Linear Park (2006).
* **OVPSAS:** 2nd Floor South Wing, Academic Building (ovpsas@pup.edu.ph, trunk lines (632) 335-1787 / 335-1777 loc. 209/210).

**Other Sta. Mesa Compounds & Nearby Manila Campuses:**
* **NDC Compound:** Hosts CADBE, College of Communication, College of Engineering, Institute of Technology, Antique House (**Carriedo Mansion**), **Tanghalang PUP**, and PUP BPO Center *(site of 1989 MO 214 transfer & former GSIS Condotel acquisition)*.
* **M.H. Del Pilar Campus:** Houses the **Graduate School**, **CTHTM**, and **Hasmin Hostel**.
* **Rizal / Lepanto Campus (S.H. Loyola St., Sampaloc):** Former main campus (1947–1968), with new buildings & a **College of Law** building started in 2021.`,
  },
  {
    id: 'kb_sec_12_colleges_history',
    section: 'Section 12: History of Colleges & Units',
    title: 'History of PUP Colleges & Academic Units',
    tags: [
      'history of colleges', 'oldest college in pup', 'how many colleges does pup have',
      'cluster colleges', 'open university system', 'ous', 'what is pup open university',
      'laboratory high school', 'senior high school', 'itech history', 'technopreneurial school'
    ],
    keywords: [
      'oldest college', 'college of education', '14 colleges', 'cluster colleges',
      'open university', 'ous', 'distance learning', 'itech', 'technopreneurial',
      'bor resolution 900', '2001', '2012 restructuring'
    ],
    response: `### **History of PUP Colleges & Academic Units**

* **Scale:** PUP has **14 colleges**, two high school departments (**Laboratory High School** and **Senior High School**, separated in 2015), the **Open University System (OUS)**, and the **Graduate School**.
* **Oldest Colleges:** College of Education and College of Business Administration both trace back to **1904** courses.
* **Key College Foundations:** College of Accountancy & Finance (**1960**), CCIS (**1969** EDP course under Accountancy), College of Human Kinetics (**1978**), College of Engineering (**1986**), 2001 elevations (CAFA/CADBE, Communication, Law, CTHTM), 2012 restructuring (CAL, CPSPA, CSSD).
* **Cluster Colleges:** Adopted in **1984**.
* **PUP Open University System (OUS):** Described as the **first distance learning institution in the Philippines**; housed inside **NALLRC** (with new Open University building reported opened June 2026).
* **Institute of Technology (ITech):** Began as the Technopreneurial School, later College of Technology, renamed ITech by **BOR Resolution 900, s. 2012**.`,
  },
  {
    id: 'kb_sec_13_22_student_life_culture',
    section: 'Sections 13 & 22: Student Life, Organizations, Culture & Media',
    title: 'Student Life, Traditions, Cultural Groups, Organizations & Media',
    tags: [
      'student life pup', 'pup traditions', 'balik sinta', 'tanglaw fest', 'pylon run',
      'founding anniversary', 'pride march', 'kasarianlan', 'the catalyst', 'the observer',
      'student publication', 'publication of pup', 'pup alumni', 'notable alumni',
      'pup creatv', 'dzmc', 'ucca', 'tanghalang pup', 'banda kawayan', 'fedaapi',
      'notable pup alumni', 'famous pup alumni', 'central student council', 'cosoa',
      'guidance and counseling office', 'student handbook', '111 pylon'
    ],
    keywords: [
      'catalyst', 'observer', 'publication', 'creatv', 'dzmc', 'balik sinta', 'tanglaw fest',
      'pylon run', 'pride march', 'kasarianlan', 'ucca', 'bagong himig', 'fedaapi',
      'alumni', 'bayani agbayani', 'ted failon', 'marina summers', 'satur ocampo',
      'tado jimenez', 'guidance awareness month', '122nd', 'october 2025 walkout'
    ],
    antiKeywords: ['paraseist', 'san juan sports', '122nd founding anniversary', 'philpen', 'national summit'],
    response: `### **PUP Student Life, Traditions, Culture & Alumni**

* **Traditions & Activism:** Month-long **Founding Anniversary** every **October** (122nd in Oct 2026), **Balik Sinta** (July–Aug), **Tanglaw Fest** (Jan), and formerly the **Pylon Run** (until 2019). PUP held one of Asia's earliest Pride Marches (1990s; annual **PUP Pride March** by *Kasarianlan* since 2016), plus student protests (2010, 2013, and Oct 10, 2025 walkout).
* **Publications & Media:** *The Catalyst* (founded Feb 25, 1986), *The Observer*, *PUP CreaTV* (Feb 2013), and radio station *DZMC*.
* **Culture & Student Gov:** More than 100 organizations accredited by COSOA alongside the **Central Student Council**; **UCCA** (*Tanghalang PUP*) oversees groups such as PUP Bagong Himig, Banda Kawayan, Chorale, Rondalla, Maharlika Dance Artists, Filipiniana, Sining-Lahi, Polysound, Brass Band, Bugkos, and Theatre/Hiphop Alliances.
* **Student Services:** Guidance and Counseling Office (holds annual Guidance Awareness Month — 74th in Oct 2026), OSFA, and **FEDAAPI** (alumni, Tahanan ng Alumni).
* **Notable Alumni:** Bayani Agbayani, Ted Failon, Satur Ocampo, Eddie Villanueva, Marina Summers, Tado Jimenez, and Rustica Carpio.`,
  },
  {
    id: 'kb_sec_15_vision_mission_values',
    section: 'Section 15 & 26: Vision, Mission, Philosophy & Governance',
    title: 'Vision, Mission, Philosophy, Core Values & Governance (RA 8292)',
    tags: [
      'what is pup vision', 'pup vision', 'pup mission', 'core values', 'pup values',
      'pup philosophy', 'ten pillars', '12 point agenda', '8 point agenda',
      'institutional development plan', 'idp', 'board of regents', 'ra 8292',
      'layuning makatao', 'karunungan para sa bayan'
    ],
    keywords: [
      'vision', 'mission', 'philosophy', 'core values', 'integrity', 'accountability',
      'excellence', 'service', 'inclusivity', 'epistemic community', 'idp', 'ra 8292',
      'nationalism', 'humanism', 'internationalism'
    ],
    response: `### **PUP Vision, Mission, Philosophy & Governance**

* **Current Vision (revised ~2020):** *"A Leading Comprehensive Polytechnic University in Asia."* *(Earlier 2016–2020 vision: "PUP: The National Polytechnic University" / transforming into an "epistemic community.")*
* **Current Mission:** *"Advance an inclusive, equitable, and globally relevant polytechnic education towards national development."*
* **Core Values (official PUP news):** **Integrity, Accountability, Excellence, Service, and Inclusivity**. *(Handbook INSPIRED acronym values also emphasize Nationalism, Sense of Service, Passion for Learning & Innovation, Respect for Human Rights & Environment, and Democracy.)*
* **Philosophy:** Education as an instrument for developing citizens and building the nation, anchored on **nationalism, humanism, and internationalism**, guided by *"layuning makatao"* and *"karunungan para sa bayan"*.
* **Legal Basis & Governance:** Chartered by **PD 1341 (1978)** and governed by the **Board of Regents under RA 8292** (Higher Education Modernization Act of 1997) via 4-year Institutional Development Plans (IDP; 12-point agenda for 2020–2024; earlier Ten Pillars / 8-point agenda).`,
  },
  {
    id: 'kb_sec_16_symbols_pylon_hymn',
    section: 'Section 16 & 26: Logo, Pylon, Obelisk & PUP Hymn',
    title: 'PUP Logo, Pylon, Obelisk & Imno ng PUP',
    tags: [
      'what does the pup pylon mean', 'pup pylon', 'meaning of pylon', 'mabini obelisk',
      'pup logo', 'meaning of pup logo', 'concentric circles', 'laurel arcs',
      'pup hymn', 'imno ng pup', 'sintang paaralan lyrics'
    ],
    keywords: [
      'pylon', 'three pillars', 'truth excellence wisdom', 'true good beautiful',
      'obelisk', 'logo', 'five pointed star', 'quintessence', 'concentric circles',
      'laurel', 'imno', 'banda kawayan', '1908', '1953', '1978', '1987'
    ],
    response: `### **PUP Logo, Pylon, Obelisk & Hymn**

* **University Logo:**
  * **Five-pointed star (top):** *"Light of the Nation"*, perfection of the human person, and search for truth.
  * **Star + Five White Concentric Circles:** **Quintessence** (highest form of quality), purity, and infinite wisdom.
  * **Two Laurel Arcs:** Excellence and quality of education.
  * **Red & Blue Bands + Maroon Color:** Nationalism, Filipinism, nation-building, and traditional Maroon color *(earlier logos: 1908, 1953, 1978)*.
* **The Pylon (Main Icon & Mascot Name):** Originally represented *the true, the good, and the beautiful* (or wisdom, strength, and beauty). **Since 1987**, its three pillars represent **truth, excellence, and wisdom**.
* **Mabini Obelisk:** Monument built during the Guevarra period bearing the University Star logo.
* **PUP Hymn (*Imno ng PUP*):** Opened by *"Sintang Paaralan"*, formulated under President Prudente (1986). Lyrics are officially published on **www.pup.edu.ph**.`,
  },
  {
    id: 'kb_sec_17_admissions_pupcet',
    section: 'Section 17 & 26: Admissions, PUPCET, Transferees, Shiftees & Returnees',
    title: 'PUP Admissions, PUPCET (AY 2026–2027), Transferees, Shiftees & Returnees',
    tags: [
      'how to apply to pup', 'pupcet', 'pup iapply', 'what gwa do i need', 'passing score for pupcet',
      'can i apply to more than one pup campus', 'epermit', 'cadbe aptitude test', 'cqs',
      'college qualifying score', 'transferee', 'shiftee', 'returning student', 'readmission',
      'als passer admission', 'pept admission', 'secured slot', 'pupcet 2026'
    ],
    keywords: [
      'pupcet', 'iapply', 'admission', 'gwa', '82%', 'pept', 'als', 'epermit',
      'one campus', 'null and void', 'passing score', 'cqs', 'cadbe', 'aptitude test',
      'transferee', 'honorable dismissal', 'shiftee', 'shifting form', 'readmission',
      'ous application', 'may 26 2026', 'form 138', 'lrn'
    ],
    antiKeywords: ['san juan admission email', 'loa', 'leave of absence'],
    response: `### **PUP Admissions, PUPCET (AY 2026–2027 Reference) & Other Routes**

**Eligibility for Freshmen (PUPCET):**
* **Grade 12 graduating students**; **SHS graduates** from earlier years who have not enrolled in any technical/diploma/degree program with **GWA ≥ 82%**; **PEPT passers** with ≥ 82% average in 5 subjects; or **DepEd ALS A&E passers** certified college-eligible (percentile ≥ 82%, standard score ≥ 100, essay ≥ 82%).

**How to Apply & Key Rules:**
1. Apply **free** via **PUP iApply** (www.pup.edu.ph/iapply) — do not pay anyone to apply for you.
2. Upload Grade 11 Form 138/report card (with LRN and Sem 1 & 2 GWA), then claim & print your **color ePermit** (~6–20 working days after finalizing).
3. **Strict 1-Campus Rule:** Apply/take PUPCET in **only one PUP campus** per academic year (multiple applications are **null and void**; non-transferable).
4. **No fixed passing score:** Ranking uses the **College Qualifying Score (CQS)** (PUPCET + GWA) and program slot limits. Starting **2026**, passers split into *secured-slot* and *first-come, first-served*; Architecture/Interior Design require the **CADBE Aptitude Test**. *(Note: Check iApply each academic year for updated schedules; Sta. Mesa 2026–2027 app window was Nov 10–Dec 31, 2025, tests Jan–Feb 2026, results May 26, 2026.)*

**Other Routes:**
* **Transferees:** Separate iApply entry; submit Transfer Credential/Honorable Dismissal & TOR (some colleges require ≥ 2.0 GWA with no failed/dropped/withdrawn subjects; slot-dependent).
* **Shiftees:** Submit Shifting Form acknowledged by releasing college, accepting college, and Registrar (slot-dependent).
* **Returning Students:** Apply for readmission via Admission Services with clearances to receive a Re-admission Certificate.`,
  },
  {
    id: 'kb_sec_18_tuition_scholarships',
    section: 'Section 18 & 26: Tuition, Free Higher Education (RA 10931) & Scholarships',
    title: 'Tuition, RA 10931 Free Education & OSFA Scholarships',
    tags: [
      'is pup tuition free', 'tuition fee', 'ra 10931', 'universal access to quality tertiary education',
      'why was pup tuition so low', '12 pesos per unit', 'osfa', 'scholarship',
      'office of scholarship and financial assistance', 'entrance scholarship', 'resident scholarship'
    ],
    keywords: [
      'tuition', 'free tuition', 'ra 10931', '12 per unit', 'p500', 'iapply free',
      'osfa', 'scholarship', 'entrance scholarship', 'resident scholarship',
      'special grants', 'cubao lions', 'pfcco', 'piso plus', 'del rosario'
    ],
    response: `### **PUP Tuition, RA 10931 & Scholarships**

* **Free Higher Education (RA 10931, 2017):** Tuition and most school fees (library, computer, lab, ID, athletic, admission, development, guidance, handbook, registration, medical/dental, cultural) are **free** for qualified Filipino undergraduates (students may opt out and pay).
* **PUPCET Application:** **Free** through PUP iApply *(historically ~₱500 before free tuition; undergraduate tuition used to be ₱12/unit since 1979)*.
* **Office of Scholarship & Financial Assistance (OSFA):**
  * **Entrance Scholarship** (financially challenged incoming students)
  * **Resident Scholarship** (exemplary academic achievement per semester)
  * **Special Grants** (private & government agencies — e.g., Jesus V. del Rosario Foundation, Cubao Lions Scholarship Foundation [Nov 7, 2025 MOA], PFCCO-NCR ₱15,000/sem grant for Cooperatives students)
  * **Student-Athletes:** Received PISO Plus accounts for allowances in February 2026.`,
  },
  {
    id: 'kb_sec_19_sta_mesa_programs',
    section: 'Section 19 & 26: Colleges & Programs at PUP Sta. Mesa',
    title: 'PUP Sta. Mesa Colleges, Degree Programs, ITech, OUS & Graduate School',
    tags: [
      'programs at pup sta mesa', 'courses offered in pup manila', 'colleges in pup',
      'what programs does college of engineering offer', 'what programs does ccis offer',
      'does pup offer nursing', 'nursing program pup', 'bsit sta mesa', 'bscs sta mesa',
      'itech diploma programs', 'open university programs', 'graduate school', 'college of law'
    ],
    keywords: [
      'caf', 'cadbe', 'cafa', 'cal', 'cba', 'coc', 'ccis', 'coed', 'college of engineering',
      'chk', 'cpspa', 'college of sciences', 'cssd', 'cthtm', 'nursing', 'nutrition and dietetics',
      'railway engineering', 'diploma', 'ous programs', 'bsa', 'bscs', 'bsit', 'bsce', 'bsarchi'
    ],
    antiKeywords: ['san juan programs', 'san juan offer', 'pupsj courses', 'sanjuan'],
    response: `### **Colleges & Programs at PUP Sta. Mesa (PUP SINTA List)**

* **CAF:** BS Accountancy (BSA), BSBA Financial Management (BSBAFM), BS Management Accounting (BSMA)
* **CADBE** *(formerly CAFA)*: BS Architecture (BS-ARCHI), BS Interior Design (BSID), BS Environmental Planning (BSEP)
* **CAL:** AB Filipinolohiya, AB Philosophy, AB English Language Studies, AB Literary & Cultural Studies, BPEA Theater Arts
* **CBA:** BSBA Marketing Management, BSBA HRM, BS Entrepreneurship, BS Office Administration
* **CoC:** BAPR, AB Broadcasting, AB Communication Research, AB Journalism
* **CCIS:** BS Computer Science (BSCS), BS Information Technology (BSIT)
* **CoEd:** BEED, BTLEd (HE/IA/ICT), BSEd (English/Filipino/Math/Social Studies/Science), BLIS, BECED
* **CE:** BS Civil, Computer, Electrical, Electronics, Industrial, Mechanical, & Railway Engineering Management
* **CHK:** BPEd, BS Exercise & Sports Sciences
* **CPSPA:** AB Political Science, BPA, AB Political Economy, BPA Fiscal Administration
* **CS:** BS Biology, Chemistry, Mathematics, Applied Math, Statistics, Physics, **Nutrition & Dietetics**, Food Technology *(Note: **No Nursing program** is in the March 2025 Sta. Mesa list.)*
* **CSSD:** AB History, BS Economics, BS Psychology, AB Sociology, BS Cooperatives, AB Philippine Studies
* **CTHTM:** BS Hospitality, Tourism, & Transportation Management
* **College of Law** *(building under construction at Rizal Campus)*; **ITech Diplomas** (DIT, DOMT, DCPET, DEET, DECET, DMET, DCVET, DREMT); **OUS** undergraduate programs; & **Graduate School** (M.H. del Pilar Campus & CoEd).`,
  },
  {
    id: 'kb_sec_20_campus_directory',
    section: 'Section 20 & 26: PUP System Campus Directory',
    title: 'PUP Branches and Satellite Campuses (27 Campuses)',
    tags: [
      'how many campuses does pup have', 'pup campuses', 'branches of pup', 'pup branches',
      'list of pup campuses', 'pup satellite campuses', 'lgu funded campuses',
      'vp for branches and campuses', 'metro manila pup campuses'
    ],
    keywords: [
      'campuses', 'branches', 'satellites', '27 campuses', '26 campuses', '20 campuses',
      'metro manila', 'central luzon', 'southern luzon', 'quezon city', 'paranaque',
      'taguig', 'caloocan', 'bataan', 'cabiao', 'maragondon', 'sto tomas', 'lopez',
      'sablayan', 'bansud', 'ragay', 'leyte', 'binan', 'santa rosa'
    ],
    response: `### **PUP Branches and Satellite Campuses**

Recent 2026 reports cite **more than 107,000 students across 27 campuses and learning centers** *(2026 PUPCET schedule listed 26 campuses; ~10 campuses are funded/supported by LGUs)*. Campuses are led by directors under the VP for Branches and Campuses:

* **Metro Manila:** **Sta. Mesa** (A. Mabini, NDC Compound, M.H. del Pilar), **Rizal / S.H. Loyola** (Sampaloc), **Quezon City** (Commonwealth), **San Juan** (Addition Hills, est. 2008), **Parañaque**, **Taguig**, **Caloocan** (Deparo, newly opened).
* **Central Luzon:** **Bataan** (Mariveles), **Cabiao** (Nueva Ecija), and Bulacan OU extension (**Sta. Maria, Pulilan, Pandi**).
* **Southern Luzon & Visayas:** **Quezon** (Lopez — first branch est. June 1979, Mulanay, General Luna, Unisan), **Batangas** (Sto. Tomas, Talisay), **Cavite** (Maragondon, Alfonso), **Laguna** (Biñan, Calauan, San Pedro, Sta. Rosa, Pakil ext.), **Mindoro** (Bansud, Sablayan), **Camarines Sur** (Ragay), and **Visayas** (Leyte — new).`,
  },
  {
    id: 'kb_sec_23_calendar_enrollment',
    section: 'Section 23 & 33: Academic Calendar, SIS Enrollment & Class Size',
    title: 'Academic Calendar, SIS Login & Online Enrollment',
    tags: [
      'academic calendar pup', 'how many semesters', 'where do i log in to see my enrollment and grades',
      'student information system', 'pup sis', 'sisstudents', 'what is pup sinta', 'pup sinta', 'pupsinta', 'class size',
      'august start calendar', 'june academic calendar'
    ],
    keywords: [
      'academic calendar', 'semester', 'summer term', 'sis', 'sisstudents', 'pupsinta',
      'freshservice', 'emabini', 'odrs', 'enrollment', 'grades', 'class size', '40 to 50',
      'overcrowding', 'summer 2026'
    ],
    response: `### **Academic Calendar, SIS & Enrollment Notes**

* **Term Structure:** PUP runs **two semesters plus a summer term** (reverted from the AY 2017–2018 August start back to June). Specific dates change every year per campus.
* **Student Information System (SIS):** Enrollment and grades are accessed online at **sisstudents.pup.edu.ph**. *(Summer 2026 online registration ran June 25–27, 2026; 2nd Sem 2025–2026 grades around June 17–July 3, 2026.)*
* **Help & Online Portals:**
  * Help Desk / Support: **PUP SINTA** (pupsinta.freshservice.com)
  * Admissions: **PUP iApply** (www.pup.edu.ph/iapply)
  * Document Requests: **ODRS** (odrs.pup.edu.ph)
  * Learning Management: **eMabini** (emabini.pup.edu.ph) & PUP WebMail
* **Average Class Size:** Around **40 to 50 students** *(classroom overcrowding is an acknowledged challenge)*.`,
  },
  {
    id: 'kb_sec_24_research_rankings',
    section: 'Section 24: Research, Accreditation & Rankings',
    title: 'PUP Research, AACCUP Accreditation & University Rankings',
    tags: [
      'pup research', 'pup accreditation', 'aaccup', 'ched center of development',
      'pup rankings', 'qs stars', 'qs asia', 'unirank', 'wuri', 'jobstreet survey',
      'mabini review', 'engineering and science research center'
    ],
    keywords: [
      'research', 'accreditation', 'aaccup', 'rankings', 'qs stars', 'three star',
      'unirank', 'wuri', 'jobstreet', 'ched', 'mabini review', 'royal pineda', 'journals'
    ],
    response: `### **PUP Research, Accreditation & Rankings**

* **Research Center & Journals:** Led by the Office of the VP for Research, Extension, Planning and Development, anchored at the **Engineering and Science Research Center** *(designed by alumnus architect Royal Pineda)*. CHED-accredited journals: *Mabini Review*, *PUP Journal of Science and Technology*, and *Social Sciences and Development Review*.
* **Accreditation:** As of July 2022, all academic programs are **AACCUP-accredited** (with **28 at the highest level**). Journalism and Filipino hold **CHED Center of Development** status; BSIT was a CHED CODE (2000–2006).
* **Rankings *(verify latest before quoting)*:**
  * **QS Stars:** Overall **Three-Star rating (2023)**; **88th** in QS Asia South-Eastern Asia / **551–660** in Asia (2024)
  * **uniRank 2025:** **No. 2** among 232 Philippine universities *(per PUP news)*
  * **WURI 2024:** **271st** in Global Top 300 Innovative Universities *(unofficial source)*
  * **2018 JobStreet Survey:** Top employers' choice overall *(per Wikipedia)*`,
  },
  {
    id: 'kb_sec_25_latest_2024_2026',
    section: 'Section 25: Latest PUP Developments (2024–2026)',
    title: 'Latest PUP News & Developments (2024–2026)',
    tags: [
      'latest pup news', 'recent developments pup', '2026 developments', 'philpen',
      '122nd founding anniversary', 'pup budget 2027', 'dpwh pup building', 'up manila mou', 'ncda moa',
      'board of investments', 'national summit on polytechnic education', 'asias modern hero'
    ],
    keywords: [
      '2024', '2025', '2026', '2027 budget', '15.7 billion', 'vince dizon', 'dpwh',
      'philpen', 'up manila', 'ncda', 'national summit', 'polytechnic education', 'latest news pup'
    ],
    antiKeywords: ['cias announcement', 'campus announcement', 'latest announcements'],
    response: `### **Latest PUP Developments (2024–2026)**

* **Leadership & Award:** Dr. Manuel M. Muhi is serving his **second term (2024–2028)** and was named an *"Asia's Modern Hero"* awardee in 2026; **Dr. Emanuel C. De Guzman** serves as VP for Academic Affairs.
* **Budget & Buildings:** Pres. Muhi reported **107,000+ students across 27 campuses/learning centers** and proposed a **₱15.7 billion 2027 budget**. In March 2026, DPWH Secretary Vince Dizon pledged 2027 budget funds to complete stalled classroom & admin buildings.
* **2026 Partnerships & Events:**
  * **July 23, 2026:** MOU with **UP Manila** (clinical preceptorship & public service).
  * **October 14–16, 2026:** First **National Summit on Polytechnic Education** & launch of **PhilPEN** (*Philippine Polytechnic Education Network*) during the **122nd Founding Anniversary**.
  * Also signed an industry-academe MOU with the **Board of Investments (BOI)** and an inclusion MOA with the **NCDA** *(with the Graduate School)*; **National Polytechnic University** bills remained unpassed after 2019 & 2025 vetoes.`,
  },
  {
    id: 'kb_sec_27_sj_quick_facts',
    section: 'Section 27 & 33: PUP San Juan Campus Quick Facts & Contact',
    title: 'PUP San Juan Quick Facts, Address, Contact & Motto',
    tags: [
      'where is pup san juan', 'pup san juan address', 'how do i contact pup san juan',
      'pup san juan phone', 'pup san juan telephone', 'pup san juan email',
      'what is pup san juan motto', 'pup san juan motto', 'san juans motto', 'motto of pup san juan', 'tanglaw ng bayan sa dambana ng kagitingan',
      'addition hills', 'ortega st', 'coordinates of pup san juan', 'pupsj contact',
      'registrar email', 'admission email', 'academic email'
    ],
    keywords: [
      'san juan', 'pupsj', 'pupsjc', '223 ortega', 'ortega', 'addition hills', '1500',
      '7738-5071', '5335-1787', '5335-1777', 'sanjuan@pup.edu.ph',
      'sanjuan.admission', 'sanjuan.registrar', 'sanjuan.academic', 'dambana ng kagitingan',
      'pinaglabanan', '14.5944', '121.0402', 'elementary school', 'contact'
    ],
    antiKeywords: ['sta mesa address', 'anonas', 'how do i get to gym', 'room', 'head of student affairs', 'campus registrar', 'academic programs head'],
    response: `### **PUP San Juan Campus — Quick Facts & Contact Info**

* **Official Name:** Polytechnic University of the Philippines, San Juan City Campus *(PUP San Juan / PUPSJ / PUPSJC)*
* **Address:** **223 Ortega St. cor. A. Mabini St., Brgy. Addition Hills, San Juan City, Metro Manila 1500** *(~14.5944 N, 121.0402 E; former Addition Hills Elementary School site)*
* **Telephone:** **(+63 2) 7738-5071** *(University trunk lines: (+63 2) 5335-1787 or 5335-1777)*
* **Official Emails:**
  * General Inquiries: **sanjuan@pup.edu.ph**
  * Admissions Office: **sanjuan.admission@pup.edu.ph**
  * Campus Registrar: **sanjuan.registrar@pup.edu.ph**
  * Academic Concerns: **sanjuan.academic@pup.edu.ph**
* **Established & Status:** Established **February 20, 2008** *(MOA between City of San Juan & PUP)*; converted into a national-budget regular PUP campus via **Republic Act 11348** (signed July 25, 2019).
* **Campus Motto:** *"Tanglaw ng Bayan sa Dambana ng Kagitingan"*
* **Campus Director:** **Cecilia Reyes Alagon**, Associate Professor IV
* **Student Online Portals:** **PUP iApply** (pup.edu.ph/iapply), **SIS** (sisstudents.pup.edu.ph), **PUP SINTA** (pupsinta.freshservice.com), **eMabini** (emabini.pup.edu.ph), and PUP WebMail.`,
  },
  {
    id: 'kb_sec_28_sj_programs',
    section: 'Section 28 & 33: PUP San Juan Programs Offered',
    title: 'PUP San Juan Academic Programs Offered',
    tags: [
      'what programs does pup san juan offer', 'what courses does pup san juan offer',
      'pup san juan programs', 'pup san juan courses', 'pupsj courses', 'pupsj programs',
      'does pup san juan offer nursing', 'does pup san juan offer engineering',
      'does pup san juan offer elementary education', 'diploma in pup san juan', 'dict', 'dit'
    ],
    keywords: [
      'san juan programs', 'san juan courses', 'pupsj', 'bsa', 'bsba-fm', 'bsbafm',
      'bsent', 'bshm', 'bsit', 'bspsy', 'bseden', 'dit', 'dict',
      'accountancy', 'financial management', 'entrepreneurship', 'hospitality',
      'psychology', 'secondary education', 'nursing', 'engineering'
    ],
    antiKeywords: ['sta mesa program list', 'main campus courses', 'ccis sta mesa', 'head of student affairs', 'campus registrar', 'campus director', 'officials'],
    response: `### **PUP San Juan Campus — Programs Offered (PUP SINTA / Official Page)**

**Undergraduate Degree Programs (7):**
1. **BS Accountancy (BSA)**
2. **BS Business Administration major in Financial Management (BSBA-FM / BSBAFM)**
3. **BS Entrepreneurship (BSENT)**
4. **BS Hospitality Management (BSHM)**
5. **BS Information Technology (BSIT)**
6. **BS Psychology (BSPSY)**
7. **Bachelor of Secondary Education major in English (BSEDEN)**

**Diploma Program:**
* **Diploma in Information Technology (DIT)** *(listed as **Diploma in Information and Communications Technology / DICT** on the campus page — confirm with campus)*

*Note: **Nursing, Engineering, and Elementary Education are NOT offered at PUP San Juan** in the current official list (the only Education major is BSEd–English). Offerings can change per academic year; verify with PUP iApply and the campus.*`,
  },
  {
    id: 'kb_sec_29_sj_officials',
    section: 'Section 29 & 33: PUP San Juan Officials & Offices',
    title: 'PUP San Juan Campus Director, Officials & Office Heads',
    tags: [
      'who is the campus director of pup san juan', 'campus director of pup san juan',
      'who is the director', 'who is the director now', 'who is the current director',
      'who is our director', 'current director', 'current campus director', 'director now',
      'director of pup san juan', 'director of pupsj', 'sinong director', 'sino ang director',
      'who is the academic head', 'who is the head of academic programs',
      'who is the osas head', 'who is the head of student affairs',
      'who is the registrar', 'who is the guidance counselor',
      'pup san juan officials', 'pup san juan faculty heads', 'pupsj officials',
      'head of academic programs', 'campus registrar san juan', 'head of student affairs san juan',
      'guidance counselor san juan', 'head of admissions san juan', 'ojt coordinator',
      'collecting and disbursing officer', 'cultural affairs head', 'research focal person', 'extension coordinator'
    ],
    keywords: [
      'director', 'campus director', 'officials', 'office heads', 'academic head', 'osas head', 'registrar',
      'alagon', 'cecilia alagon', 'pagalilawan', 'alfred pagalilawan',
      'biason', 'peter glenn biason', 'samonte', 'giscelle samonte', 'corpuz', 'maria carina corpuz',
      'valdez-de vera', 'rizza', 'nartea', 'mecmack nartea', 'arellano', 'anna madonna arellano',
      'mendoza', 'jane mendoza', 'saguindan', 'ian saguindan', 'espiritu', 'ronette espiritu'
    ],
    antiKeywords: [
      'osfa', 'scholarship', 'ched regional director',
      'past directors', 'former directors', 'history of directors', 'list of campus directors'
    ],
    response: OFFICIALS_RESPONSE_TEXT,
  },
  {
    id: 'kb_sec_30_sj_history_ra11348',
    section: 'Section 30 & 33: PUP San Juan History & RA 11348',
    title: 'PUP San Juan History & Republic Act 11348',
    tags: [
      'when was pup san juan founded', 'who started pup san juan',
      'is pup san juan funded by the city government', 'what is ra 11348',
      'republic act 11348', 'pup san juan campus act', 'history of pup san juan',
      'jv ejercito', 'city ordinance no 6', 'board resolution 613', 'mapamore'
    ],
    keywords: [
      'ra 11348', '11348', 'july 25 2019', 'february 20 2008', 'march 14 2008',
      'december 13 2007', 'january 21 2008', 'ejercito', 'ordinance 6', 'resolution 613',
      'city resolution 32', 'jve-c-13', 'mapamore', 'software freedom day', 'als 2018'
    ],
    response: `### **PUP San Juan History & Republic Act 11348**

**How PUP San Juan Was Founded:**
* **2007:** San Juan Mayor **Joseph Victor "JV" G. Ejercito** issued *Memo Order No. JVE-C-13, s. 2007*; the Sangguniang Panlungsod passed **City Resolution No. 32** (Dec 13, 2007) authorizing the MOA.
* **Jan 21, 2008:** **City Ordinance No. 6, s. 2008** established and funded the campus at the former Addition Hills Elementary School site.
* **February 20, 2008:** MOA signed by Mayor JV Ejercito and PUP Pres. Dr. Dante G. Guevarra *(official founding date)*.
* **Mar 14, 2008:** PUP Board of Regents ratified the MOA via **Board Resolution No. 613, s. 2008**.
* **2016 & 2018:** Hosted Software Freedom Day & supported OpenStreetMap *MapAmore* (2016); opened free tertiary education to ALS passers (2018).
* **July 25, 2019 — Republic Act 11348 (*PUP-San Juan Campus Act*):** Transitioned PUP San Juan from a locally funded LGU campus into an official **nationally funded regular campus** of the PUP System, providing technical, undergraduate & graduate programs, research/extension mandates, scholarships/affirmative action, and non-discrimination.`,
  },
  {
    id: 'kb_sec_31_sj_admission_odrs',
    section: 'Section 31 & 33: PUP San Juan Admission, Free Tuition & ODRS',
    title: 'PUP San Juan Admission, Enrollment & Document Requests (ODRS)',
    tags: [
      'how to enter pup san juan', 'do i need to take pupcet to enter pup san juan',
      'pup san juan admission', 'is tuition free at pup san juan',
      'online document request system', 'odrs', 'request tor san juan'
    ],
    keywords: [
      'odrs', 'odrs.pup.edu.ph', 'sanjuan.admission', 'sanjuan.registrar',
      'sanjuan.academic', 'san juan pupcet', 'free tuition san juan'
    ],
    response: `### **PUP San Juan — Admission, Enrollment & Document Requests**

* **PUPCET Requirement:** Yes — freshmen apply **free** via **PUP iApply** (www.pup.edu.ph/iapply), choose **San Juan** *(remember: only one PUP campus per academic year)*, and generally need **≥ 82% GWA** plus competitive ranking for program slots.
* **Free Tuition:** Qualified Filipino undergraduates receive free tuition under **RA 10931**, with the campus funded through the national budget under **RA 11348**.
* **Document Requests:** Available through **PUP ODRS** (odrs.pup.edu.ph) or the **Campus Registrar**.
* **Campus Contacts:** Admissions (sanjuan.admission@pup.edu.ph), Registrar (sanjuan.registrar@pup.edu.ph), Academic (sanjuan.academic@pup.edu.ph).`,
  },
  {
    id: 'kb_sec_32_sj_facilities_student_life',
    section: 'Section 32 & 33: PUP San Juan Facilities & Campus Life',
    title: 'PUP San Juan Campus Facilities, Organizations & Sports',
    tags: [
      'what facilities does pup san juan have', 'pup san juan facilities',
      'facilities of pupsj', 'does pup san juan have a gym', 'computer laboratories san juan',
      'showroom hospitality management', 'the paraseist', 'intramural meet san juan',
      'sports in pup san juan'
    ],
    keywords: [
      'multi-purpose hall', 'audio-visual rooms', 'avr', 'computerized library',
      'showroom', 'three computer laboratories', 'paraseist', 'pickleball',
      'badminton', 'chess', 'table tennis', 'volleyball', 'basketball', 'mr and ms pup san juan'
    ],
    antiKeywords: ['where is the gym', 'directions to', 'wayfinding', 'floor plan', 'sta mesa'],
    response: `### **PUP San Juan Campus — Facilities & Student Life *(including 2021 Campus Site notes)***

* **Campus Facilities:**
  * **Gymnasium** (physical training, games, Intramural Meet)
  * **Multi-purpose Hall** (university & student org events)
  * **Two (2) Audio-Visual Rooms (AVR)** (academic presentations & thesis defenses)
  * **Computerized Library**
  * **Three (3) Computer Laboratories**
  * **BSHM Showroom** (simulation room for Hospitality Management)
* **Student Life & Sports:** Founding Anniversary (around February), **Intramural Meet**, board exam passer recognitions, regional youth journalism workshops, sports (*badminton, basketball, chess, volleyball, pickleball, table tennis*), and student publication ***The Paraseist***.`,
  },
  {
    id: 'kb_sec_34_sj_directors',
    section: 'Section 34: PUP San Juan Campus Directors (2008–Present)',
    title: 'History of PUP San Juan Campus Directors (2008–Present)',
    tags: [
      'pup san juan campus directors', 'list of campus directors', 'former campus directors of pup san juan',
      'past directors of pup san juan', 'zenaida sarmiento', 'jaime gutierrez',
      'edgardo delmo', 'cecilia alagon', 'first director of pup san juan'
    ],
    keywords: [
      'campus directors', 'sarmiento', 'gutierrez', 'delmo', 'alagon',
      '2008', '2009', '2022', '2024', 'former director', 'past director'
    ],
    response: DIRECTORS_RESPONSE_TEXT,
  },
  {
    id: 'kb_sec_guidelines_help',
    section: 'Chatbot Answering Guidelines & Official Portals',
    title: 'Official PUP Websites & Support Portals',
    tags: [
      'pup website', 'official pup website', 'pup portals', 'help portal',
      'pup sinta', 'emabini', 'odrs portal', 'pup iapply link'
    ],
    keywords: [
      'pup.edu.ph', 'freshservice', 'pupsinta', 'emabini', 'odrs', 'sisstudents', 'official links'
    ],
    antiKeywords: ['hello', 'hi', 'thanks'],
    response: `### **Official PUP Websites & Student Portals**

* **Main Website:** www.pup.edu.ph
* **Admissions / PUPCET:** **PUP iApply** (www.pup.edu.ph/iapply)
* **Grades & Enrollment:** **PUP SIS** (sisstudents.pup.edu.ph)
* **Help Desk & Support:** **PUP SINTA** (pupsinta.freshservice.com)
* **Online Document Requests:** **PUP ODRS** (odrs.pup.edu.ph)
* **E-Learning Portal:** **eMabini** (emabini.pup.edu.ph)`,
  }
];

// Build plain-text chunks automatically for MySQL handbook_chunks sync
for (const entry of PUP_KB_ENTRIES) {
  const plainBody = entry.response
    .replace(/\*\*/g, '')
    .replace(/\*/g, '')
    .split(String.fromCharCode(96)).join('')
    .replace(/#{1,4}\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  entry.chunkText = `[SECTION: PUP KNOWLEDGE BASE — ${entry.section.toUpperCase()}] ${entry.title}. ${plainBody}`;
}

/**
 * Weighted semantic/keyword matcher across an entry list.
 * Returns { entry, score } or null when below threshold.
 */
function scoreEntry(normMsg, msgTokens, entry) {
  let score = 0;

  // Negative exclusion terms prevent cross-module false positives
  if (Array.isArray(entry.antiKeywords)) {
    for (const anti of entry.antiKeywords) {
      if (matchesPhrase(normMsg, anti)) {
        score -= 7;
      }
    }
  }

  // High-weight curated tags / intent phrases
  if (Array.isArray(entry.tags)) {
    for (const tag of entry.tags) {
      if (matchesPhrase(normMsg, tag)) {
        const wordCount = normalizeQuery(tag).split(' ').length;
        score += wordCount >= 2 ? 7 + wordCount * 2 : 6;
      }
    }
  }

  // Title overlap bonus
  if (entry.title && msgTokens.length) {
    const titleTokens = new Set(tokenizeQuery(entry.title));
    let titleHits = 0;
    for (const tok of msgTokens) {
      if (titleTokens.has(tok)) titleHits++;
    }
    if (titleHits > 0) {
      score += titleHits * 3;
      if (titleHits >= 2 && titleHits / Math.max(1, msgTokens.length) >= 0.5) {
        score += 4;
      }
    }
  }

  // Keyword hits (whole-word boundaries avoid substring noise like 'it' in 'with')
  if (Array.isArray(entry.keywords)) {
    let kwHits = 0;
    for (const kw of entry.keywords) {
      if (matchesPhrase(normMsg, kw)) {
        const wordCount = normalizeQuery(kw).split(' ').length;
        score += wordCount >= 2 ? 4 + wordCount : 3;
        kwHits++;
      }
    }
    if (kwHits >= 3) score += 3;
  }

  return score;
}

function matchKnowledgeBase(message, entries = PUP_KB_ENTRIES, minScore = 6) {
  const normMsg = normalizeQuery(message);
  if (!normMsg) return null;
  const msgTokens = tokenizeQuery(message);
  if (!msgTokens.length && normMsg.length < 3) return null;

  let bestEntry = null;
  let bestScore = 0;

  for (const entry of entries) {
    const sc = scoreEntry(normMsg, msgTokens, entry);
    if (sc > bestScore) {
      bestScore = sc;
      bestEntry = entry;
    }
  }

  return bestScore >= minScore ? { entry: bestEntry, score: bestScore } : null;
}

function getTopKnowledgeMatches(message, entries = PUP_KB_ENTRIES, limit = 2, minScore = 4) {
  const normMsg = normalizeQuery(message);
  const msgTokens = tokenizeQuery(message);
  if (!normMsg || !msgTokens.length) return [];

  const scored = [];
  for (const entry of entries) {
    const sc = scoreEntry(normMsg, msgTokens, entry);
    if (sc >= minScore) scored.push({ entry, score: sc });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

let _kbSyncPromise = null;
async function syncKnowledgeBaseChunks(force = false) {
  if (_kbSyncPromise && !force) return _kbSyncPromise;
  _kbSyncPromise = (async () => {
    const conn = await pool.getConnection();
    try {
      const [cols] = await conn.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'handbook_chunks' AND COLUMN_NAME = 'source'`
      );
      if (!cols.length) {
        try {
          await conn.query(
            `ALTER TABLE handbook_chunks ADD COLUMN source VARCHAR(64) NOT NULL DEFAULT 'handbook_2019' AFTER chunk_index`
          );
        } catch (colErr) {
          if (colErr.errno !== 1060) throw colErr;
        }
      }

      await conn.beginTransaction();
      await conn.query(`DELETE FROM handbook_chunks WHERE source = 'pup_kb_pdf'`);
      let chunkIdx = 1000;
      for (const entry of PUP_KB_ENTRIES) {
        await conn.query(
          `INSERT INTO handbook_chunks (chunk_text, chunk_index, source) VALUES (?, ?, 'pup_kb_pdf')`,
          [entry.chunkText, chunkIdx++]
        );
      }
      await conn.commit();
      return { synced: PUP_KB_ENTRIES.length };
    } catch (err) {
      try { await conn.rollback(); } catch (_) {}
      console.error('[KB] Failed to sync pup_kb_pdf into handbook_chunks:', err.message);
      throw err;
    } finally {
      conn.release();
    }
  })();
  return _kbSyncPromise;
}

module.exports = {
  PUP_KB_ENTRIES,
  matchKnowledgeBase,
  getTopKnowledgeMatches,
  syncKnowledgeBaseChunks,
  scoreEntry,
};
