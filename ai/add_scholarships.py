"""
Add Academic Year 2024-2025 Scholarship & Financial Assistance Programs,
OSFA Certifications, ODRS Online Document Request System, and PUP History to PUPSJ HUB AI Chatbot.
This updates both the BM25+TF-IDF retriever and the SentenceTransformers semantic retriever.
"""

import sys
from pathlib import Path

# Setup paths
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ai.ml.retriever import HandbookRetriever, SemanticRetriever

NEW_CHUNKS = [
    # ── Chunk 1: Student Assistantship Program ───────────────────────────────
    (
        "[SECTION: SCHOLARSHIPS AND FINANCIAL ASSISTANCE ACADEMIC YEAR 2024-2025] "
        "[SECTION: STUDENT ASSISTANTSHIP PROGRAM] "
        "Program: Student Assistantship Program (PUP AY 2024-2025)\n"
        "Description: Student Assistantship is a term of employment applicable to any student of regular academic status. "
        "The term of employment is subject to renewal every semester.\n"
        "Eligibility & How to Apply:\n"
        "1. Must be currently enrolled and at least 2nd Year College student.\n"
        "2. With Regular academic status.\n"
        "3. Must have passed all enrolled subjects during the last enrolled semester.\n"
        "4. Must be endorsed by the head of the Office to be served.\n"
        "Where to Submit Application:\n"
        "• Walk-In: Office of Scholarship and Financial Assistance (OSFA), Rm. W119, PUP Main Campus.\n"
        "• Email: scholarship@pup.edu.ph\n"
        "• Online link posted on official Facebook Page: PUP Scholarship.\n"
        "Contact Person: Ana Liza R. Publico, Director, Office of Scholarship and Financial Assistance (OSFA).\n"
        "Deadline of Application: One (1) week after the Adjustment Period of each semester."
    ),

    # ── Chunk 2: Entrance Scholarship Program Overview & Categories ───────────
    (
        "[SECTION: SCHOLARSHIPS AND FINANCIAL ASSISTANCE ACADEMIC YEAR 2024-2025] "
        "[SECTION: ENTRANCE SCHOLARSHIP PROGRAM] "
        "Program: Entrance Scholarship Program (PUP AY 2024-2025)\n"
        "Description: The Entrance Scholarship is awarded to incoming first year students who passed the "
        "Polytechnic University of the Philippines College Entrance Test (PUPCET) under the following categories:\n"
        "1. Any public high school student who belongs to the top ten (10) bracket of the graduating class of at least five hundred (500) graduates.\n"
        "2. Cultural Artist who has represented the school in competitions or off-campus invitations.\n"
        "3. Student Athlete who has represented the school in competitions.\n"
        "4. Creative Media Artist who is a member of the official school organization.\n"
        "5. Campus Journalist who is a member of the official school organization.\n"
        "6. Differently-abled learners (PWD students).\n"
        "7. Graduate from the Alternative Learning System (ALS).\n"
        "8. Indigenous People (IP).\n"
        "9. Solo Parent.\n"
        "10. Sangguniang Kabataan (SK) Official.\n"
        "11. First Generation College Applicant / Student from an Indigent Family or Clan."
    ),

    # ── Chunk 3: Entrance Scholarship Program Eligibility, Submission & Remarks
    (
        "[SECTION: SCHOLARSHIPS AND FINANCIAL ASSISTANCE ACADEMIC YEAR 2024-2025] "
        "[SECTION: ENTRANCE SCHOLARSHIP PROGRAM REQUIREMENTS AND PRIVILEGES] "
        "Program: Entrance Scholarship Program - Requirements & Privileges (PUP AY 2024-2025)\n"
        "Documentary Requirements:\n"
        "1. Certification from the School Principal (with dry seal) or authorized representative of the Senior High School of exemplary performance as:\n"
        "   a. Graduate belonging to the top 10 bracket of graduating class of at least 500 graduates.\n"
        "   b. Cultural Artist who has represented the school in competitions or off-campus invitations.\n"
        "   c. Student Athlete who has represented the school in competitions.\n"
        "   d. Creative Media Artist who is a member of the official school organization.\n"
        "   e. Campus Journalist who is a member of the official school organization.\n"
        "2. Differently-abled learners: Photocopy of PWD ID or other proof of impairment for PWD students.\n"
        "3. ALS Students: Certification for passing ALS Accreditation and Equivalency (A & E) Assessment and Certification.\n"
        "4. IP Students: Certificate of Tribe Membership, or equivalent certification/proof as belonging to indigenous people/indigenous cultural community.\n"
        "5. Solo Parent: Photocopy of ID and certification from the Barangay as a solo parent.\n"
        "6. SK Official: Photocopy of ID or Certification or any proof as SK Official.\n"
        "7. First Generation College Applicant from an Indigent Family/Clan: Photocopy of ID and Certification from the Barangay as a First-Generation College Applicant from an Indigent Family/Clan.\n"
        "Where to Submit:\n"
        "• Applicants of PUP Main Campus: Register during the schedule of enrollment and submit the documentary requirements according to instruction.\n"
        "• Applicants of other PUP Campuses (including PUP San Juan): See Admission Officer of respective campus.\n"
        "Contact Persons: Ana Liza R. Publico (Director, Office of Scholarship and Financial Assistance) and Glenda D. Salorsano (Chief, PUP Funded SFAP).\n"
        "Remarks & Privileges (Subject to approval):\n"
        "1. An entrance scholar shall receive a Certification as 'Entrance Scholar of PUP.'\n"
        "2. Talents and abilities nurtured through participation in various trainings by relevant offices.\n"
        "3. Limited to the full amount of tuition and other school fees.\n"
        "4. Academic entrance scholars under RA No. 10648 covered by regular student financial assistance/scholarship programs of CHED, if qualified.\n"
        "5. Entrance scholars endorsed to private corporations under CSR projects, foundations, and government agencies.\n"
        "6. Recipients of Entrance Scholarship may apply for other scholarships, financial aid, grants, or special privileges administered by the University."
    ),

    # ── Chunk 4: Special Grants Services for Private Funded Scholarships ─────
    (
        "[SECTION: SCHOLARSHIPS AND FINANCIAL ASSISTANCE ACADEMIC YEAR 2024-2025] "
        "[SECTION: SPECIAL GRANTS SERVICES FOR PRIVATE FUNDED SCHOLARSHIPS] "
        "Program: Special Grants Services for Private Funded Scholarships (PUP AY 2024-2025)\n"
        "Description: Students submit application to the Office of Scholarship and Financial Assistance for Special Grant of partner donors, benefactors, and collaborators.\n"
        "How to Apply & Evaluation:\n"
        "• The application is subject to evaluation of qualifications to the criteria set by partner donors, benefactors, and collaborators through the provisions of Memorandum of Agreement (MOA) or Memorandum of Understanding (MOU).\n"
        "• Available scholarships are posted in the OSFA Bulletin Board and on the Facebook Page: PUP Scholarship.\n"
        "Where to Submit:\n"
        "• Walk-In: Office of Scholarship and Financial Assistance, Rm. W119, PUP Main Campus.\n"
        "• Email: scholarship@pup.edu.ph\n"
        "• Link posted in FB Page: PUP Scholarship.\n"
        "Contact Person: Ana Liza R. Publico, Director, Office of Scholarship and Financial Assistance (OSFA).\n"
        "Deadline of Application: Subject to deadline set by the benefactor / donor."
    ),

    # ── Chunk 5: Tertiary Education Subsidy (TES) Program ─────────────────────
    (
        "[SECTION: SCHOLARSHIPS AND FINANCIAL ASSISTANCE ACADEMIC YEAR 2024-2025] "
        "[SECTION: TERTIARY EDUCATION SUBSIDY PROGRAM (TES)] "
        "Program: Tertiary Education Subsidy Program (TES) (PUP AY 2024-2025)\n"
        "Description: The Tertiary Education Subsidy (TES) is a program under RA 10931 (Universal Access to Quality Tertiary Education Act). "
        "The program includes free higher education, free technical and vocational education, and a student loan program administered with UniFAST.\n"
        "Prioritization Order:\n"
        "Prioritization shall be given to students in the following order:\n"
        "(a) Students who are part of households included in the Listahanan 2.0, ranked according to the estimated per capita household income; and\n"
        "(b) Students not part of the Listahanan 2.0, ranked according to estimated per capita household income based on submitted documentation of proof of income to be determined by the UniFAST Board.\n"
        "Eligibility & How to Qualify:\n"
        "1. Be a Filipino citizen.\n"
        "2. Be enrolled in a tertiary education institution in the Philippines, SUCs, CHED-recognized LUCs, or programs at private HEIs in the Registry.\n"
        "3. Demonstrate financial need.\n"
        "4. Be qualified for admission and meet retention requirements at State Universities and Colleges (SUCs), Local Universities and Colleges (LUCs), or private Higher Education Institutions (HEIs) and have not exceeded the Maximum Residency Policy of the HEI.\n"
        "5. Not have been expelled from any HEI.\n"
        "6. Meet any other qualification policies required by the UniFAST Board.\n"
        "Where to Submit & Application Process:\n"
        "• Walk-In: Office of Scholarship and Financial Assistance, Rm. W119, PUP Main Campus.\n"
        "• Email: scholarship@pup.edu.ph\n"
        "• Application procedure: Uploading of application is directly to the UniFAST Portal and shortlisted applicants will be confirmed by the UniFAST.\n"
        "Contact Person: Ana Liza R. Publico, Director, Office of Scholarship and Financial Assistance (OSFA)."
    ),

    # ── Chunk 6: Special Grants Services for Government Funded Scholarships ───
    (
        "[SECTION: SCHOLARSHIPS AND FINANCIAL ASSISTANCE ACADEMIC YEAR 2024-2025] "
        "[SECTION: SPECIAL GRANTS SERVICES FOR GOVERNMENT FUNDED SCHOLARSHIPS] "
        "Program: Special Grants Services for Government Funded Scholarship and Financial Assistance Programs (PUP AY 2024-2025)\n"
        "Description: The Office of Scholarship and Financial Assistance (OSFA) receives lists of students from different government agencies for validation and submission of documentary requirements. Students who qualify will be included in the billing forms and will receive stipends when the fund is already available. The process is completed when the liquidation report has been submitted.\n"
        "How to Apply & Documentary Requirements:\n"
        "The list of qualifications and documentary requirements depends on the specific government agency:\n"
        "• Partial list of grantees from government agencies\n"
        "• Application Form\n"
        "• Copy of Grades\n"
        "• Certificate of Registration (COR)\n"
        "• Proof of Family Income (Certificate of Indigency, Income Tax Return / ITR, or Case Study from DSWD)\n"
        "Where to Submit:\n"
        "• Walk-In: Office of Scholarship and Financial Assistance, Rm. W119, PUP Main Campus.\n"
        "• Email: scholarship@pup.edu.ph\n"
        "Contact Person: Ana Liza R. Publico, Director, Office of Scholarship and Financial Assistance (OSFA)."
    ),

    # ── Chunk 7: Issuance of Certification of No Scholarship ─────────────────
    (
        "[SECTION: SCHOLARSHIPS AND FINANCIAL ASSISTANCE SERVICES] "
        "[SECTION: ISSUANCE OF CERTIFICATION OF NO SCHOLARSHIP] "
        "Service: Issuance of Certification of No Scholarship\n"
        "Description: The Certification of No Scholarship is one of the documents required by some government agencies and private grantors from their scholarship applicants. This is issued by the Office of Scholarship and Financial Assistance (OSFA) upon the request of the student subject to verification from official university records.\n"
        "How to Apply & Process:\n"
        "To facilitate the request for Certification of No Scholarship:\n"
        "1. Students secure payment to the Finance Management Office / Cashier.\n"
        "2. Submit the copy of the Official Receipt to OSFA either through walk-in or email.\n"
        "Where to Submit:\n"
        "• Walk-In: Office of Scholarship and Financial Assistance, Rm. W119, PUP Main Campus.\n"
        "• Email: scholarship@pup.edu.ph\n"
        "Contact Person: Ana Liza R. Publico, Director, Office of Scholarship and Financial Assistance (OSFA)."
    ),

    # ── Chunk 8: Issuance of Certification of Scholars' Records ──────────────
    (
        "[SECTION: SCHOLARSHIPS AND FINANCIAL ASSISTANCE SERVICES] "
        "[SECTION: ISSUANCE OF CERTIFICATION OF SCHOLARS' RECORDS] "
        "Service: Issuance of Certification of Scholars' Records\n"
        "Description: Scholars request certification used for the application of scholarships and financial assistance, request for fund to benefactors, and reimbursements of expenses. Requests are verified based on the existence of the scholarship program and fund requests validated with the benefactors.\n"
        "How to Apply & Requirements:\n"
        "To facilitate the request for Certification of Scholars' Records, the following documents must be submitted to OSFA:\n"
        "• Request letters, forms originated from the benefactors, and reports generated by the scholars presented to the benefactor.\n"
        "• Receipts, Requests, Prescription from experts (for medical/educational reimbursements).\n"
        "Where to Submit:\n"
        "• Walk-In: Office of Scholarship and Financial Assistance, Rm. W119, PUP Main Campus.\n"
        "• Email: scholarship@pup.edu.ph\n"
        "Contact Person: Ana Liza R. Publico, Director, Office of Scholarship and Financial Assistance (OSFA).\n"
        "Remarks: All requests for reimbursement must be supported by official receipts and must satisfy the provision in the Memorandum of Agreement (MOA)."
    ),

    # ── Chunk 9: Online Document Request System (ODRS) - TOR, Diploma & Docs ──
    (
        "[SECTION: ACADEMIC RECORDS AND REGISTRAR SERVICES] "
        "[SECTION: ONLINE DOCUMENT REQUEST SYSTEM (ODRS)] "
        "How to Apply for an Official Transcript of Records (TOR), Diploma, and other documents:\n"
        "Students and graduates request academic records through the official PUP Online Document Request System (ODRS).\n"
        "Step-by-Step Instructions:\n"
        "1. Visit the PUP Online Document Request System (ODRS).\n"
        "2. Access the system through the official link: Online Document Request System (odrs.pup.edu.ph).\n"
        "3. On the landing page, select the campus where you completed your studies (e.g., PUP San Juan Campus).\n"
        "4. Once selected, register a new account if this is your first time requesting a document.\n"
        "5. If you have previously made a request through ODRS, log in with your existing account details.\n"
        "6. After logging in, click 'New Request' which redirects you to the Document Requesting Form.\n"
        "7. Fill out all required fields and check all documents you want to request a copy of (e.g., Official Transcript of Records / TOR, Diploma, Certificate of Registration / Enrollment, Honorable Dismissal, Course Descriptions, etc.).\n"
        "8. Click 'Submit' to finalize the request, note your reference number, and follow payment instructions."
    ),

    # ── Chunk 10: PUP History & Overview ─────────────────────────────────────
    (
        "[SECTION: UNIVERSITY OVERVIEW] "
        "[SECTION: PUP HISTORY AND FOUNDATION] "
        "History of the Polytechnic University of the Philippines (PUP):\n"
        "The history of PUP parallels the nation's growth and development. As it met the needs of a fledgling Philippine civil service under American rule forged from the anvil of Spanish colonialism, so will it serve the rising expectations of the people in the 21st century desirous of reclaiming their rightful place in the community of independent nations. As it has withstood the test of time, so will it continue to pace contemporary Philippine history.\n"
        "Key Highlights of its Growth:\n"
        "• From a mere business school with an itinerant existence to the country's largest state university.\n"
        "• Founded on October 19, 1904 as the Manila Business School (MBS) in Quiapo, Manila.\n"
        "• Reorganized in 1908 as the Philippine School of Commerce (PSC).\n"
        "• Converted in 1952 into the Philippine College of Commerce (PCC) under RA 778.\n"
        "• In 1978, by virtue of Presidential Decree (PD) No. 1341 signed by President Ferdinand E. Marcos, converted into the Polytechnic University of the Philippines (PUP), establishing it as a chartered state university."
    )
]

def main():
    print("=" * 60)
    print("Updating PUPSJ HUB AI Chatbot Knowledge Base")
    print("=" * 60)

    # 1. Load existing BM25 retriever
    print("\n1. Loading existing HandbookRetriever...")
    hr = HandbookRetriever.load()
    if hr is None:
        hr = HandbookRetriever()
        existing_chunks = []
    else:
        existing_chunks = list(hr.chunks)

    # Filter out any previously added versions of these chunks to avoid duplicates
    filtered_chunks = [
        c for c in existing_chunks
        if "SCHOLARSHIPS AND FINANCIAL ASSISTANCE ACADEMIC YEAR 2024-2025" not in c
        and "ISSUANCE OF CERTIFICATION OF NO SCHOLARSHIP" not in c
        and "ONLINE DOCUMENT REQUEST SYSTEM (ODRS)" not in c
        and "PUP HISTORY AND FOUNDATION" not in c
    ]
    all_chunks = filtered_chunks + NEW_CHUNKS

    print(f"Total chunks: {len(all_chunks)} (previous: {len(existing_chunks)}, added: {len(NEW_CHUNKS)})")

    # 2. Rebuild and save BM25+TF-IDF retriever
    print("\n2. Rebuilding BM25 + TF-IDF retriever...")
    hr.build_from_chunks(all_chunks)
    hr.save()
    print("Saved handbook_retriever.pkl successfully.")

    # 3. Rebuild and save Semantic Retriever (SentenceTransformers)
    print("\n3. Rebuilding Semantic retriever (SentenceTransformer)...")
    sr = SemanticRetriever()
    sr.build_from_chunks(all_chunks, show_progress=True)
    sr.save()
    print("Saved semantic_retriever.pkl successfully.")

    print("\n[SUCCESS] AI Chatbot model updated with all new knowledge chunks!")

if __name__ == "__main__":
    main()
