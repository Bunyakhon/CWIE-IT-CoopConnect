# CWIE-IT-CoopConnect

ระบบจัดการสหกิจศึกษา **CWIE-IT CoopConnect — ระบบจัดการสหกิจศึกษา** สำหรับ Student, Teacher, Department Head, Department Staff, Company และ Mentor พร้อม Super Admin ที่ยังอยู่ภายใต้ Development-only Policy เดิม

Repository: https://github.com/Bunyakhon/CWIE-IT-CoopConnect

สถานะ 13 ธันวาคม 2026: ผู้ใช้ยืนยัน Init/Verify/Idempotency, บุคลากร25บัญชี, Catalog2Programs/10Courses/4Grants, Startup และLogin/RBAC4บทบาทผ่านก่อนFinalizationรอบนี้. Sourceใหม่มีSQL transitionแบบไม่ลบข้อมูลและรอManualAcceptanceตาม[Windows CMD Runbook](docs/FRESH_PROJECT_MANUAL_ACCEPTANCE.md). **Tests: NOT RUN — USER-OWNED TESTING.** Baseline countsไม่ใช่ข้อกำหนดและไม่อ้างFullSchemaParity.

## นโยบายสิทธิ์งานเจ้าหน้าที่ — 13 ธันวาคม 2026

Department Staff ทุกบัญชีที่ active และผ่าน live account/session guards ใช้งานพื้นฐานได้ทันที รวมลบสถานประกอบการ, ลบ/ถอนประกาศ และจัดการ Catalog/เกณฑ์ IT/INE. ใช้ permissionPolicy resolver กลาง; ไม่ต้อง Reset, Reseed หรือ Grant รายบุคคล. ตาราง/ข้อมูล grant เก่าคงอยู่เพื่อรักษาประวัติ แต่ไม่จำกัดสิทธิ์พื้นฐานอีกต่อไป. Staff ไม่มีสิทธิ์บริหารระบบหรือ Super Admin.

Super Admin เดิมใช้ `/src/department_staff/department_staff.html` ผ่านเมนูพื้นที่เจ้าหน้าที่ได้ด้วย Session/บัญชีเดิม; ไม่มี Staff account ซ้ำ ไม่สลับ UUID เข้า Staff FK. Personal profile/password/Google ใช้หน้าของตัวตนเดิม. Teacher directory คงขอบเขตภาควิชาและ protected Head/Admin accounts; Admin ที่ไม่มีภาควิชาต้องใช้หน้าจัดการบัญชีส่วนกลางตามสิทธิ์เดิม ไม่เดาภาควิชา. การอนุมัติคำร้องแทน Teacher/Head ยังปิดตาม explicit activation guard เดิม; สิทธิ์ Staff ไม่เพิ่มสิทธิ์ตัดสินผล C04.

Existing `cwie_system` ต้องเปิดใช้ `backend/src/db/sql/staff-workspace-actors.sql` **ก่อนเปิด Backend Source ใหม่นี้** ตาม Runbook A.1: เพิ่ม Admin FK แยกในเอกสาร/ผลตอบกลับ/ประวัติยกเลิกคำร้อง และ CHECK บังคับ actor เดียว; คง Staff FKs และข้อมูลเดิม. เป็น DDL ที่จำเป็นต่อการเก็บผู้กระทำจริง ไม่มี account/grant/data seeding หรือ reset. ใช้ transaction/locks/target+known-contract guards; ไม่ปิด Trigger/FK. Fresh schema ที่สร้างจาก Source ใหม่นี้มี actor contract แล้ว จึงไม่รัน forward SQL ซ้ำ. ยังไม่มี Runtime หลังเปลี่ยนนโยบายนี้.

## Fresh Clone — ลำดับใช้งาน

C04 ชุดเกณฑ์ IT/INE และรายวิชาใช้เพียงเปิดใช้งาน/ปิดใช้งาน แก้ไขได้ทั้งสองสถานะ และลบจริงได้เมื่อไม่มี FK/Criteria Snapshot ที่ต้องรักษา. ชุดที่ไม่ถูกอ้างอิงลบพร้อมรายวิชาใน transaction; ชุด/วิชาที่ถูกใช้แล้วให้ปิดใช้งานแทน. คง Audit และ Snapshot เดิม รวมประวัติรายการที่ลบในปุ่มประวัติหลักสูตร. การปิด/ลบวิชาสุดท้ายของชุด Active ต้องปิดชุดก่อนเพื่อรักษาเกณฑ์ที่สมบูรณ์. Existing database ใช้ [Runbook A.2](docs/FRESH_PROJECT_MANUAL_ACCEPTANCE.md#a2-c04-activeinactive--existing-database-only) ก่อนตรวจรับ Source ใหม่นี้; ไม่ Reset/Seed. คอลัมน์ archived_at คงไว้เพื่อ compatibility แต่หลัง transition ต้องเป็น NULL และไม่มีสถานะ Archive ในหน้าจอจัดการ. SQL ยังไม่ Execute โดย Codex.

C04 IT/INE เพิ่มรายวิชาโดยไม่กรอกลำดับ: Backend ใช้ค่าสูงสุดในชุด + 1 ภายใต้ parent lock/transaction/revision เดิม ชุดว่างเริ่ม 1. แก้ไขคงลำดับเดิมและลบแล้วไม่ renumber; ไม่เปลี่ยน Snapshot/Audit/RBAC. คง CHECK เดิมที่ลำดับไม่เกิน 10000 และแจ้งไทยเมื่อถึงขีดจำกัด.

C04→S05 เพิ่มเติม 14 ธันวาคม 2026: ดูเกณฑ์/ตรวจคุณสมบัติเบื้องต้นแยกจากการเปิดรับคำร้อง. ใช้ Student.major/gpa จาก DB และ Active set/courses ของปีที่เลือกชัดเจน; ค่าเริ่มต้นตามภาคที่ตั้งค่าไว้ หรือปี Active เดียวเมื่อไม่มีภาคเปิดรับ ถ้าหลายปีให้นักศึกษาเลือก ไม่เลือกปีล่าสุดเอง. ปิดรับยังเห็น GPAX/รายวิชา/เกรดขั้นต่ำและตรวจได้ โดย GET/Preview ไม่สร้าง Official Snapshot. ตอนยื่นจริงยังตรวจภาค/revision/ผลเรียนที่ยืนยันแล้ว/คุณสมบัติซ้ำและบันทึก Snapshot ใน transaction เดิม. Staff ตั้งปี/ภาคและเปิด/ปิดรับเองใน C04 ได้; Super Admin ใช้ Backend/API เดียวกันด้วยตัวตนจริง ไม่ต้องมี Staff Profile/ขอ settings.write เพื่อใช้ความสามารถ Staff. คง T16/H06/Production Strong Authentication guard เดิมและ C04 read-only history ไม่เพิ่ม Staff approval stage. สีปุ่ม C04 แก้ด้วย ID specificity/semantic variables เฉพาะ Staff C04 ไม่เปลี่ยน F06. Existing database ต้องเปิดใช้ SQL ใหม่ [Runbook A.6](docs/FRESH_PROJECT_MANUAL_ACCEPTANCE.md#a6-c04--s05-criteria-and-request-period) ก่อนเริ่ม Backend Source ใหม่นี้ เพื่อเพิ่ม Staff actor ใน setting; SQL3ไฟล์เดิมคงเดิม. [API Contract สำหรับทีม Frontend Super Admin](docs/FRESH_PROJECT_MANUAL_ACCEPTANCE.md#c04-s05-api-contract). Tests: NOT RUN — USER-OWNED TESTING.

F06 เลือกปี พ.ศ. แล้วเริ่มต้นด้วยกลุ่มปี 4/ปี 3 เพียงครั้งแรก (ปีเข้า = ปีการศึกษา−3/−2) กลุ่มเหล่านี้เพิ่ม/แก้ไข/ลบได้เช่นเดียวกับกลุ่มอื่นผ่านส่วนจัดการกลุ่มแบบย่อ. ระบุปีเข้า พ.ศ. และชื่อกลุ่มถ้าต้องการ; ระบบคำนวณชั้นปี สี และลำดับให้. ประวัติกลุ่มเดิมเป็นหลักฐานว่าปีนั้นเคยตั้งกลุ่มแล้ว จึงไม่สร้างกลุ่มที่ลบกลับมา แม้ลบทุกกลุ่มและกลับเข้าหน้าใหม่. ไม่มีตาราง/คอลัมน์/สถานะกลุ่มใหม่. เลือกหนึ่ง/หลาย/ทุกกลุ่มได้ คอลัมน์ปฏิทินเปลี่ยนตามกลุ่มจริงและรวมเซลล์เมื่อเลือกทุกกลุ่ม. ฟอร์มกิจกรรมยังมีวันที่เริ่ม/สิ้นสุด/ชื่อหลายบรรทัด ใช้ วัน/เดือน/ปี พ.ศ. และ inclusive end; รักษาเวลา/รายละเอียด/ประวัติ/การเผยแพร่เดิม. ลบกลุ่มได้เมื่อไม่มี live activity/ข้อมูลสำคัญอ้างอิง โดยไม่ลบกิจกรรมหรือ Snapshot ตามไปด้วย. ปุ่ม C04/F06 ใช้สีตามหน้าที่เฉพาะโมดูล.

ผลผู้ใช้ล่าสุดก่อนแก้รอบ Date Picker/Public Calendar: SQL ทั้ง3ไฟล์ c04-active-inactive.sql, f06-calendar-management.sql และ f06-calendar-groups.sql Apply สำเร็จ; verification 74 tables/859 columns/440 constraints/208 indexes/41 triggers และ Backend/PostgreSQL/NLP Healthy. เป็นผลผู้ใช้ ไม่ใช่ผลตรวจ Codex หรือ FullParity. สถานะนี้แทน Pending Activation ใน A.4; ห้ามรัน SQL ที่ Apply แล้วซ้ำ.

F06 ใช้ Date Picker ภาษาไทย/ปี พ.ศ. ทั้งฟอร์มหลักและเพิ่มหลายกิจกรรม กดช่องวันที่หรือไอคอนแล้วเลือกเดือน/พิมพ์ปี พ.ศ. โดยตรงได้; วันสิ้นสุดเริ่มเท่าวันเริ่มหากว่าง และนับรวมวันดังกล่าว. ไม่เพิ่มเวลา/Dependency และคงเวลาเดิมของกิจกรรมเก่า. บันทึกร่างไม่แสดงหน้าแรก; การเผยแพร่ครั้งแรกเปิดหน้าแรกด้วย. รายการเผยแพร่เก่าที่ปิดหน้าแรกยังคงปิดจนเจ้าหน้าที่เลือก “แสดงบนปฏิทินหน้าแรก” และบันทึก; เอาเครื่องหมายออกเพื่อซ่อนหน้าแรก โดยคงสถานะ/ประวัติการเผยแพร่ให้นักศึกษาเดิม. Public API ไม่ต้อง Login และยังกรอง published_at/status/show_on_index; หน้าแรกเลือกปีล่าสุดจากข้อมูลจริงและแยก Loading/Empty/Error. รอบนี้ไม่ต้อง SQL/Restart Backend; ตรวจรับตาม [Runbook A.5](docs/FRESH_PROJECT_MANUAL_ACCEPTANCE.md#a5-f06-date-picker--public-calendar). Tests: NOT RUN — USER-OWNED TESTING.

ใช้commitที่ผู้ใช้review/commitแล้วเท่านั้น; commitล่าสุดของremoteที่ตรวจเปลี่ยนREADME แต่ยังไม่ได้ทำFreshCloneAcceptanceของSourceใหม่. Cloneไปfolderใหม่ที่ยังไม่มีอยู่:

```cmd
git clone https://github.com/Bunyakhon/CWIE-IT-CoopConnect.git
cd CWIE-IT-CoopConnect
```

1. จัดเตรียม `.env` ด้วยตนเองตามตารางด้านล่าง ไม่คัดลอกsecretจากระบบเก่า.
2. Build/start database แล้วรัน `db:init` → `db:verify` แบบexplicit.
3. รัน `catalog:seed` Preview → Apply; ไม่ใช้Legacy Catalog Installerซึ่งถูกถอดออกแล้ว.
4. หากมีprivate inputจึงรันTeacher/Staff seed; ตรวจPreviewก่อนApply.
5. จัดเตรียมapproved-admin private target แล้วBootstrap/Head/Catalog Grantsแบบexplicit ไม่inferบทบาทจากSeedหรือEmail.
6. Start application แล้วทำManualAcceptance/RestartPersistenceตามRunbook. ถ้าใช้ExistingDBที่มีบุคลากรแล้ว ให้ทำExisting Database TransitionแทนการReset/Seedบัญชีซ้ำ.

## Architecture และ Technology Stack

- Frontend: Multipage HTML/JavaScript, Vite 8, Tailwind 4, Axios, PDF.js, Signature Pad; Development :5173
- Backend: Node.js 22, Express 5, Sequelize 6, PostgreSQL driver; API :5000
- Database: PostgreSQL 16; Models/Associations/Integrity Registry เป็น Schema Contract
- NLP: Python 3.11, FastAPI, scikit-learn, PyThaiNLP, Sentence Transformers, Tesseract Thai/English; :8000
- pgAdmin :5050 และ Local Developer Environment Console :5379 เป็นเครื่องมือแยกจากระบบ Login

Browser เรียก Backend ตาม VITE_API_URL; Backend ติดต่อ postgres:5432 และ nlp-service:8000 ผ่าน Compose Network. ห้ามใช้ localhost แทนชื่อ Service เมื่อเชื่อมระหว่าง Containers.

## Prerequisites

Windows 10/11, Git, VS Code, Docker Desktop แบบ Linux Containers และ Compose v2 ที่รองรับ --wait. Node.js 22.12+ ใช้สำหรับ Offline Catalog Comparator/Developer Console บน Host. ใช้ CMD ปกติ ไม่ใช้ PowerShell Syntax ปะปน. ตรวจว่า Ports 5432/5000/5173/8000/5050 ว่าง และมีพื้นที่สำหรับ PostgreSQL, Python/CPU ML Dependencies และ Model Assets.

Compose นี้เป็น Local Development Configuration: ชื่อ Project **cwie-coopconnect**, Containers **cwie_postgres / cwie_backend / cwie_frontend / cwie_nlp_service / cwie_pgadmin**, Database **cwie_system**. ไม่ใช้ Network/Volumes ของระบบเดิม. Published Ports bind เฉพาะ127.0.0.1; ไม่ถือเป็น Production Deployment Template.

## Directory Structure

```text
backend/
  src/models/          Models, associations, schema overrides
  src/db/              Initializer, integrity/function/trigger verification
  src/seeders/         Explicit operator-owned account/setup commands
  src/services/        Authorization, workflows, audit, storage and deletion
  storage/             Private runtime data/keys; ignored and persistent
frontend/
  src/                 Multipage UI, shared components, API/session clients
nlp-service/
  app/                 FastAPI/NLP/OCR
  data/                Private/local model assets; FAQ source is retained
docs/
  database/            Schema audit and isolated parity diagnostics
  testing/             Existing manual acceptance checklist
dev-env-manager/       Optional loopback-only environment editor
database-schema.sql    Unmodified reference evidence; do not use as initializer
docker-compose.yml     Local development services/volumes
```

ไม่มี Legacy Migration Runner หรือ Auto-sync ใน Backend Startup. ไฟล์ประวัติ Handoff ชื่อเดิมเป็น Local Ignored Continuity Record; Fresh Clone ใช้ README/Runbook นี้. ประวัติชื่อระบบเดิมในเอกสาร/SQL Contracts/Compatibility Keys ไม่ใช่คำสั่งให้ใช้ฐานเดิม.

## Environment Setup — แก้ใน VS Code

สร้าง/แก้ไฟล์จริงด้วยผู้ใช้เอง: Root .env, backend/.env และ frontend/.env. ไม่จัดส่ง .env.example. ห้าม Copy Credentials จากระบบเดิมหรือใส่ Secret ลง Git/Chat/Command History. ใช้ Password Manager สร้างค่าใหม่; ห้ามใช้ค่าตัวอย่างเป็น Secret.

| File | Variables | Contract |
|---|---|---|
| Root .env | POSTGRES_PASSWORD, PGADMIN_DEFAULT_EMAIL, PGADMIN_DEFAULT_PASSWORD | ต้องมีค่าจริงที่ปลอดภัยและเฉพาะเครื่อง; Compose ใช้ Password เดียวกันสำหรับ PostgreSQL/Backend |
| Root .env | APP_ENV | development สำหรับ Runbook นี้; เปลี่ยนเป็น production ทำให้ Development Init/Reset/Account Tools ถูกปฏิเสธ |
| backend/.env | NODE_ENV, DB_NAME, DB_USER, DB_PASSWORD, DB_HOST, DB_PORT | ค่าLocalDockerคือ development, cwie_system, postgres, รหัสผ่านRootที่ตรงกัน, postgres, 5432; ComposeตรึงTargetและส่งPasswordจากRoot |
| backend/.env | JWT_SECRET, FRONTEND_URL | Secret สุ่มที่ไม่ใช้ร่วมระบบเดิม; FRONTEND_URL=http://localhost:5173 |
| backend/.env | NLP_SERVICE_BASE_URL, STORAGE_ROOT | Compose กำหนด http://nlp-service:8000 และ /app/storage |
| backend/.env | SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_FROM_NAME | จำเป็นต่อ Email Verification/Recovery; ใช้บัญชี SMTP ที่อนุมัติ ชื่อส่งเริ่มต้น CWIE-IT CoopConnect |
| backend/.env | GOOGLE_LOGIN_ENABLED, GOOGLE_ACCOUNT_LINKING_ENABLED | คง false จนได้รับอนุมัติ; ไม่เปิด Provider/Linking เพื่อให้ตรวจรับผ่าน |
| frontend/.env | VITE_API_URL | http://localhost:5000; VITE_* เป็นค่าที่ Browser มองเห็น ห้ามใส่ Secret |
| NLP Environment (optional) | MATCHING_MODEL_PATH, CHATBOT_FAQ_FILE, MATCHING_TOP_K, MATCHING_MIN_SCORE, CHATBOT_MIN_CONFIDENCE | Paths ในContainer; Default Models/Data อยู่ /app/data |

เปิด Google ตาม Policy เดิมเท่านั้น; เมื่อตั้งค่าไว้จริงใช้ GOOGLE_CLIENT_ID, GOOGLE_ALLOWED_EMAIL_DOMAINS, GOOGLE_ALLOWED_HOSTED_DOMAINS, GOOGLE_HOSTED_DOMAIN_POLICY และ Role Domain Allowlist เดิม. ห้าม Auto-link ด้วย Email หรือเปลี่ยน Identity Policy เอง.

NLP ใช้ Local multilingual-e5-small Model ที่ผู้ดำเนินงานจัดเตรียมจากแหล่งอนุมัติใต้ nlp-service/data/models/matching/multilingual-e5-small พร้อมตรวจ Revision/Checksumเอง; Runtime ไม่ดาวน์โหลด Model. FAQ source nlp-service/data/processed/chatbot/faq_seed.json อยู่ใน Repository. ถ้าไม่มี Weights ให้บันทึก Matching Acceptance เป็น Blocked ไม่สร้าง Mock Result.

## Docker และ Fresh Database Initialization

ทำตาม Runbook ทีละคำสั่ง ตรวจ Configuration โดยไม่พิมพ์ Secret:

```cmd
docker compose config --quiet
docker compose build
docker compose up -d --wait postgres nlp-service
docker compose run --rm --no-deps backend npm run db:init -- --confirm=cwie_system
docker compose run --rm --no-deps backend npm run db:verify
REM Complete catalog/personnel and explicitly approved Head/Admin setup before acceptance; Staff basics need no grants.
```

db:init เป็น Explicit DDL Transaction บน Development cwie_system เท่านั้น; ไม่สร้างบัญชี/ข้อมูลตัวอย่าง/Permissions และไม่ Apply database-schema.sql. เมื่อSchemaเดิมตรงContract สามารถเรียกซ้ำได้โดยไม่ Reset; หาก Drift ให้หยุด ไม่ใช้ Reset แก้ Error บนข้อมูลจริง.

db:verify ตรวจSchemaเดิม ไม่syncหรือInstallIntegrity และRollbackเสมอ; CHECK Comparisonอาจสร้างTemporaryTableเพื่อให้PostgreSQLParse จึง **ไม่ใช่Read-only Operation**. การตรวจSourceModelContractนี้ไม่แทน Reference-vs-Generated Semantic Audit.

## Local Development Catalog Data Seed

สำหรับFresh Projectที่ผู้ใช้รัน `db:init` และ `db:verify` ผ่านแล้ว ใช้ `catalog:seed` เพื่อเพิ่มข้อมูลเท่านั้น หลังตรวจCATALOGอ้างอิงเดิมในSource:

```cmd
docker compose run --rm --no-deps backend npm run catalog:seed
echo ExitCode=%ERRORLEVEL%
docker compose run --rm --no-deps backend npm run catalog:seed -- --apply --confirm=cwie_system
echo ExitCode=%ERRORLEVEL%
```

คำสั่งแรกเป็นPreviewค่าเริ่มต้นแบบread-only; Applyทำเฉพาะเมื่อPreviewไม่มีmanual-review errors. จำกัดdevelopment/Local PostgreSQL16/public/cwie_system ไม่ใช้งานขณะrecovery. SeederโหลดเฉพาะCatalog ModelsสองตัวและCATALOGโดยตรง ไม่มีDDL/temporary table/schema comparator/sync/Grant creation และไม่แตะบัญชีบุคลากร.

เมื่อProgramยังไม่มีและไม่มีcoursesขัดแย้ง จะสร้างIT/INEอย่างละ1Program(revision=1)+5Courses(version=1,active=true,order0–4,UUIDใหม่)ตามชื่อไทย/อังกฤษจากCATALOGเดิม; criteria_set_id/minimum_grade/archived_at/updated_byเป็นNULL. ตรวจModelsทุกpending recordก่อนINSERT ใช้managed transaction/advisory lockและtable locksก่อนตรวจข้อมูลซ้ำ. Failureก่อนcommitจะrollback; commit/connection failureที่ผลไม่แน่นอนต้องPreviewก่อนretry.

Programที่มีอยู่จะskipทั้งชุด ไม่เขียนทับชื่อ/code/order/revision/version/สถานะ/ผู้แก้ ไม่reactivateหรือเติมcourseกลับ. PostgreSQLเป็นsource of truthของCatalogที่ใช้งานจริง ไม่บังคับ5รายวิชากับProgramที่มีอยู่แล้ว; staffเพิ่ม/ลบ/ยกเลิกได้ตามBusinessRules. Orphan/duplicate/invalid dataจะหยุดทั้งชุดเพื่อmanual review ไม่ซ่อมเอง. Criteria-scoped coursesเดิมคงไว้และไม่ถูกนับเป็นlegacy. Previewเป็นsnapshotไม่รับประกันApply; รันซ้ำหลังสำเร็จต้องprograms_created=0/courses_created=0/programs_preserved=2. Fresh empty catalogคาดPrograms/Courses/Grants=2/10/0; Grantยังต้องอนุมัติแยกตาม[Runbook](docs/FRESH_PROJECT_MANUAL_ACCEPTANCE.md).

Legacy Installer/Index Comparator/Diagnosticsถูกลบหลังตรวจcallersแล้ว; CHECK definitionsคงอยู่ในpostgresIntegrity.js. ไม่ประกาศว่าCLIเดิมผ่านRuntime—ปิดเส้นทางที่หมดหน้าที่ ใช้db:init/db:verifyสำหรับSchemaและcatalog:seedสำหรับDMLเท่านั้น. ผลCatalogSeederเดิมผ่านโดยผู้ใช้; การเปลี่ยนแปลงFinalizationยังรอManualAcceptance.

## Account Bootstrap

Account Setup เป็นงานผู้ใช้ ไม่สร้างบัญชีระหว่าง Refactoring.

```cmd
docker compose run --rm --no-deps backend npm run teacher:create
docker compose run --rm --no-deps backend npm run admin:bootstrap
```

teacher:create ถามข้อมูลสถาบันที่ผู้ใช้ยืนยัน, CREATE TEACHER และ Password แบบซ่อน; สร้าง Teacher ปกติเท่านั้น ไม่ให้Head/Admin. admin:bootstrap คงPolicyเลือก Approved Existing Teacher เฉพาะรายเดิม ต้องActive/ไม่ใช่HeadและCredentialsตรงเงื่อนไข; ยืนยัน GRANT ตาม UUIDที่Terminalแสดงและเปลี่ยนPasswordแบบซ่อน. ไม่มี Standalone Admin หรือเลือกบทบาทจากEmail.

ถ้าบุคคลที่ต้องการใช้ไม่ตรงApprovedTeacherPolicyให้หยุดเฉพาะGrantและบันทึกDecisionRequired ห้ามแก้ชื่อ/Role/Policyเพื่อให้ผ่าน. Production Super AdminยังถูกปิดตามPolicyเดิมและต้องตัดสินใจStrong Authentication/MFAแยกงาน. Operatorใช้staff:create และ setDepartmentHead แบบExplicitตามRunbookหลังยืนยันข้อมูลจริง; สิทธิ์พื้นฐาน Staff/Catalog IT/INE มาจากบทบาท ไม่ต้อง Grant. ไม่เดาDepartmentจากEmail.

ApprovedTeacher allowlistเก็บเฉพาะเครื่องที่ `backend/src/seeders/data/admin-target.local.json`: JSON objectมีเฉพาะ `first_name`, `last_name`, `academic_title` เป็นข้อความของบุคคลที่ได้รับอนุมัติจริง ไม่มีPassword/Email/Role. Localไฟล์รอบนี้คัดลอกค่าapprovedเดิมตรงตัว ไม่เปลี่ยนผู้ได้รับอนุมัติ. FreshCloneให้Operatorจัดเตรียมเอง; ขาด/ผิดรูปแบบจะfail closed และไม่ใช้proposed_roleจากTeacherSeedแทนallowlist. ค่าโหลดเฉพาะตอนAdminBootstrapต้องใช้ ไม่บังคับTeacher/Staff hidden-input helpersให้มีไฟล์นี้. คงStrongPassword/HiddenInput/ExplicitGrant/Idempotency/Teacher-backed architectureเดิม; ไม่ให้Headแก่SuperAdminอัตโนมัติ.

## Local Development Personnel Data — 25 Records

Local Project นี้เตรียม private JSON เดิมครบ Teacher23/Staff2 แล้ว โดยรักษา Email และข้อมูลบัญชีเดิม ไม่ต้องสร้างไฟล์ใหม่จากตัวอย่างใน README. Teacher มี position หัวหน้าภาควิชา1/อาจารย์22 (รวม Teacher ที่มี Super Admin grant เดิม); Staff2 มี position เจ้าหน้าที่บริหารงานทั่วไปและชื่ออังกฤษจากข้อมูลผู้ใช้. position เป็นข้อมูลโปรไฟล์ ไม่กำหนด Role/Head/Admin Grant. ชื่ออังกฤษเป็น Development transliterations ที่ยังไม่ได้ยืนยันอย่างเป็นทางการ. ไฟล์บุคลากรไม่รวมใน Git/Fresh Clone/Docker Image และห้ามใช้กับ Production.

### Database ปัจจุบัน — Apply SQL เท่านั้น

จาก Project Root ใน **Windows CMD** ผู้ใช้รันไฟล์ที่เตรียมไว้แล้ว:

```cmd
docker compose exec -T postgres psql -X -U postgres -d cwie_system -v ON_ERROR_STOP=1 -v environment=development -v confirm=cwie_system -f - < backend\private\personnel-profile-update.sql
```

SQL ใช้รูปแบบ guard เดียวกับ teacher-english-names.sql: จำกัด development/PG16/public/cwie_system/Local Unix socket และใช้ Transaction. จับคู่ Email เต็มตรงตัวในตาราง Teacher/Staff ของแต่ละ Actor; เติม position/first_name_en/last_name_en แยกแต่ละช่องเฉพาะ NULL/ว่าง/whitespace ไม่ทับค่าที่ผู้ใช้แก้เอง ไม่แตะ Password/Role/Head/Admin Grant/Status/email_verified/updated_at และไม่ INSERT. แสดง UPDATED/UNCHANGED/NOT_FOUND รายบัญชีพร้อมยอดรวม; ยืนยันผลเมื่อ COMMIT สำเร็จเท่านั้น. รันซ้ำได้โดยไม่ทับช่องที่มีค่า เก็บผลที่มีข้อมูลบุคลากรไว้เฉพาะเครื่อง. ถ้า position เดิมมีค่าแม้ต่างจาก Seed จะคงเดิมตามกติกาไม่ทับข้อมูล; NOT_FOUND ต้องตรวจตัวตน/บัญชีจริงก่อน ไม่ Seed ทั้งระบบเพื่อแก้ผลนี้อัตโนมัติ.

ไม่ต้อง Reset/Reseed/Apply Schema และไม่ต้องรัน teacher-english-names.sql เดิมซ้ำ; ไฟล์เดิมคงไว้เป็นประวัติการ Apply ก่อนหน้า. Codex สร้างไฟล์เท่านั้น **ยังไม่ได้ Apply SQL หรือ Seed Database**.

### ติดตั้งใหม่ — Seed เมื่อ Fresh Schema พร้อมแล้วเท่านั้น

ใช้หลังผู้ดำเนินงานเตรียม Schema ตาม Runbook และทบทวน private input/ready_for_import เดิมแล้ว; ไม่ใช่ขั้นตอนสำหรับ Database ปัจจุบันด้านบน. Teacher มาก่อน Staff เพราะ Staff ตรวจภาควิชาจาก Teacher ที่มีอยู่. คำสั่งไม่มี --apply เป็น Preview; Apply ต้อง Interactive Terminal และรับ Password แบบซ่อนผ่าน Helper/Model Hooks เดิม:

```cmd
docker compose run --rm --no-deps backend npm run teacher:seed
docker compose run --rm --no-deps backend npm run teacher:seed -- --apply --confirm=cwie_system
docker compose run --rm --no-deps backend npm run staff:seed
docker compose run --rm --no-deps backend npm run staff:seed -- --apply --confirm=cwie_system
```

Seeder ไม่ Grant Head/Admin ตาม position หรือ proposed_role และไม่เปลี่ยนบัญชีเดิม; การกำหนดสิทธิ์ใช้ขั้นตอนที่ได้รับอนุมัติเดิมแยกต่างหาก. ไม่ต้องรัน Admin Bootstrap ซ้ำสำหรับบัญชีเดิมในงานนี้.

## Local Development Teacher Seed

`teacher:seed` อ่าน private input `backend/src/seeders/data/teachers.seed.local.json` เดิมจำนวน23รายการที่จัดเตรียมแล้วใน Local นี้จากข้อมูลผู้ใช้ ไม่เดา Email หรือข้อมูลสถาบัน. Preview เป็นค่าเริ่มต้น ตรวจ JSON/Teacher Model และ duplicate email ข้าม Student/Teacher/DepartmentStaff/SuperAdmin/Company/Mentor ผ่าน read-only transaction แล้ว rollback; ไม่มี password prompt และไม่แสดงข้อมูลบุคลากร.

รองรับ `first_name_en`/`last_name_en` เดิม (optional เพื่อรองรับ private input รุ่นก่อน) และแปลงเป็นตัวพิมพ์ใหญ่ตาม Teacher Model ก่อนสร้างบัญชีใหม่. Seed note ระบุว่าชื่ออังกฤษเป็นข้อมูลถอดเสียงสำหรับ Development ที่ยังไม่ได้ยืนยันอย่างเป็นทางการ; ไม่เปลี่ยนชื่อไทย/Email/Role/Status/Password/email_verified. บัญชีเดิมยังถูก skip และไม่ถูกแก้ Profile โดย Seeder.

รองรับ position เดิมและกำหนดครบใน private JSON แล้ว โดยไม่เปลี่ยนชื่อไทย/อังกฤษ คำนำหน้า Email Password metadata proposed_role status หรือ email_verified เดิม. Seeder บันทึก position ของบัญชีใหม่เท่านั้น; position/ชื่ออังกฤษของบัญชีเดิมไม่ใช่ identity conflict และจะไม่ถูกแก้ทับ แม้ต่างจาก Seed. สำหรับบัญชีเดิมใช้ personnel-profile-update.sql และคำสั่งส่วน Database ปัจจุบันด้านบน; คำสั่ง Seed แยกไว้เฉพาะติดตั้งใหม่.

Apply ใช้ Development/PG16/public/cwie_system/LocalHost/Port guards เดิม และต้องมี `ready_for_import: true` หลังผู้ใช้ทบทวนข้อมูลเอง; หากเป็นfalse ให้คงPreviewและหยุดApply. Emailยังเป็นdraft/unverified ไม่ถือว่าverifiedจากการนำเข้า. ต้องใช้InteractiveTerminal กรอกและยืนยันรหัสผ่านทดสอบแบบซ่อนผ่านHelperเดิม; ไม่อ่านรหัสผ่านจากJSON/Environment/Arguments ไม่บันทึกรหัสผ่านลงSourceหรือREADME. Legacy password metadata ในJSONคงเดิมตามขอบเขตงานแต่ถูกละเว้น ไม่ใช่credential inputของSeeder. ใช้Teacher Model validation/bcrypt hookเดิม ไม่ลดPolicyของteacher:createหรือAdminGrant.

ตรวจและvalidateทุกบัญชีก่อนINSERT; Applyล็อกActorTablesชั่วคราวเพื่อป้องกันConcurrentCrossActorEmailCollision ใช้Transactionเดียวทั้งหมด. ExistingTeacherที่ข้อมูลตรงกันถูกskipและไม่เปลี่ยนPassword/Role/Profile; EmailหรือIdentityConflictใด ๆ ยกเลิกทั้งชุด. ไม่เพิ่มProgram/Major ไม่ใช้proposed_roleเพื่อGrant ไม่ส่งEmail/สร้างGoogleIdentity/เปิดExternalAuth. การให้Head/Adminเป็นคำสั่งแยกตามPolicyเดิม; AdminGrantต้องเปลี่ยนPasswordให้ผ่านPolicyเดิมก่อน.

Teacher Modelไม่มีemail_verified; draft flagคงอยู่ในprivateJSONเท่านั้น ไม่เพิ่มSchemaหรืออ้างว่าได้บันทึกสถานะยืนยันลงDatabase. Private JSONถูกGitIgnoreและถูกExcludeจากRoot/BackendDockerBuildContext; CLIผ่านComposeใช้LocalBindMountเดิม. Imageที่ไม่มีMountจะไม่มีSeedFileและต้องถูกปฏิเสธ. ใช้เฉพาะเครื่องพัฒนาและข้อมูลที่ได้รับอนุญาต; DraftEmails/รหัสผ่านทดสอบไม่เหมาะกับProduction. Previewเป็นข้อมูลขณะตรวจเท่านั้น ApplyตรวจConflictซ้ำก่อนเขียน. **Tests: NOT RUN — USER-OWNED TESTING.**

### Super Admin Bootstrap หลัง Teacher Seeder

หลัง Teacher Seeder Apply สำเร็จ ผู้ใช้เรียกขั้นตอนนี้แยกเอง; Seeder ไม่ Grant สิทธิ์อัตโนมัติ:

```cmd
docker compose run --rm --no-deps backend npm run admin:bootstrap -- --from-teacher-seed --confirm=cwie_system
```

bootstrapSuperAdmin.js ส่งต่อให้ assignTeacherAdmin.js เดิม. โหมดนี้อ่าน/validate private seed ชุดเดียวกับ Teacher Seeder และต้อง ready_for_import=true; เลือกเฉพาะ Approved Teacher ตาม Policy เดิม แล้วค้นหาบัญชีที่มีอยู่ด้วย Email จากSeed พร้อมตรวจชื่อ/ตำแหน่ง/Department/Active/ไม่ใช่Head. ไม่ hardcode Email และไม่ใช้proposed_roleเป็นหลักฐานสิทธิ์; ถ้าไม่พบบัญชีให้หยุด ไม่สร้างTeacherหรือStandaloneAdminเพื่อทดแทน.

ตรวจตัวตนที่Terminalส่วนตัวแสดง แล้วพิมพ์ `GRANT <Teacher UUID ที่แสดง>` เพื่อยืนยันเฉพาะบัญชีนั้น. กรอกและยืนยันรหัสผ่านใหม่แบบซ่อน: อย่างน้อย14ตัวอักษร ไม่เกิน72 UTF-8 bytes ผ่านPolicyเดิม ไม่มีรูปแบบcommon/repeated/edge-whitespaceและต้องต่างจากรหัสผ่านTeacherปัจจุบัน. ไม่ใส่รหัสผ่านในCMD/JSON/README/Handoff. ระบบเปลี่ยนรหัสผ่านTeacherผ่านModel/bcrypt hookเดิมและสร้างเพียงTeacher-backed membership ด้วยteacher_id/credential_stamp ไม่คัดลอกCredentialsไปบัญชีแยก.

ภายในTransactionตรวจSeedTargetซ้ำพร้อมTeacherRowLock/advisorylockเดิมก่อนเปลี่ยนPassword/Grant; คงsession revocation, audit, preservation checksและunique teacher_id. รันซ้ำเมื่อมีGrantแล้วจะไม่เพิ่มGrantหรือเปลี่ยนPassword/Permissions และไม่เปิดGrantที่inactiveเอง. ไม่ตั้งDepartmentHead; ถ้าบัญชีเป็นHeadอยู่แล้วจะปฏิเสธ. ใช้เฉพาะLocalDevelopment/cwie_systemตามGuardsเดิม; หลังGrantให้Loginใหม่ด้วยบัญชีTeacherเดิม. คำสั่งadmin:bootstrapแบบไม่มีargumentsยังคงเส้นทางApprovedTeacherเดิม. ยังไม่มีRuntimeAcceptanceของBootstrapรอบนี้.

## Local Development Department Staff Seed

`staff:seed` และคำสั่งเดิม `staff:create` ใช้entry `createDepartmentStaff.js` เดียวกัน; ไม่มีargumentsหรือใช้ --preview จะPreviewผ่านread-only transactionแล้วrollback. ข้อมูลบัญชีมาจากprivate JSONเท่านั้น ไม่อ่านDEPARTMENT_STAFF_*หรือpasswordจากenvironment. Local `backend/src/seeders/data/staff.seed.local.json` เดิมมี2รายการพร้อม Email อยู่แล้ว; รอบนี้ Reuse โดยคงข้อมูลเดิมและเพิ่มชื่ออังกฤษ ไม่สร้างบัญชีหรือเดา Email ใหม่.

โครงสร้างด้านล่างใช้สำหรับอ้างอิงเท่านั้น ไม่ต้องสร้างไฟล์จาก template นี้ในงานรอบนี้; ไฟล์จริงเตรียมแล้ว เป็นUTF-8ไม่เกิน1MiB และstaffเป็นarrayหนึ่งรายการขึ้นไป ไม่จำกัดจำนวนตายตัว:

```json
{
  "environment": "development",
  "database": "cwie_system",
  "ready_for_import": false,
  "staff": [
    {
      "first_name": "<approved first name>",
      "last_name": "<approved last name>",
      "first_name_en": "<development transliteration>",
      "last_name_en": "<development transliteration>",
      "position": "<approved profile position>",
      "email": "<approved lowercase email>",
      "department": "<exact existing Teacher.department>",
      "status": "active",
      "email_verified": false,
      "proposed_role": "department_staff"
    }
  ]
}
```

first_name/last_nameยาว1–100, department1–255, email3–254และผ่านModel email validation. ห้ามleading/trailing whitespace/controlcharacters; emailต้องlowercase. position/first_name_en/last_name_en เป็นoptionaltext1–255 เพื่อรองรับ input รุ่นก่อน; ชื่ออังกฤษถูกแปลง uppercase และ validate ตามModelเดิมก่อนสร้างบัญชี. root note/email_patternเป็นoptional descriptive strings โดยemail_patternไม่กำหนดAuthorizationหรือบังคับDomainเอง. Unknownfields/Password/Program/Major/Privilegefieldsถูกปฏิเสธ. statusรองรับactiveเท่านั้นซึ่งmapเป็นis_active=true; email_verified=false/proposed_roleเป็นmetadata ไม่persistเป็นสิทธิ์หรือหลักฐานownership. Staff Modelไม่มีemail_verifiedจึงไม่อ้างว่าได้เก็บverificationflagในDatabase. คำสั่งติดตั้งใหม่และ SQL สำหรับบัญชีเดิมแยกไว้ด้านบน; Staff note ระบุว่าชื่ออังกฤษเป็น Development transliterations ที่ยังไม่ได้ยืนยันอย่างเป็นทางการ.

หลังผู้ใช้reviewinputแล้วจึงตั้งready_for_import=trueก่อนApply. Applyต้องInteractiveTTY รับ/ยืนยันรหัสผ่านทดสอบแบบซ่อนผ่านbootstrapSuperAdmin.hiddenเดิม ไม่ใส่PasswordในJSON/CMD/README/Handoff. Modelเดิมรองรับรหัสผ่านDevelopment9ตัวอักษร; ไม่เปลี่ยนPolicy/Model ใช้bcrypt cost10ผ่านbeforeValidate hook และจำกัดไม่เกิน72 UTF-8 bytes. Previewvalidateเฉพาะseedfieldsโดยไม่มีPasswordHash; ApplyvalidateModelเต็มทุกpendingaccountก่อนINSERT.

ใช้localConnection/preflightเดิม จำกัดNODE_ENV=development, LocalHost/Port5432, PG16/public/cwie_systemและไม่recovery. ตรวจDepartmentแบบexactกับTeacherที่มีอยู่ พร้อมEmailข้ามStudent/Teacher/DepartmentStaff/SuperAdmin/Company/Mentorรวมnormalized_emailของCompany แม้Inactive/Archived. Applyใช้advisorylockและActorTableLocksเรียงลำดับตามTeacherSeeder แล้วตรวจconflictsซ้ำในTransactionเดียว. บัญชีเดิมที่identity/statusตรงกันจะskipโดยไม่เปลี่ยนPassword/Profile/Permissions; position/ชื่ออังกฤษที่ต่างจากSeedยังคงเดิมและใช้ SQL เติมเฉพาะช่องว่าง ส่วน identity/status mismatch/duplicateidentityในDepartment/unknownDepartmentยกเลิกทั้งชุด ไม่reactivateบัญชีเดิม. ไม่สร้างGrant row/Head/Admin; active Staff ใช้สิทธิ์พื้นฐานและ Catalog IT/INE ตามบทบาท ไม่เพิ่มProgram/Major ไม่ส่งEmail/สร้างGoogleIdentity/เปิดExternalAuth.

Private *.local.jsonถูกGitIgnoreและExcludeจากRoot/BackendDockerBuildContextตามrulesเดิม; CLIผ่านLocalComposeใช้bindmount ไม่ฝังJSONลงImage. DraftEmails/รหัสผ่านทดสอบใช้เฉพาะLocalDevelopment. TableLocksอาจblockwritesชั่วคราวหรือtimeout; Previewเป็นข้อมูลขณะตรวจ ไม่ยืนยันผลApply/PasswordPolicy/Concurrency. **Tests: NOT RUN — USER-OWNED TESTING.**

## Normal Startup / Shutdown / Restart

```cmd
docker compose up -d
docker compose restart backend frontend nlp-service
docker compose down
```

ไม่มีคำสั่งใดข้างบน Reset Schema. อย่าเพิ่ม -v, volume prune หรือStartup sync/alter. Named Volumesเก็บ PostgreSQL, pgAdminและPrivate StorageแยกจากSource. บนRestartต้องยังมีข้อมูลเดิมและไฟล์เดิมตามManual Acceptance.

## Database Development และ Existing Database Transition

Models/Associationsเป็นหลักสำหรับcolumns/PK/FK/indexes; Registryเติมเฉพาะnative contractsที่Sequelizeจัดการไม่ได้. แก้Modelsแล้วSourceไม่เปลี่ยนExistingDBอัตโนมัติ: สร้างforward SQLที่reviewแล้ว → ผู้ใช้Apply → db:verify. db:initไม่ใช้alter/forceหรือSeedข้อมูลเอง; Driftให้หยุด ไม่Resetฐานที่มีข้อมูลเพื่อกลบปัญหา.

ExistingDatabaseต้องApply `backend/src/db/sql/fresh-project-finalization.sql` ตามRunbookในmaintenance window: เปลี่ยนaccess-token ownership FKs2ตัวเป็นCASCADEและถอดF05reference-check triggers2ตัว/function1ตัวที่ซ้ำกับnative FKs. SQLมีtarget/preconditions/transaction/locks/preservation fingerprintsภายในDB/postflight โดยไม่ลบหรือแก้บุคลากร/Catalog/Grants. Unknown definitions/dependenciesให้หยุดและrollback ไม่force-drop. SourceลดModel/PKschema comparisonจากAccountDeleteแต่คงlive references/history/storage/auth/CAS checks; db:verifyเป็นจุดตรวจSchemaกลาง.

Direct SQL/pgAdminใช้กับdisposable development recordsที่ไม่มีไฟล์ภายนอก: operational tokensลบตามCompany/Submission; JobWorkModesลบตามJobเดิม. RESTRICTของJobSubmissions/Jobs/Requests/OfficialDocuments/ReviewsและAppend-onlyAudit/Academic/Consent/Activity/Supervision historyยังอยู่. Archive/Cancel/Revokeยังเป็นBusinessLifecycle ไม่ถูกแปลงเป็นHardDelete. ApplicationDeleteยังต้องAuthentication/Authorization/Ownership/Version/Confirmationครั้งเดียวตามoperationและauditเดิม; ไม่ใช้SQLลบบัญชีบุคลากรจริงเพื่อทดสอบ. Direct SQLไม่จัดการphysical uploadsให้—ใช้application lifecycleสำหรับข้อมูลมีไฟล์/หลักฐาน.

## Development Reset — Disposable Targets Only

`db:reset` และ `db:verify-empty` ปฏิเสธcwie_systemโดยตั้งใจ. อนุญาตเฉพาะ `cwie_disposable_<name>` (lowercase/digits/underscore, suffix1–40ตัว), Development/local/PG16/public/nonrecovery และconfirmตรงชื่อฐานหนึ่งครั้ง. ไม่รับpostgres/template databases/ชื่ออื่น ไม่ลบVolume/Database ไม่เปลี่ยนEnvironment file. Public schemaของฐานdisposableต้องเป็นของapplicationนี้เท่านั้น; tablesเก่าหรือเปลี่ยนชื่อยังresetได้. DROPชุดtables/functions/enumsใช้RESTRICT—dependenciesภายนอก/views/extensionsที่ยังไม่รองรับให้fail/rollback ไม่cascadeออกนอกขอบเขต.

หลังผู้ใช้สร้างฐานisolatedตามRunbookแล้ว:

```cmd
docker compose run --rm --no-deps backend npm run db:reset -- --database=cwie_disposable_finalization --confirm=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run db:verify -- --database=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run catalog:seed -- --database=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run catalog:seed -- --database=cwie_disposable_finalization --apply --confirm=cwie_disposable_finalization
```

AccountSeeders/Head/Grant toolsคงtargetcwie_system ไม่เปิดให้สร้างบุคลากรในฐานทดสอบโดยอัตโนมัติ. Resetไม่SeedหรือGrantเอง. Normal restartคงnamed volumes/data; ไม่ใช้down -v/prune/reset.

## Manual Acceptance และขอบเขตหลักฐาน

UserRuntimeก่อนFinalizationผ่านInit/Verify/Accounts/Catalog/Grants/Startup/Loginดังสถานะด้านบน. RuntimeหลังSourceเปลี่ยน, HardDelete, Reset, NLPfunctional, PersistenceและFreshCloneยังPENDING USER RESULTS. ใช้Runbookหลักชุดเดียว; AuditParity/Unicodeเก่าเป็นhistorical evidence ไม่เป็นgate/จำนวนobjectที่ต้องรักษาสำหรับFreshProjectนี้ และไม่แก้database-schema.sqlเพื่อบังคับเท่ากัน. CHECK comparerเดิมยังใช้native PostgreSQLparseเมื่อจำเป็น จึงdb:verifyไม่ใช่strictly read-only; ไม่เพิ่มIndexComparatorใหม่. Broad default/predicate normalizationเดิมยังมีข้อจำกัดและไม่ใช่proof of arbitrary SQL equivalence.

## Troubleshooting

- Missing environment: ตรวจชื่อVariablesใน VS Code; อย่าพิมพ์ docker compose config แบบเต็มหรือส่งSecretลงChat.
- Port conflict: หยุดProjectที่ชนPortตามสิทธิ์ผู้ใช้ ไม่สั่งลบContainer/Volumeของระบบเดิม. localhost และ127.0.0.1ต้องใช้Originให้สอดคล้อง.
- Init/Reset refused: ตรวจNODE_ENV/APP_ENV, Database targetที่อนุญาต, HostpostgresในContainer, Port5432, ConfirmationตรงtargetและDrift; ห้ามลดGuard/เปิดProductionReset.
- db:initซ้ำพบFunction/CHECK Drift: เก็บErrorแบบไม่เปิดSQL/ข้อมูลบัญชีและส่งให้ตรวจSource; ไม่สั่งCREATE OR REPLACE/ResetกลบDrift.
- Backend Healthผ่านไม่ได้: ตรวจServiceStatusและConfiguration; HealthDatabaseConnectionไม่ได้ยืนยันSchemaหรือBusinessWorkflows.
- NLP Healthผ่านแต่Matching503: ตรวจLocalModelFiles/Revision; ไม่มีMockFallback.
- Delete409: เปิดDeletionPlan/History/DependenciesและCASVersionใหม่ ไม่ถอดFKหรือImmutableTriggerเพื่อบังคับลบ.
- Pending file cleanup: คงOwner-scopedTombstone/Retryเดิม ไม่ลบStorageด้วยมือระหว่างTransaction.
- Legacy commandsในเอกสารเก่า: ไม่รัน; CurrentRunbookและModels/RegistryมีอำนาจแทนMigration/FixtureToolsที่ลบแล้ว.

## Security และ Git Publication

ใช้Secretใหม่เฉพาะProject, Root/Postgres credentialsต้องตรงกัน, ไม่เปิดGoogle/Linking flagsเอง. สำรองDatabaseพร้อมPrivateStorageรวมEncryptionKeys; ห้ามเก็บBackup/Uploads/Logs/Private AccountInputsในPublicRepository. JWT Rotationทำให้Session/TeacherAdminCredentialStampsเดิมใช้ไม่ได้ ต้องวางแผนแยก ไม่Rotateอัตโนมัติ.

.gitignore/.dockerignoreป้องกันRuntimeData, .env*, Keys, LocalArchives, AuditEvidenceและLocalHandoff; Lockfilesทั้งBackend/Frontendต้องVersion. Source Templates/Fonts/Licensesที่Runtimeใช้ต้องยังอยู่. Ignoreไม่ลบข้อมูลที่มีอยู่และไม่Untrackสิ่งที่เคยCommit; ผู้ใช้ต้องตรวจStagedFiles/ประวัติก่อนอนุมัติInitialCommit/Push. ดูGitSecurityStepsในRunbook. Codexไม่Commit/Pushและไม่รับรองRepositoryว่าปลอดSecretจากStaticScanเพียงอย่างเดียว.

PublicGitHubต้องตรวจcandidate/staged filesและSecretScannerขององค์กรอีกครั้ง. PrivateSeedทั้งTeacher/Staff/AdminTargetและเอกสารOperatorที่มีข้อมูลบุคลากรถูกignoreและเก็บไว้ในเครื่อง ไม่ส่งเข้าImage; institutional FAQ contactเดิมคงไว้โดยไม่เปลี่ยนNLPalgorithm. LocalGitยังไม่มีcommit แต่remote mainมีhistoryแล้ว—ห้ามforce pushหรือสร้างประวัติใหม่ทับ ให้ใช้clean cloneจากremoteเป็นฐานreview/integrateตามRunbook แล้วผู้ใช้commit/fresh-clone acceptance/pushเอง. Ignoreไม่ย้อนหลังลบsecretsจากhistory; หากพบให้rotateและจัดการhistoryในงานที่อนุมัติแยก.

Composeนี้ยังเป็นDevelopment configuration (source bind mounts/dev servers, fixed local ports). ไม่อ้างProduction-ready: SuperAdminproduction/MFA, deployment hardening, backups/retention, secret/history review และNLPfunctional acceptanceต้องยืนยันแยก.
