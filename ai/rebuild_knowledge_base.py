"""
Rebuild PUPSJ HUB AI Chatbot Knowledge Base
Includes:
- PART I: PUP Institutional Profile, History & Quality Policy (Vision, Mission, Strategic Goals, Core Values INSPIRED, Quality Policy English & Tagalog, PUP San Juan History & Profile RA 11348)
- PART II: University Student Services & Citizen's Charter (All 15 Student Services)
- PART III: PUP Student Handbook 2019 Revised Edition (Titles 1 - 11, Delinquency Matrix RA 10931, Appendix 1 PWD Guidelines)
- Existing AY 2024-2025 Scholarship & ODRS chunks
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ai.ml.retriever import HandbookRetriever, SemanticRetriever

MASTER_KNOWLEDGE_CHUNKS = [
    # ── PART I: Institutional Identity ──────────────────────────────────────────
    (
        "[SECTION: INSTITUTIONAL PROFILE] [SECTION: PUP VISION] [SECTION: STUDENT HANDBOOK VISION] "
        "POLYTECHNIC UNIVERSITY OF THE PHILIPPINES (PUP) VISION:\n"
        "• Primary Institutional Vision: A Leading Comprehensive Polytechnic University in Asia.\n"
        "• Student Handbook (2019 Revised Edition) Vision: Clearing the paths while laying new foundations to transform the Polytechnic University of the Philippines into an epistemic community.\n\n"
        "PUP's vision guides the institution in offering top-quality, inclusive polytechnic education, producing globally recognized professionals, and pacing contemporary national development across Asia."
    ),
    (
        "[SECTION: INSTITUTIONAL PROFILE] [SECTION: PUP MISSION] "
        "POLYTECHNIC UNIVERSITY OF THE PHILIPPINES (PUP) MISSION:\n"
        "Advance An Inclusive, Equitable, And Globally Relevant Polytechnic Education Towards National Development.\n\n"
        "PUP is committed to delivering democratized access to quality education, fostering innovation, conducting high-impact research and extension services, and building human capital for national and international community development."
    ),
    (
        "[SECTION: INSTITUTIONAL PROFILE] [SECTION: STRATEGIC GOALS] [SECTION: 11 STRATEGIC GOALS] "
        "PUP STRATEGIC GOALS (11 Strategic Goals across 3 Pillars):\n"
        "• Pillar 1: Teaching and Learning\n"
        "  - SG 1: Innovative Curricula and Instruction\n"
        "  - SG 2: Empowered, Expert, and Productive Faculty Members\n"
        "  - SG 3: Holistic Student Development\n"
        "• Pillar 2: Research and Extension\n"
        "  - SG 4: Intensified Research Innovation, Dissemination, and Utilization\n"
        "  - SG 5: Strengthened Sustainable and Impactful Extension Program\n"
        "  - SG 6: Expanded Research and Extension Networks with Local, National, and International Partners\n"
        "• Pillar 3: Internal Governance\n"
        "  - SG 7: Transformational University Leadership\n"
        "  - SG 8: Judicious and Ethical Stewardship of Physical and Financial Resources\n"
        "  - SG 9: Effective and Efficient Human Resource Management\n"
        "  - SG 10: Excellent Citizen/Client Satisfaction\n"
        "  - SG 11: Smart Campuses"
    ),
    (
        "[SECTION: INSTITUTIONAL PROFILE] [SECTION: CORE VALUES] [SECTION: INSPIRED] "
        "PUP CORE VALUES (I - N - S - P - I - R - E - D):\n"
        "• I — Integrity and Accountability: Transparent, ethical stewardship and upright governance.\n"
        "• N — Nationalism: Love of country and service to the Filipino people.\n"
        "• S — Sense of Service: Altruism and proactive commitment to community welfare.\n"
        "• P — Passion for Learning and Innovation: Unceasing quest for knowledge, discovery, and creative problem-solving.\n"
        "• I — Inclusivity: Equal opportunities for all, leaving no learner behind.\n"
        "• R — Respect for Human Rights and the Environment: Upholding human dignity and ecological sustainability.\n"
        "• E — Excellence: Uncompromising quality and high standards in all endeavors.\n"
        "• D — Democracy: Participatory governance, academic freedom, and open discourse.\n\n"
        "University Motto / Guiding Principle: 'Mula sa’yo, Para sa Bayan' / 'Gagamitin ang Karunungan, Mula Sa 'yo Para sa Bayan'."
    ),
    (
        "[SECTION: INSTITUTIONAL PROFILE] [SECTION: QUALITY POLICY] [SECTION: QUALITY POLICY STATEMENT] "
        "PUP QUALITY POLICY STATEMENT (English - EOM-PUP-02-03):\n"
        "PUP, with the vision to become A Leading Comprehensive Polytechnic University in Asia shall continue to advance an inclusive, equitable and globally relevant education and provide excellent service delivery through instruction, research, extension and knowledge production.\n"
        "We, the members of Sintang Paaralan, driven by our guiding principle, 'Gagamitin ang Karunungan, Mula Sa 'yo Para sa Bayan,' are committed to produce competent graduates who meet the needs and expectations of the national and international community.\n"
        "PUP shall continuously improve systems and operations by promoting ethical and intellectual standards in response to the evolving educational, scientific, and technological development aligned with the institution's strategic directions."
    ),
    (
        "[SECTION: INSTITUTIONAL PROFILE] [SECTION: QUALITY POLICY] [SECTION: PANININDIGAN NG PATAKARANG KALIDAD] "
        "PANININDIGAN NG PATAKARANG KALIDAD NG PUP (Tagalog):\n"
        "Ang PUP at ang hangarin nitong maging Nangungunang Komprehensibong Politeknikong Unibersidad sa Asya ay magpapatuloy sa pagsusulong ng inklusibo, pantay, at nakasalig sa pandaigdigang edukasyon at maghahain ng hindi matatawarang paglilingkod gamit ang pagtuturo, pananaliksik, ekstensyon, at paglikha ng mga kaalaman.\n"
        "Tangan ang prinsipyong 'Gagamitin ang Karunungan, Mula sa Iyo, Para sa Bayan,' kami, na kabahagi ng Sintang Paaralan, ay mananatiling tagahubog ng mga magsisipagtapos na makatutugon sa pangangailangan at inaasahan ng pambansa at pandaigdigang komunidad.\n"
        "Sa pamamagitan nang pagsusulong ng etikal at intelektuwal na pamantayan, patuloy ang pagpapabuti ng PUP ng mga sistema at kaparaanan bilang tugon sa nagbabagong pang-edukasyon, pang-agham, at panteknolohiyang pag-unlad na naaayon sa estratehikong tunguhin ng institusyon."
    ),
    (
        "[SECTION: PUP SAN JUAN CAMPUS] [SECTION: HISTORY OF PUP SAN JUAN] [SECTION: INSTITUTIONAL PROFILE SAN JUAN] "
        "POLYTECHNIC UNIVERSITY OF THE PHILIPPINES - SAN JUAN CAMPUS HISTORY & PROFILE:\n"
        "• Background: Located in 'Ang Dakilang Lungsod ng San Juan', bringing democratized access to quality public higher education.\n"
        "• 2007: Mayor Joseph Victor G. Ejercito issued Memorandum Order No. JVE-C-13, s. 2007 creating a Special Committee to study founding a public college. Sangguniang Panlungsod passed City Resolution No. 3, s. 2007 authorizing Mayor JV Ejercito to sign a MOA with PUP on December 13, 2007.\n"
        "• 2008: City Ordinance No. 6, s. 2008 passed on January 21, 2008 establishing PUP San Juan Campus. MOA signed on February 20, 2008 by Mayor JV Ejercito and PUP President Dr. Dante G. Guevarra. PUP Board of Regents ratified under Board Resolution No. 613, s. 2008 on March 14, 2008.\n"
        "• Campus Identity: 'Tanglaw ng Bayan sa Dambana ng Kagitingan'. Motto: 'Iskolar ng Bayan, Para sa Bayan.'\n"
        "• 2019-Present: Transformed from locally funded to fully regularized state-funded campus by Republic Act 11348 enacted on July 25, 2019.\n"
        "• Four Key Pillars: Quality Education, Inclusive Access, Community Impact, and Nation Building."
    ),

    # ── PART II: Citizen's Charter Student Services ──────────────────────────────
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: FRESHMAN ADMISSION] "
        "CITIZEN'S CHARTER: PROCESSING OF FRESHMAN ADMISSION (PUP SAN JUAN)\n"
        "• Office: Campus Admission and Registration Section | Classification: Highly Technical | Type: G2C\n"
        "• Who May Avail: 1. K-12 graduates with GWA >= 82% (no prior college). 2. PEPT passers with average >= 82% in Math, English, Science, Filipino, AP. 3. ALS A&E secondary passers with Standard Score >= 100 and Essay >= 2.\n"
        "• Requirements: 1. SAR Form 1 (Confirmation Slip). 2. Route & Approval Slip. 3. Form 138 (SHS Card). 4. Certified True Copy of Grades 10 & 11 (or authenticated PEPT/ALS rating). 5. Certification from High School/SHS Registrar with school dry seal. 6. Original PSA Birth Certificate. 7. Certificate of Good Moral Character. 8. Valid ID / School ID. 9. Chest X-Ray result with film (6 months validity). 10. Medical clearance from PUP Medical Clinic. 11. Two (2) pcs 2x2 colored pictures with white background and applicant name. 12. One long brown envelope.\n"
        "• Steps: 1. Confirm schedule online at pup.edu.ph/iApply (15 mins). 2. Fill out & print SAR Form 1 and Route Slip (15 mins). 3. Submit entrance credentials at Admission & Registration Office (15 mins). 4. Program interview with Head of Academic Programs (1 hr 15 mins). 5. Physical exam at Campus Medical Clinic (2 days). 6. Claim Registration Certificate at Admission Services (10 days, 3 hrs, 45 mins).\n"
        "• Fees: Tuition & Misc Fees covered by RA 10931 (Free Higher Education). PUPCET fee: Php 150.00; English Placement Test (if applicable): Php 150.00."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: APPLICATION FOR GRADUATION] "
        "CITIZEN'S CHARTER: APPLICATION FOR GRADUATION (SIS AND NON-SIS)\n"
        "• Office: Campus Admission and Registration Section | Classification: Complex | Type: G2C\n"
        "• Who May Avail: Graduating students who completed all academic requirements and are cleared of all accountabilities.\n"
        "• Requirements: Accomplished Application for Graduation (AFG) through SIS or non-SIS form (2 copies); proof of payment (if not covered by RA 10931).\n"
        "• Steps: 1. Pay fee at Cashier (5 mins). 2. Submit 2 copies of AFG at receiving window (41 mins). 3. Check SIS account for updates/advisories (2 days, 41 mins). 4. Evaluator checks courses & prints Certificate of Candidacy (COC) and General Clearance (2 hrs). 5. Pay graduation fees if not covered by RA 10931 (5 mins).\n"
        "• Fees (if not covered by RA 10931): Graduation Fee P600, Diploma P200, Certificate of Graduation P150, Documentary Stamp Tax P90. Total Non-Engineering: P1,590.00; Total Engineering: P1,690.00. Free for eligible students under RA 10931."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: CORRECTION OF GRADE] [SECTION: INCOMPLETE GRADE] "
        "CITIZEN'S CHARTER: CORRECTION OF GRADE, COMPLETION OF INCOMPLETE (INC), LATE REPORTING OF GRADE\n"
        "• Office: Campus Admission and Registration Section | Classification: Complex | Type: G2C\n"
        "• Rules & Deadlines: Correction of entry must be accomplished within ONE (1) SEMESTER upon receipt of grade. Incomplete (Inc) mark must be satisfied within ONE (1) YEAR from end of term, otherwise it lapses into 'No Credit' (N) or failing mark '5.00'. Late Reporting of Grades must be within 1 year.\n"
        "• Requirements: 1. Completion Form (3 copies, downloadable from PUP website). 2. Photocopy of Professor's Class Record. 3. Notarized Affidavit for Change of Grade signed by Professor. 4. Proof of payment. 5. Official Logbook.\n"
        "• Steps: 1. Pay P30.00 fee at Cashier (5 mins). 2. Submit Completion Form & documents to Professor for grading (15 mins). 3. Head of Academic Programs verifies and signs (20 mins). 4. Registrar signs and tags in SIS (5 hrs 38 mins).\n"
        "• Fee: Php 30.00."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: CORRECTION OF NAME] "
        "CITIZEN'S CHARTER: CORRECTION OF NAME IN SCHOOL RECORDS / PSA BIRTH CERTIFICATE\n"
        "• Office: Campus Registrar's Office | Classification: Highly Technical | Type: G2C\n"
        "• Requirements: 1. Letter addressed to Campus Registrar. 2. Original PSA Birth Certificate (annotated if petition filed). 3. Parent Affidavit / Affidavit of Discrepancy. 4. Joint Affidavit of Two Disinterested Persons. 5. Corrected copy of F137A/TOR (if applicable). 6. Original TOR & Diploma (if previously issued). 7. General Clearance. 8. 2 pcs 2x2 picture in Formal Attire. 9. Proof of payment. 10. 1 Long brown envelope. 11. Authorization letter + ID (or SPA for non-immediate family) when claiming.\n"
        "• Steps: 1. Pay P150.00 at Cashier (4 mins). 2. Submit application & documents to Records Analyst (8 mins). 3. Processing and email/advisory notification (7 days, 1 hr, 23 mins). 4. Present claim stub and ID/SPA (12 mins). 5. Acknowledge receipt in logbook (8 mins).\n"
        "• Fee: Php 150.00. Total Time: 7 working days, 1 hour, 55 minutes."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: COURSE ACCREDITATION] "
        "CITIZEN'S CHARTER: COURSE ACCREDITATION SERVICE (SHS, SHIFTEES, REGULAR, TRANSFEREES)\n"
        "• Senior High School to Bridge Course: Subjects taken in another SHS accredited to Bridge Course only with zero (0) units.\n"
        "• Shiftees & Regular Students: Courses from previous program accredited to new program if description and units are equivalent. Shiftees require Approved Shifting Form and proof of shifting fee. Regular students need Curriculum Sheet and Informative Copy of Grades. Total processing: 2 working days, 10 hours, 46 minutes.\n"
        "• Transferees from other Universities: Up to 30 units accredited including PE and NSTP if subject description matches PUP curriculum. Fee: Php 12.00 per unit. Processing time: 2 working days, 1 hour, 22 minutes.\n"
        "• Transferees from PUP Branches/Campuses: All subjects accredited if enrolled in same course; if shifting, mandatory and GE subjects accredited. Fee: NONE."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: CREDENTIALS SERVICE] [SECTION: CAV APOSTILLE] "
        "CITIZEN'S CHARTER: CERTIFICATION, AUTHENTICATION, AND VERIFICATION (CAV / APOSTILLE)\n"
        "• Office: Campus Registrar's Office | Classification: Complex | Type: G2C\n"
        "• Purpose: For DFA, CHED, or PRC credentials authentication.\n"
        "• Requirements: Request letter, General Clearance, letter to CHED Regional Director (for CAV-CHED), 2 pcs 2x2 photos in formal attire, documentary stamp, proof of payment, 1 long brown envelope, ID/authorization letter or SPA.\n"
        "• Fees: DFA: Php 920.00 | CHED: Php 620.00 | PRC: Php 470.00 | Special Certification: Php 150.00.\n"
        "• Steps: Pay voucher at Cashier -> submit application at Admission & Registration -> verify and issue sealed CAV envelope for DFA/CHED/PRC."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: CERTIFICATES] [SECTION: HONORABLE DISMISSAL] "
        "CITIZEN'S CHARTER: CERTIFICATES, HONORABLE DISMISSAL, COURSE DESCRIPTIONS\n"
        "• Available Certifications: Certificate of Attendance, Graduation, Medium of Instruction, General Weighted Average (GWA), Non-Issuance of Special Order, Certified True Copy (CTC). Fee: Php 150.00 per certificate.\n"
        "• Certificate of Transfer Credential / Honorable Dismissal: Certifies student is cleared of all accountabilities and honorably dismissed to transfer to another school. Fee: Php 150.00. Processing: 3 days, 5 hours. Cannot be readmitted once issued.\n"
        "• Course / Subject Description: Detailed syllabus content of courses taken in curriculum. Fee: Php 150.00 per course. Processing: 3 days, 5 hours, 11 minutes.\n"
        "• Requirements: Request letter, General Clearance, 2 pcs 2x2 formal photos, documentary stamp, receipt, long brown envelope."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: TRANSCRIPT OF RECORDS] [SECTION: TOR] "
        "CITIZEN'S CHARTER: TRANSCRIPT OF RECORDS (TOR)\n"
        "• Office: Campus Registrar's Office | Classification: Highly Technical | Type: G2C\n"
        "• Three Types of TOR:\n"
        "  A. First Copy: For new graduates. Covered by RA 10931 (Free). Processing: 9 days, 55 minutes. Requirements: General Clearance (SIS), Certificate of Candidacy, Dummy Diploma, 2 pcs 2x2 in Toga, doc stamp.\n"
        "  B. Second and Succeeding Copies: Non-Engineering: Php 350.00 | Engineering: Php 450.00. Processing: 9 days, 58 minutes.\n"
        "  C. Copy for Another School: Non-Engineering: Php 400.00 | Engineering: Php 500.00 (+ Php 20.00 white envelope). Requires Transfer Credential / Honorable Dismissal and Certificate of No Objection."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: INFORMATIVE COPY OF GRADES] "
        "CITIZEN'S CHARTER: INFORMATIVE COPY OF GRADES\n"
        "• Office: Campus Admission and Registration Section | Classification: Simple | Type: G2C\n"
        "• Purpose: Certified true copy of complete academic records or informative credits/grades previously taken, signed by Campus Registrar and Campus Director.\n"
        "• Requirements: Letter of request stating purpose, valid PUP Student ID, proof of payment, authorization letter if claimed by representative.\n"
        "• Fee: Php 150.00 + Php 30.00 documentary stamp tax. Total: Php 180.00.\n"
        "• Steps: 1. Submit request letter to Head of Admission & Registration (5 mins). 2. Pay at Cashier (10 mins). 3. Submit documents & receipt at Admission Office (1 day, 1 hr, 21 mins). 4. Acknowledge and claim authenticated copy with dry seal (11 mins). Total: 1 working day, 1 hour, 47 minutes."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: LEAVE OF ABSENCE] [SECTION: LOA] "
        "CITIZEN'S CHARTER: LEAVE OF ABSENCE (LOA)\n"
        "• Office: Campus Admission and Registration Section | Classification: Complex | Type: G2C\n"
        "• Policy: A student intending to take a leave exceeding 1 semester but not exceeding ONE (1) ACADEMIC YEAR must file a letter of intent with reasons noted by Academic Head/Director. Exceeding 1 academic year causes loss of status as student in residence.\n"
        "• Requirements: Letter of intent addressed to Campus Registrar; supporting documents (medical certificate, employment order); Application for Change of Enrollment (ACE Form) if currently enrolled to withdraw subjects.\n"
        "• Steps: 1. Submit letter to Campus Registrar noted by Academic Head/Director (10 mins). 2. Process ACE form to withdraw subjects with professors (2 days, 7 hrs, 5 mins). 3. Submit signed letter and ACE Form to Campus Registrar and Admission Office (15 mins).\n"
        "• Fees: NONE."
    ),
    (
        "[SECTION: CITIZEN'S CHARTER] [SECTION: STUDENT SERVICES] [SECTION: RE-ADMISSION] [SECTION: RETURNING STUDENTS] "
        "CITIZEN'S CHARTER: RE-ADMISSION (RETURNING STUDENTS / RETURNEES)\n"
        "• Office: Campus Admission and Registration Section | Classification: Complex | Type: G2C\n"
        "• Policy: Based on previous scholastic performance and slot availability. If readmitted within TWO (2) YEARS, returning students follow their old curriculum; if after 2 years, they follow the current curriculum.\n"
        "• Requirements: Accomplished re-admission form, Informative Copy of Grades (if stopped 1 semester) or TOR (if stopped 2+ years), Curriculum Sheet, latest Registration Certificate, two 2x2 photos, re-admission fee receipt, Medical Clearance.\n"
        "• Steps: 1. Fill out re-admission form & clear with Accounting and Medical Clinic (10 mins). 2. Pay Php 150.00 at Cashier (7 mins). 3. Reactivate SIS account at Admission Office (10 mins). 4. Request grades/TOR - Php 150.00 (2 days, 13 mins). 5. Academic evaluation by Head of Academic Programs (10 mins). 6. Submit 2 sets of forms at Admission (10 mins). 7. Claim Re-admission Certificate (8 mins). 8. Proceed to Academic Head for enrollment (6 hrs 45 mins).\n"
        "• Total Fees: Php 300.00 | Total Processing Time: 2 days, 7 hours, 53 minutes."
    ),

    # ── PART III: Student Handbook 2019 Revised Edition ──────────────────────────
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: PHILOSOPHY OF PUP] [SECTION: 8-POINT AGENDA] "
        "PUP STUDENT HANDBOOK (2019 REVISED EDITION) — PHILOSOPHY, VISION & 8-POINT AGENDA:\n"
        "• Philosophy of PUP: As a State University, the Polytechnic University of the Philippines believes that education is an instrument for the development of the citizenry and for the enhancement of nation-building. It believes that the meaningful growth and transformation of the country are best achieved in an atmosphere of brotherhood, peace, freedom, justice and a nationalist-oriented education imbued with the spirit of humanist internationalism.\n"
        "• Vision (Handbook): Clearing the paths while laying new foundations to transform the Polytechnic University of the Philippines into an epistemic community.\n"
        "• Strategic Objective: 8-Point Agenda:\n"
        "  1. Pursuing academic excellence through disciplinal integrity.\n"
        "  2. Embedding a culture of research.\n"
        "  3. Insuring transparency and participatoriness in giving rewards and sanctions.\n"
        "  4. Modernizing and upgrading of physical facilities, equipment, library, and campus development.\n"
        "  5. Reconceptualizing academic freedom.\n"
        "  6. Institutionalizing civil society engagement and involved Extension Service Program.\n"
        "  7. Assuring transparency in fiscal responsibility.\n"
        "  8. Assessing institutional processes and reviewing critically and rationally the organization."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 1 THE PUP EDUCATION] [SECTION: HISTORY AND GOVERNANCE] "
        "TITLE 1: THE PUP EDUCATION — HISTORY, MANDATE, GOVERNANCE, LOGO & HYMN:\n"
        "• History: Started as Manila Business School (MBS) on October 1, 1904 under G.A. O'Reilly. Renamed Philippine School of Commerce (PSC) in 1908. Converted to Philippine College of Commerce (PCC) in 1952 (RA 778). Converted to Polytechnic University of the Philippines (PUP) on April 1, 1978 under Presidential Decree No. 1341.\n"
        "• Shared Values: God-Fearing, Love for Humanity and Democracy, Collegiality, Integrity and Credibility, Transparency and Accountability, Passion for Learning, Patriotism, Humanist Internationalism.\n"
        "• Mandate: PD 1341 mandates PUP to expand polytechnic education and establish branches, consortia, and linkages.\n"
        "• Governance: Board of Regents (BOR) is highest governing body (CHED Chair as Chairman, PUP President as Vice Chair, Senators, Congressmen, NEDA, DOST, Faculty, Alumni, Student Regent from ANAK-PUP). Academic Council governs curricula & academic discipline; Administrative Council handles management.\n"
        "• PUP Logo: Golden yellow star represents perfection of the human person and search for truth; five concentric white circles depict infinite wisdom and purity; together they represent quintessence. Background color is dark maroon.\n"
        "• Imno ng PUP: Music and lyrics by Siegfredo Calabig, Susan Roldan, and Raffy Amaranto. Starts with: 'Sintang Paaralan, tanglaw ka ng bayan...'"
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 2 STUDENT RIGHTS] "
        "TITLE 2: STUDENT RIGHTS (SECTIONS 1 TO 6):\n"
        "• Section 1 (Fundamental Rights): Right to education; right to admission and non-discrimination (physical disability, religion, gender, political beliefs, pregnancy, reformed drug status); right to safety against mental/physical threats, violence, hazing; right to dignity and respect; freedom of speech, expression, and press; right to accurate information; right to prompt correction of records.\n"
        "• Section 2 (Academic Rights): Right to competent instruction and consultation hours; syllabus and grading criteria provided in first week; right to fair evaluation and objective faculty evaluation without reprisal; academic freedom to research and publish.\n"
        "• Section 3 (Representation Rights): Right to student councils (SKM) and student publications (The Catalyst); representation in university decision-making and BOR; right to redress grievances.\n"
        "• Section 4 (Right to Organize): Right to form student organizations; use school facilities free of charge for approved activities.\n"
        "• Section 5 (Procedural Rights): Due process in all administrative disciplinary proceedings; prospective enforcement of penal rules; right to appeal.\n"
        "• Section 6 (Other Rights): Free from militarization; right to take exams despite outstanding fees (withholding of clearance until paid); right to express SOGIE; right to talent exhibitions."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 3 GENERAL REGULATIONS] [SECTION: TITLE 4 CODE OF CONDUCT] "
        "TITLE 3 & TITLE 4: GENERAL REGULATIONS AND CODE OF CONDUCT:\n"
        "• Campus Curfew: Students are strictly not allowed inside university premises beyond curfew hours (10:00 PM to 6:00 AM), Sundays (except for scheduled NSTP/ROTC), holidays, or during class suspensions.\n"
        "• University Name & Logo: Only official offices may use the name, seal, and logo; unauthorized student use on tickets, flyers, merchandise is prohibited.\n"
        "• Identification Card (ID): Issued upon admission, must be validated every term, and worn conspicuously at all times. Confiscation is prohibited except when ordered by Student Disciplinary Board (SDB). If caught violating rules, personnel may demand to view ID for reporting.\n"
        "• Dress Code & Uniform: Students may dress according to individual taste adhering to decency and proper grooming. College uniforms cannot be made compulsory and non-wearing cannot be penalized.\n"
        "• Prohibitions: Smoking (including vape/e-cigarettes), drinking alcohol, intoxication, gambling, taking prohibited drugs, and vandalism are strictly prohibited inside campus premises."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 5 ACADEMIC REGULATIONS] [SECTION: GRADING SYSTEM] "
        "TITLE 5: GRADING SYSTEM & ACADEMIC LOAD (SECTION 4 & 8):\n"
        "• Grading Scale:\n"
        "  1.00: 97–100% (Excellent)\n"
        "  1.25: 94–96% (Excellent)\n"
        "  1.50: 91–93% (Very Good)\n"
        "  1.75: 88–90% (Very Good)\n"
        "  2.00: 85–87% (Good)\n"
        "  2.25: 82–84% (Good)\n"
        "  2.50: 79–81% (Satisfactory)\n"
        "  2.75: 76–78% (Satisfactory)\n"
        "  3.00: 75% (Passing)\n"
        "  5.00: 65–74% (Failure)\n"
        "  Inc.: Incomplete (given if passing class standing but lacking major exam/requirement; must be completed within 1 year or becomes 5.00).\n"
        "  W: Withdrawn (voluntary drop in writing or dropped for absences; does not convert to 5.00 and excluded from GWA).\n"
        "• Retaking passed subjects to improve grade is NOT allowed.\n"
        "• Academic Load: 1 academic unit = 54 lecture/lab hours. Overload up to 9 extra units allowed for graduating students or students with GWA >= 1.75 in previous regular semester. Summer term max 2 subjects."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 5 ACADEMIC REGULATIONS] [SECTION: ATTENDANCE] [SECTION: ACE FORM] "
        "TITLE 5: ATTENDANCE, ADDING/DROPPING, CORRECTION OF GRADES:\n"
        "• Attendance: Student considered absent if not present after first 30 minutes of class. Three (3) tardiness = 1 absence. Incurring absences of at least 20% of total class hours results in automatic dropping from the class roll. Excuse slips secured from OCPS for medical/authorized reasons.\n"
        "• Changing of Classes / ACE Form: Adding, dropping, or section changing must be done during the official adjustment period via Application for Change of Enrollment (ACE) Form.\n"
        "• Late Reporting & Correction of Grade: Correction of entry must be accomplished within ONE SEMESTER of grade receipt. Grade submission is within 2 weeks after term. Incomplete (Inc) removal is strictly within 1 year."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 5 ACADEMIC REGULATIONS] [SECTION: SCHOLASTIC DELINQUENCY] "
        "TITLE 5: SCHOLASTIC DELINQUENCY & TENURE (SECTIONS 12 & 14):\n"
        "• Rules on Scholastic Delinquency:\n"
        "  1. Warning: Obtaining '5.0' in <= 15% of units -> warning. Failing/Inc in 16–30% of units -> warning and load reduced by 3 units.\n"
        "  2. Probation: Obtaining '5.0' in 31–50% of units -> placed on probation and load reduced by 6 units. Receiving 2 successive warnings puts student on probation. If on probation for 2 consecutive semesters, student is dropped from the College (can shift to another college where qualified). Failing >= 50% while on probation results in dismissal from University.\n"
        "  3. Dismissal: Obtaining '5.0' in 51–75% of units -> dropped from College roll. If failing > 75% of units -> permanently dismissed from University.\n"
        "• RA 10931 Free Education Delinquency Rule: Failing 3 subjects in a semester or receiving Warning for two consecutive semesters forfeits the Free Tuition scholarship for the following semester (student becomes paying).\n"
        "• Maximum Tenure: Must finish within 1.5 times normal program length (e.g. 6 years for 4-year degree). Approved LOA (max 1 year) is excluded from tenure calculation. Failing to graduate within +1 year of prescribed program forfeits RA 10931 coverage."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 5 ACADEMIC REGULATIONS] [SECTION: GRADUATION WITH HONORS] "
        "TITLE 5: GRADUATION WITH HONORS (LATIN HONORS - SECTION 15):\n"
        "• GWA Requirements:\n"
        "  - Summa Cum Laude: 1.0000 to 1.1500\n"
        "  - Magna Cum Laude: 1.1501 to 1.3500\n"
        "  - Cum Laude: 1.3501 to 1.6000\n"
        "• Qualification Criteria:\n"
        "  1. Must have carried the prescribed regular curriculum load each semester.\n"
        "  2. No final grade lower than 2.50 in any academic or non-academic subject.\n"
        "  3. No Incomplete (Inc) or Withdrawn (W) marks in any subject.\n"
        "  4. No failing grade (5.0) in any subject.\n"
        "  5. Completed the degree within the prescribed period.\n"
        "  6. No record of misconduct/disciplinary infraction.\n"
        "  7. No financial accountabilities.\n"
        "• Shifters: Eligible for Latin honors if residency and curriculum requirements are met.\n"
        "• Transferees: Disqualified from Latin honors, except transferees from PUP branches and satellite campuses."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 6 STUDENT AFFAIRS AND SERVICES] "
        "TITLE 6: STUDENT AFFAIRS AND WELFARE SERVICES (SECTIONS 1 TO 4):\n"
        "• Admission and Student Record Services: Student admissions, TOR, clearances, honorable dismissal, diplomas.\n"
        "• Scholarship and Financial Assistance Services (SFAS): Entrance, resident, and private scholarships, student loans, and assistantships.\n"
        "• Guidance, Counseling and Testing Services (OCPS): Academic advising, career counseling, psychological testing, and implementation of Mental Health Act (RA 11036).\n"
        "• Health Services: Primary medical and dental clinics, consultations, emergency services, and medical certificates/clearances.\n"
        "• Other Services: Ninoy Aquino Library and Learning Resources Center (NALLRC), UCCA (Culture & Arts: Polyrepertory, Polysound, Bagong Himig Serenata, Buklod Sining), ICTO, ARCDO (Career & Alumni), Campus Ministry, Facility Management (FaMO), and Institute for Gender & Development (I-GAD)."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 7 STUDENT COUNCILS AND ORGS] [SECTION: TITLE 8 PUBLICATIONS] "
        "TITLE 7 & TITLE 8: STUDENT COUNCILS, ORGANIZATIONS, AND PUBLICATIONS:\n"
        "• Student Councils: Sentral na Konseho ng Mag-aaral (SKM) is official university student union. Federation of all PUP student councils is ANAK-PUP, whose president sits on the Board of Regents as Student Regent.\n"
        "• Student Constitutional Commissions: SC COA (Audit), SC COMELEC (Elections), SC COSOA (Organizations & Accreditation), and SCST (Student Tribunal).\n"
        "• Accreditation: Organizations must revalidate/apply within 45 days from semester start. Membership fee cannot exceed Fifty Pesos (Php 50.00) per semester and must be voluntary, never part of enrollment. Accounts >= Php 20,000 must be in government depository bank.\n"
        "• Publications: The Catalyst is official student newspaper of PUP Main Campus; The Memorabilia is the official graduating yearbook."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 9 CODE OF DISCIPLINE] [SECTION: SANCTIONS] "
        "TITLE 9: CODE OF DISCIPLINE — OFFENSES AND DISCIPLINARY SANCTIONS (PART 1):\n"
        "• ID Offenses: Not validated ID (1st: warning, 2nd: 1 wk suspension, 3rd: 2 wks, >3: 1 month). Not wearing ID (1st: warning slip, 2nd: 1 wk, 3rd: 2 wks, >3: 1 mo). Fake ID / using another's ID / lending ID (1st: 1 mo suspension, 2nd: 1 semester suspension, 3rd: Dismissal).\n"
        "• Inappropriate Attire: 1st: 3 hrs campus service, 2nd: 6 hrs campus service, 3rd: 2 days suspension, 4th: 1 month suspension.\n"
        "• Unauthorized Overnight Stay: 1st: 1 wk, 2nd: 1 mo, 3rd: 1 sem suspension, 4th: Dismissal.\n"
        "• Smoking / Vaping: 1st: 1 wk suspension, 2nd: 1 mo suspension, 3rd: 1 sem suspension, 4th: Dismissal.\n"
        "• Alcohol / Intoxication: 1st: 1 mo suspension, 2nd: 1 sem suspension, 3rd: Dismissal.\n"
        "• Gambling: 1st: 1 wk, 2nd: 1 mo, 3rd: 1 sem, 4th: Dismissal.\n"
        "• IT / Internet Misuse (gaming, pornography, cyberbullying): 1st: 1 wk, 2nd: 1 mo, 3rd: 1 sem, 4th: Dismissal."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 9 CODE OF DISCIPLINE] [SECTION: SANCTIONS] "
        "TITLE 9: CODE OF DISCIPLINE — OFFENSES AND DISCIPLINARY SANCTIONS (PART 2):\n"
        "• Cheating / Plagiarism / Dishonesty: 1st Offense: Failing grade in the examination/quiz; 2nd Offense: Failing grade in the course (5.00); 3rd Offense: Dismissal from the University.\n"
        "• Theft / Vandalism / Property Destruction: 1st: 1 mo suspension, 2nd: 1 sem suspension, 3rd: Dismissal (+ restitution of damages).\n"
        "• Deadly Weapons: Dismissal and filing of criminal case.\n"
        "• Bullying / Threat / Harassment: 1st: 1 mo suspension, 2nd: 1 sem suspension, 3rd: Dismissal.\n"
        "• Hazing (RA 11053): Expulsion of all officers and participants; revocation of organization registration.\n"
        "• Sexual Harassment / Catcalls / Sexist Remarks: Referred to Committee on Decorum and Investigation (CODI) under CSC Resolution No. 01-0940."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: TITLE 10 DRUG ABUSE POLICY] [SECTION: TITLE 11 GRIEVANCES] "
        "TITLE 10 & TITLE 11: DRUG ABUSE POLICY AND GRIEVANCE PROCEDURES:\n"
        "• Mandatory Random Drug Testing: Compliant with RA 9165 (Comprehensive Dangerous Drugs Act of 2002) and DOH protocols. All currently enrolled students subject to multi-stage random sampling by IDSA with 95% confidence level. Costs of random testing borne by University. Confidential under Data Privacy Act (RA 10173).\n"
        "• Positive Drug Test Result: NOT a ground for expulsion or academic penalty; results are strictly confidential and non-incriminating. Drug-dependent students are referred to OCPS and DOH-accredited rehabilitation facilities for counseling and treatment under a Leave of Absence.\n"
        "• Settlement of Complaints / Grievances: Handled through counseling, arbitration, and amicable settlement by ODSS. Unresolved disciplinary cases referred to Student Disciplinary Board (SDB). Decisions with penalty > 1 month suspension appealable within 10 calendar days to the University President."
    ),
    (
        "[SECTION: STUDENT HANDBOOK] [SECTION: APPENDIX 1 PWD POLICY] "
        "APPENDIX 1: PUP POLICY AND GUIDELINES FOR STUDENTS WITH DISABILITIES (PWD):\n"
        "• Mandate: In compliance with Magna Carta for Persons with Disabilities (RA 7277, RA 9442) and Accessibility Law (BP 344).\n"
        "• Support Services: OCPS assists with psychological assessments; Medical Clinic tracks health profiles; physical access modifications (ramps, tactile aids, Braille resources, speech trainers, adjustable desks).\n"
        "• Academic Adjustments: Flexible delivery modes, modified course programs, reasonable extensions for assignments and exams, and assistive technology.\n"
        "• Non-Discrimination: Strict zero-tolerance policy against discrimination or harassment of students with special needs."
    )
]

def main():
    print("=" * 60)
    print("PUPSJ HUB - Rebuilding Comprehensive Knowledge Base")
    print("=" * 60)

    # 1. Load existing BM25 retriever
    print("\n1. Loading existing HandbookRetriever...")
    hr = HandbookRetriever.load()
    if hr is None:
        hr = HandbookRetriever()
        existing_chunks = []
    else:
        existing_chunks = list(hr.chunks)

    # Clean out any old/outdated institutional/handbook chunks that might conflict
    # but keep the detailed scholarship chunks from AY 2024-2025
    filtered_chunks = []
    for c in existing_chunks:
        # Keep AY 2024-2025 scholarship chunks
        if "SCHOLARSHIPS AND FINANCIAL ASSISTANCE ACADEMIC YEAR 2024-2025" in c:
            filtered_chunks.append(c)
        elif "ONLINE DOCUMENT REQUEST SYSTEM (ODRS)" in c:
            filtered_chunks.append(c)
        elif "ISSUANCE OF CERTIFICATION OF NO SCHOLARSHIP" in c:
            filtered_chunks.append(c)
        # Filter out old generic chunks if they were from old ingest
        # (the master chunks provide full coverage)

    # Combine master chunks + scholarship chunks
    all_chunks = MASTER_KNOWLEDGE_CHUNKS + filtered_chunks
    print(f"Total chunks: {len(all_chunks)} (Master: {len(MASTER_KNOWLEDGE_CHUNKS)}, Scholarships: {len(filtered_chunks)})")

    # 2. Build and save BM25+TF-IDF retriever
    print("\n2. Building and saving BM25 + TF-IDF retriever...")
    stats = hr.build_from_chunks(all_chunks)
    hr.save()
    print("Saved handbook_retriever.pkl successfully:")
    print(" ", stats)

    # 3. Build and save Semantic Retriever (SentenceTransformer)
    print("\n3. Building and saving Semantic retriever (SentenceTransformer)...")
    sr = SemanticRetriever()
    sem_stats = sr.build_from_chunks(all_chunks, show_progress=True)
    sr.save()
    print("Saved semantic_retriever.pkl successfully:")
    print(" ", sem_stats)

    print("\n[SUCCESS] AI Chatbot model rebuilt and fully synchronized!")

if __name__ == "__main__":
    main()
