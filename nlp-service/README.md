# nlp-service

Service แยกส่วนสำหรับระบบจัดการนักศึกษาฝึกงาน/สหกิจ ภาควิชาเทคโนโลยีสารสนเทศ
รับผิดชอบ 2 ฟีเจอร์ (ทั้งคู่เป็น classic NLP/ML **ไม่ใช้ LLM**):

1. **Student Job Matching (S04/S19)** — normalized skill evidence + desired job title + local multilingual-e5-small (รายละเอียดและ fallback ด้านล่าง); legacy Resume Matching endpoint เดิมคงไว้
2. **Chatbot** — ตอบคำถามเกี่ยวกับเว็บไซต์นี้เท่านั้น (ขั้นตอนขอฝึกงาน, เอกสารที่ต้องใช้, สถานะคำร้อง ฯลฯ) ด้วย intent classification (TF-IDF + Logistic Regression) + retrieval คำตอบสำเร็จรูป

## โครงสร้างโปรเจกต์

```
nlp-service/
├── app/
│   ├── main.py                 # FastAPI entry point
│   ├── api/v1/                 # endpoint layer (บาง, รับ request/response เท่านั้น)
│   ├── core/                   # config, logging
│   ├── schemas/                # pydantic request/response models
│   ├── services/                # เชื่อม endpoint กับ nlp logic
│   ├── nlp/                     # โค้ด NLP ล้วน ๆ ไม่ผูกกับ FastAPI
│   │   ├── common/              # preprocessing ที่ใช้ร่วมกัน
│   │   ├── matching/            # resume matching
│   │   └── chatbot/              # intent classifier + response selector
│   └── utils/
├── data/
│   ├── raw/                    # ข้อมูลดิบ (ไม่ commit ไฟล์จริง)
│   ├── processed/chatbot/       # faq_seed.json — ชุดข้อมูลเทรน chatbot (commit ได้ เป็นตัวอย่าง)
│   ├── models/                  # โมเดลที่ save ไว้ (ไม่ commit)
│   └── embeddings/               # vector cache (ไม่ commit)
└── tests/
```

## Setup (รันเครื่องตัวเอง ไม่ใช้ Docker)

```bash
cd nlp-service
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt

cp .env.example .env             # ปรับค่าตามต้องการ

uvicorn app.main:app --reload --port 8000
```

เปิด http://localhost:8000/docs เพื่อดู Swagger UI และทดสอบ endpoint

## รันผ่าน Docker Compose (พร้อม postgres/backend/frontend)

จาก root ของ monorepo (`fitm-intern/`):

```bash
docker compose up --build nlp-service
```

หรือรันทั้งระบบ:

```bash
docker compose up --build
```

nlp-service จะพร้อมใช้งานที่ `http://localhost:8000`

## รัน test

```bash
pytest
```

## Endpoint หลัก

| Method | Path                    | คำอธิบาย                          |
|--------|--------------------------|-------------------------------------|
| GET    | `/health`                 | health check                        |
| POST   | `/api/v1/resume-match`    | จับคู่ resume กับตำแหน่งงาน         |
| POST   | `/api/v1/chat`             | ถามตอบเกี่ยวกับเว็บไซต์             |

### ตัวอย่าง request `/api/v1/chat`

```json
{ "message": "ต้องเตรียมเอกสารอะไรบ้าง" }
```

### เพิ่มข้อมูลสอน chatbot

แก้ไข `data/processed/chatbot/faq_seed.json` เพิ่ม intent ใหม่หรือเพิ่มตัวอย่างประโยคในแต่ละ intent เดิม
แล้ว restart service (เทรนโมเดลใหม่อัตโนมัติตอน startup ไม่ต้องรันสคริปต์แยก)

## S04/S19 Local Hybrid Matching

อัปเดต 6 ธันวาคม 2026: endpoint เดิม `POST /api/v1/job-matches` ใช้ private contract `job-matching.v2` คู่กับ Backend รุ่นเดียวกัน. Candidate แยก `profile_skills`, `profile_text`, `resume_text`, requested `mode`, resume status/layout; Jobs แยก `title`/`description`. Response มี actual mode/source weights/model status/limitations และ per-job breakdown/matched/unproven skill evidence. Frontend API และ Top 10/min-score 0.05 เดิมคงอยู่; ไม่แก้ legacy `/resume-match` หรือ Chatbot.

- Skills: skill coverage 70% + calibrated semantic 30%.
- Resume: skill coverage 45% + explicit desired-title match 35% + calibrated semantic 20%.
- Combined: Profile 30% + Resume 70%; source fallback ใช้แหล่งที่มีหลักฐานอนุญาต 100%.
- Coverage = จำนวนชื่อทักษะที่ normalize ตรงกัน / จำนวนทักษะที่รู้จักในประกาศ; ถ้าไม่มีหลักฐานทักษะหรือประกาศไม่มีทักษะที่รู้จัก ส่วนนั้นเป็น 0. ไม่ infer prerequisite จากทักษะที่เกี่ยวข้อง และไม่จำกัดไว้ 10 ทักษะ.
- Title = max(alias ตรง 1, role family เดียวกัน 0.6, calibrated semantic); Frontend/Backend specialization ที่ขัดกันเป็น 0. ใช้ desired-position section, explicit intent ใน About Me หรือชื่อบทบาทที่ตรง Catalog ทั้งบรรทัดใน Header ก่อน section แรก (รองรับ Intern/Trainee) ไม่ดึงจาก employment history.
- Semantic calibration = `clamp((cosine - 0.70) / 0.30, 0, 1)`. จุด 0.70 เป็น zero anchor ไม่ใช่คะแนนขั้นต่ำ 70%; เป็น fixed engineering mapping ยังไม่มี labelled hiring outcomes สำหรับ empirical calibration. คะแนนรวมแสดง /100 ไม่ใช่โอกาสได้งาน.
- Missing components และ model unavailable/inference failure = contribution 0 ตาม nominal weight; ไม่ renormalize. ไม่มีทักษะ Resume จึงมีเพดาน 55%, ไม่มี title มีเพดาน 65%; โมเดลไม่พร้อม Profile มีเพดาน 70%, Resume มีเพดาน 80%. Breakdown แสดง effective weight/contribution จริง.

**Local model provisioning (ผู้ใช้ดำเนินการ):** ติดตั้ง requirements รุ่นใหม่ใน runtime เดิม แล้ววาง complete SentenceTransformer snapshot จาก `intfloat/multilingual-e5-small` ที่ `data/models/matching/multilingual-e5-small/` (config, tokenizer, model weights และ pooling/modules configuration). Docker ใช้ data bind mount เดิม; เปลี่ยนตำแหน่งได้ด้วย `MATCHING_MODEL_PATH` ซึ่งต้องเป็น local directory. Runtime ใช้ CPU, `local_files_only=True`, `trust_remote_code=False`, 512-token limit, batch size 32; ไม่มี download/Paid API. รีสตาร์ท NLP หลัง provision/แก้ load failure เนื่องจาก loader cache ต่อ process. Default Backend NLP timeout ปรับเป็น 25 วินาที (ยัง respect `NLP_SERVICE_TIMEOUT_MS` ที่ผู้ใช้ตั้งไว้). ไม่ได้ติดตั้ง dependencies/download model/run service/build ในรอบ implementation นี้; ณ ตรวจ Source ยังมีเพียง `.gitkeep` ใน model directory.

**Privacy/source boundary:** Resume parser รับ labelled Skills/ทักษะ/Technical Skills และ About Me/เกี่ยวกับฉัน ทั้งหัวข้อเดี่ยวและหัวข้อพร้อมเนื้อหาที่คั่นด้วย whitespace/colon รวม explicit desired roles และ standalone Header role ตามข้างต้น; unknown/excluded sections และ education/major/GPAX/work/projects/certifications/PII ถูกข้าม. Encoder รับ controlled technical skill/concept projection และ canonical desired titles ไม่รับ CV ทั้งฉบับหรือ unclassified prose. ชื่อทักษะ/แนวคิดที่ Catalog ยังไม่รู้จักไม่ถูกเดา; อาจทำให้ recall ต่ำ จึงแสดงข้อจำกัด/unknown count. Education/work/project text ไม่ถูกใช้เป็น fallback. About Me ที่มีข้อมูลต้องห้ามจะหยุดรับส่วนนั้นจนถึง allowed heading ใหม่. Native extraction ใช้ PyMuPDF `get_text(sort=True)` ผ่าน `POST /api/v1/resume-ocr?text_only=true` ก่อน fallback pdf-parse/OCR เดิม พร้อม Unicode/whitespace normalization และรักษา newlines. Uploaded PDF เดิมที่ ready ลอง recover จาก private PDF ทุกครั้งที่ Matching รวมข้อความ multiline ผิดลำดับ แบบ read-only/CAS revision guard เดิม โดยไม่เขียน DB; Builder selected snapshot ไม่อ่าน PDF ซ้ำ. ถ้ายังแยกไม่ได้ให้รายงานข้อจำกัดและ fallback เดิม. `no_semantic_inputs` หมายถึงยังไม่มีคู่หลักฐานจึงไม่ได้เรียกโมเดล แยกจาก `local_model_missing`/`local_model_unavailable`/`local_inference_failed`; Frontend แสดงตามสถานะจริง. ไม่ต้อง Apply SQL หรือเพิ่ม dependency/model.

**Layout-aware Uploaded PDF (6 ธันวาคม 2026):** Matching ใช้ `POST /api/v1/resume-ocr?layout=true` อ่าน words/block-line IDs/bounding boxes ด้วย PyMuPDF เดิม แยกช่องว่างระหว่างคอลัมน์ แล้วผูกหัวข้อไทย–อังกฤษกับเนื้อหาระหว่างหัวข้อในแนวคอลัมน์เดียวกัน. หัวข้อกับเนื้อหาที่อยู่ซ้าย–ขวารองรับเมื่อไม่มีคอลัมน์หัวข้ออื่นแทรก; ไม่อิง Template/พิกัดคงที่. Header role รับเฉพาะ whole-role declaration ในหน้าแรก เหนือขอบเขต Section แรกของคอลัมน์นั้น; หลาย role ที่กำกวมไม่ถูกเลือกสุ่ม. Education/Work/Contact/GPAX/PII/unknown labels เป็นขอบเขตปิดรับ ไม่ใช้ Full Resume Catalog Scan. ส่งเฉพาะ canonical skill/title/technical concept projection ใน `resume_structured` หลัง Backend ตรวจชนิด/ขนาด. ขอบเขตกำกวม/ไม่มี heading ให้ structured ว่างเป็น authoritative input ไม่ย้อนใช้ raw text เพื่อเพิ่มคะแนน. Private PDF เดิมอ่าน read-only ตอน Matching โดยไม่ต้องอัปโหลดใหม่/เขียน DB; หาก native text อ่านไม่ได้คง pdf-parse/OCR และ conservative text parser เดิม. Layout ที่คอลัมน์ทับกัน/จัดกึ่งกลาง/หัวข้อไม่รู้จักอาจถูกละเว้น; Runtime และ Expected evidence ของ PDF จริงยังรอผู้ใช้ตรวจ. Restart backend/nlp-service คู่กันสำหรับ Compose source bind mounts เดิม ไม่ต้องเพิ่ม dependency/model/SQL.

Resume Builder integration (6 ธันวาคม 2026): `candidate.resume_structured` ใช้ contract เดิม `technical_skills`, `job_title`, `about_me` ร่วมกับ Uploaded PDF. Backend ยังเลือก immutable Builder snapshot ก่อนเส้นทาง PDF เมื่อ file ID/path ตรง; ไม่อ่าน Draft ที่ยังไม่เลือก ไม่ส่ง education/contact/work history และไม่สกัด Builder PDF ซ้ำ. NLP อ่านแต่ละ field ตาม source scope โดยตรง พร้อม exclusion/negative/catalog guards แทนการประกอบกลับเป็น free-form CV เพื่อหา Section ซ้ำ; weights/calibration/threshold/Profile/Combined และ selection lifecycle ไม่เปลี่ยน. External PDF ยังคงส่ง `resume_text` เพื่อความเข้ากันได้ แต่ใช้ validated `resume_structured` เป็น evidence เมื่อ Layout extraction สำเร็จ. ไม่มี dependency/model ใหม่จาก Builder และไม่ดาวน์โหลด model รอบนี้. คำสั่งติดตั้ง/Compose สำหรับผู้ใช้ดู [README หลัก](../README.md#resume-builder--6-ธันวาคม-2026).

Tests: NOT RUN — USER-OWNED TESTING. Manual acceptance, performance, model artifacts และผลบน Resume จริงยังรอผู้ใช้; ไม่ยกผล test/checklist รุ่น TF-IDF เป็นผลผ่านของ Hybrid.
