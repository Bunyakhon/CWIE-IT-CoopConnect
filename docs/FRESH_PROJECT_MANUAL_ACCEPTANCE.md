# CWIE-IT-CoopConnect — Fresh Project Manual Acceptance (Windows CMD)

13 ธันวาคม 2026 · Asia/Bangkok · **PREPARED / NOT EXECUTED BY CODEX**

รันจากProject Rootทีละคำสั่งในWindows CMD. เมื่อExitCodeไม่เป็น0ให้หยุด ตรวจsafe errorก่อนทำขั้นต่อไป ยกเว้นexpected guard/RESTRICT rejectionที่ระบุชัด. ไม่ใช้ฐาน/Volumes/Repoเก่า ไม่ส่งcredentials,บุคลากร,JWT,hashesหรือraw logsเข้าChat. SQL blocksรันเฉพาะpsql/pgAdminบนtargetที่ระบุ ไม่วางSQLลงCMDโดยตรง.

ผู้ใช้ยืนยันก่อนFinalization: Build/PG/Init/Verify/InitIdempotency, Teachers23/Staff2, SuperAdmin/Head/RBAC4บทบาท, Catalog2Programs/10Courses/4Grants+SeedIdempotency, Backend/FrontendStartup/NLPHealthผ่าน. เป็นผลก่อนSourceใหม่ ไม่ใช่ผลHardDelete/Transition/Reset/NLPfunctional/Persistence/FreshClone. Countsเป็นbaseline ไม่ใช่ข้อกำหนดSchema. HistoricalParity/Unicodeเอกสารเก่าเก็บเป็นหลักฐาน ไม่ใช่ขั้นตอนFreshProjectปัจจุบัน.

## A. Existing Database Transition — รักษา cwie_system

ก่อนเริ่มให้ผู้ใช้สำรองDB+private storageตามวิธีที่อนุมัติเอง เก็บนอกGitและImage; รอบนี้ไม่มีreset/seedบัญชีใหม่. ตรวจtargetและcountsแบบread-only:

```cmd
git status --short
docker compose config --quiet
docker compose exec -T postgres psql -X -U postgres -d cwie_system -v ON_ERROR_STOP=1 -c "BEGIN READ ONLY; SELECT current_database(),current_schema(),current_setting('server_version_num'); SELECT (SELECT count(*) FROM public.teachers) teachers,(SELECT count(*) FROM public.department_staffs) staff,(SELECT count(*) FROM public.coop_prerequisite_catalog_programs) programs,(SELECT count(*) FROM public.coop_prerequisite_catalog_courses) courses,(SELECT count(*) FROM public.coop_prerequisite_catalog_grants) grants; ROLLBACK;"
```

Targetต้องเป็นlocal PG16/public/cwie_system; baselineล่าสุดคาด23/2/2/10/4 แต่หากมีการทำงานใหม่ให้เก็บactual baselineแทน ไม่แก้ข้อมูลให้ตรงcounts. หยุดBackendเพื่อลดconcurrent writesในmaintenance windowแล้วApplySQLครั้งเดียว:

```cmd
docker compose stop backend
docker compose exec -T postgres psql -X -U postgres -d cwie_system -v confirm=cwie_system -f - < backend\src\db\sql\fresh-project-finalization.sql
echo ExitCode=%ERRORLEVEL%
docker compose run --rm --no-deps backend npm run db:verify
echo ExitCode=%ERRORLEVEL%
```

เมื่อSQL/Verifyfailให้หยุดBackendไว้ ไม่Reset/force replace. เก็บsafe error/exitcodeและตรวจtransition outcomeก่อนretry. SQLมีBEGIN/COMMIT/locks/target checks, ยอมเฉพาะknown prior F05guard body+trigger contract, validated/simple/nondeferrable token FKs ON UPDATE CASCADE/ON DELETE RESTRICTหรือCASCADE; unknown drift/dependenciesให้fail. เปลี่ยนON DELETE CASCADEเฉพาะcompany_access_tokens.company_idและjob_submission_id; ลบf05_company_delete_guard/f05_job_delete_guard/f05_resource_delete_guardที่ซ้ำกับFK. ไม่ลบ/แก้rows ไม่มีGrant. FingerprintsของTeacher/Staff/SuperAdmin/Catalog/GrantsคำนวณและเทียบภายในDBโดยไม่พิมพ์ข้อมูล/ค่าhash; postflightแสดงcounts+FKactions+guard_removed. Reruntransitionได้เมื่อcontractตรง. Permission/lock timeout/transport errorไม่ใช่หลักฐานว่าCOMMITหรือROLLBACKสำเร็จ ต้องตรวจจริง.

ตรวจcounts/record identity/authorizationเดิมยังอยู่แบบprivate. เมื่อผ่านจึงกลับไปApplicationAcceptanceด้านล่าง. Sourceเปลี่ยนไม่ทำให้ExistingDBเปลี่ยนอัตโนมัติ; db:initไม่alter/forceหรือลบold objectsให้เอง.

### A.1 Staff workspace actor expansion — Existing database only

นโยบายใหม่ให้ Staff active มีสิทธิ์พื้นฐาน/Catalog IT/INE อัตโนมัติ และ Super Admin ใช้งาน Staff workspace ด้วยตัวตนเดิม. ก่อนใช้ Source ใหม่นี้กับฐานเดิมให้ผู้ใช้สำรองข้อมูล/หยุด Backend แล้ว Apply forward SQL **ครั้งเดียว**. SQL ไม่เปลี่ยนบุคลากร/รหัสผ่าน/grant rows และไม่ลบประวัติ; เพิ่ม typed Admin FKs 6 ช่องใน 5 ตาราง, actor XOR checks และรองรับเฉพาะ Admin cancellation ในสถานะ Staff ที่ยกเลิกได้เดิม. Approval Teacher/Head และ CHECK ของ transition เดิมยังอยู่; มี immutable creator trigger ที่ใช้ฟังก์ชันเดิม ไม่ปิด Trigger/FK.

```cmd
docker compose stop backend
docker compose exec -T postgres psql -X -U postgres -d cwie_system -v ON_ERROR_STOP=1 -v confirm=cwie_system < backend\src\db\sql\staff-workspace-actors.sql
docker compose build backend frontend
docker compose run --rm --no-deps backend npm run db:verify
docker compose up -d --no-deps backend frontend
```

รันทีละคำสั่งและหยุดเมื่อ exit code ไม่เป็น 0. SQL จำกัด cwie_system/confirmation/PG16/public/nonrecovery/local Unix socket, transaction + advisory/table locks, ยอมเฉพาะ known previous review CHECK definitions; unknown representation/drift/partial expansion ให้หยุดและ review ไม่ตัด preflight/ใช้ Reset. เมื่อ schema เคยขยายแล้ว SQL จะ refuse เพื่อไม่ทับ object เดิม; ตรวจผล commit/verify ก่อน retry. Fresh db:init จาก Source ใหม่นี้สร้าง contract ครบเอง ไม่รัน A.1 ซ้ำ. การอัปเดตนี้ยังไม่ถูก execute/parse ผ่าน PostgreSQL โดย Codex. หลังเริ่มระบบให้ reload/login ด้วยบัญชีเดิมและตรวจ D.3; ไม่ต้อง Reseed/Grant.

## B. Fresh Schema / Seed — Database ใหม่เท่านั้น

FreshCloneต้องใช้reviewed commitที่มีSourceครบ และไม่มีComposeProjectชุดอื่นใช้fixed names/portsนี้พร้อมกัน. ผู้ใช้จัดRoot/backend/frontend .envตามREADMEด้วยตนเอง ไม่Copysecretจากระบบเก่า ไม่สร้าง.env.example; APP_ENV=development. LocalNLPweightsจัดเตรียมเองภายใต้ignored data/models พร้อมrevision/checksum; FAQ sourceอยู่ในGit. ไม่มีWeightsให้บันทึกMatchingBlocked ไม่สร้างMockผล.

```cmd
docker compose config --quiet
docker compose build
docker compose up -d --wait postgres nlp-service
docker compose run --rm --no-deps backend npm run db:init -- --confirm=cwie_system
docker compose run --rm --no-deps backend npm run db:verify
docker compose run --rm --no-deps backend npm run db:init -- --confirm=cwie_system
```

db:initใช้Models/Associations/Registry, ไม่Seed/Resetอัตโนมัติ ไม่มีlegacy baseline count gate. Initซ้ำไม่Replacefunctionที่drift. db:verifyrollbackและอาจใช้TEMPDDLสำหรับCHECK parsing จึงไม่ใช่strictly read-only. มีcomparerกลางเดิมชุดเดียว ไม่เหลือLegacyCatalogInstaller/IndexComparatorCLI. ตัวเลขobjectอาจเปลี่ยนตามSource; ตรวจcontractไม่ใช่FullParityกับSQLเก่า.

```cmd
docker compose run --rm --no-deps backend npm run catalog:seed
echo ExitCode=%ERRORLEVEL%
docker compose run --rm --no-deps backend npm run catalog:seed -- --apply --confirm=cwie_system
echo ExitCode=%ERRORLEVEL%
docker compose run --rm --no-deps backend npm run catalog:seed -- --apply --confirm=cwie_system
```

Fresh catalogคาด2Programs/10Courses/0Grants, IT5/INE5, revision/version1, active=true, order0–4,UUIDใหม่; criteria_set_id/minimum_grade/archived_at/updated_by=NULL. ชื่อไทย/อังกฤษตรงCATALOG, Englishที่ไม่มี=NULL. Reruncreated0/preserved2. Program rowเป็นmarker: ต่อไปstaffเพิ่ม/แก้/ยกเลิก/ลบรายวิชาได้ ไม่บังคับcount5กับข้อมูลที่มีอยู่ ไม่overwrite/reactivate/re-add/Grant. Orphan/duplicate/invalid statesให้manualreviewก่อนINSERTทั้งbatch. PreviewREAD ONLY/REPEATABLE READ; Applymanaged transaction/advisorylock624061106/table locksแล้วตรวจใหม่. ไม่มีSchemaDDL/ComparatorในSeeder.

เมื่อมีprivate personnel inputที่อนุมัติจริงตามREADMEจึงใช้:

```cmd
docker compose run --rm --no-deps backend npm run teacher:seed
docker compose run --rm --no-deps backend npm run teacher:seed -- --apply --confirm=cwie_system
docker compose run --rm --no-deps backend npm run staff:seed
docker compose run --rm --no-deps backend npm run staff:seed -- --apply --confirm=cwie_system
```

Applyต้องready_for_import=trueและHiddenInteractivePasswordตามPolicyเดิม; ตรวจPreviewก่อนทุกApply. ไม่สร้างroster/passwordตัวอย่างและไม่Grantบทบาทจากseedmetadata. ApprovedAdminIdentityอยู่ในprivate admin-target.local.json (first_name/last_name/academic_titleเท่านั้น) แยกจากTeacherSeed ไม่อนุมานproposed_role. Localไฟล์ที่คัดลอกค่าapprovedเดิมต้องเก็บไว้; FreshCloneOperatorจัดเตรียมด้วยตนเอง. ขาด/invalidจะfailclosedเฉพาะAdminBootstrap. Teacher-backed architecture, strong password rotation/hidden input/explicit confirmation/idempotencyเดิมคงอยู่:

```cmd
docker compose run --rm --no-deps backend npm run admin:bootstrap -- --from-teacher-seed --confirm=cwie_system
```

Head ยังต้องอนุมัติแยกและใช้ Teacher identity เดิม ไม่กำหนด Super Admin เป็น Head:

```cmd
set /p "CWIE_HEAD_ID=Approved existing Teacher UUID for Head: "
docker compose run --rm --no-deps backend node src/seeders/setDepartmentHead.js grant %CWIE_HEAD_ID%
set "CWIE_HEAD_ID="
```

Staff ที่ active และผ่าน suspension/session guards ได้สิทธิ์พื้นฐานกับ Catalog IT/INE จาก resolver กลางอัตโนมัติ ไม่รัน F05/Catalog grant tools สำหรับบัญชีปัจจุบันหรือบัญชีใหม่. Grant tables/rows เก่าคงเดิมเพื่อประวัติ ไม่เป็นเงื่อนไขของสิทธิ์พื้นฐาน. ถ้าไม่มี Program Master ให้ใช้ catalog:seed ตามขั้นก่อนหน้า ไม่ใช้ Grant ซ่อมข้อมูล.

## C. Isolated Fresh Database และ Development Reset

ฐาน `cwie_disposable_finalization` เป็นapplication-owned disposable targetที่ผู้ใช้อนุมัติสำหรับAcceptanceนี้เท่านั้น อยู่clusterเดิมแต่ไม่มีบุคลากรและไม่ใช่cwie_system. ถ้ามีชื่อนี้อยู่แล้วให้หยุดตรวจเจ้าของ/ข้อมูลก่อน ไม่DROPเพื่อให้CREATEผ่าน. ไม่เปิดแอปให้ต่อฐานนี้พร้อมฐานหลัก และไม่Seedบุคลากร/Grantsเอง:

```cmd
docker compose exec -T postgres psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE cwie_disposable_finalization OWNER postgres;"
docker compose run --rm --no-deps backend npm run db:init -- --database=cwie_disposable_finalization --confirm=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run db:verify -- --database=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run catalog:seed -- --database=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run catalog:seed -- --database=cwie_disposable_finalization --apply --confirm=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run db:init -- --database=cwie_disposable_finalization --confirm=cwie_disposable_finalization
```

ตรวจfresh contract/Seed2Programs10Coursesและreruncreated0. จากนั้นเฉพาะฐานdisposableนี้:

```cmd
docker compose run --rm --no-deps backend npm run db:reset -- --database=cwie_disposable_finalization --confirm=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run db:verify -- --database=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run db:verify-empty -- --database=cwie_disposable_finalization --confirm=cwie_disposable_finalization
docker compose run --rm --no-deps backend npm run catalog:seed -- --database=cwie_disposable_finalization --apply --confirm=cwie_disposable_finalization
```

Resetสร้างSchemaใหม่แต่ไม่มีSeeds; verify-emptyเป็นDROP/CREATEแล้วrollback ไม่read-only. Confirmครั้งเดียวตรงtarget; reset/verify-emptyปฏิเสธcwie_system, postgres/template*/ชื่ออื่น/NODE_ENVproduction/remoteHost/wrongport/PGอื่น. การทดสอบnegativeguardให้ใช้disposableชื่อเดิมกับconfirmผิด เช่น --confirm=cwie_system ต้องrefuseก่อนDDL (expected nonzero). ไม่ให้คำสั่งresetฐานปัจจุบันเพื่อทดสอบguard. Resetรวมtableเก่าที่เปลี่ยน/ลบModel, native trigger functionsและenumsในpublicของdisposable; RESTRICTรักษาexternal dependencies/extension-owned objects/viewsที่ยังไม่รองรับให้fail/rollback ไม่CASCADEออกนอกscope. ไม่DROP DATABASE/Volume/other schema. เทียบcounts/identitiesของcwie_systemก่อน/หลังต้องคงเดิม. เก็บฐานdisposableไว้จนตรวจผลเสร็จ การcleanupเป็นคำสั่งผู้ใช้แยก ไม่down -v.

## D. Hard Delete — Disposable Records Only

### D.1 Company-owned management token

SQLตัวอย่างนี้ผู้ใช้รันทีละstatementในinteractivepsqlบนฐานdisposableจากCเท่านั้น:

```cmd
docker compose exec -it postgres psql -X -U postgres -d cwie_disposable_finalization
```

```sql
SELECT current_database(),current_schema();
BEGIN;
INSERT INTO public.companies
  (id,name,normalized_name,email,normalized_email,phone,address_no,subdistrict,district,province,created_at,updated_at)
VALUES (gen_random_uuid(),'CWIE DISPOSABLE FINALIZATION','cwie disposable finalization',
  'disposable@example.invalid','disposable@example.invalid','0000000','0','DISPOSABLE','DISPOSABLE','DISPOSABLE',now(),now())
RETURNING id AS cwie_company \gset
INSERT INTO public.company_access_tokens
  (id,company_id,purpose,token_hash,expires_at,created_at,updated_at)
VALUES (gen_random_uuid(),:'cwie_company','management_access',encode(sha256(gen_random_uuid()::text::bytea),'hex'),now()+interval '10 minutes',now(),now());
DELETE FROM public.companies WHERE id=:'cwie_company';
SELECT count(*) AS orphan_tokens FROM public.company_access_tokens WHERE company_id=:'cwie_company';
ROLLBACK;
```

DELETEต้องสำเร็จและorphan_tokens=0; ROLLBACKทำให้fixtureไม่คงอยู่. หากsyntheticemailซ้ำในฐานนี้ ให้หยุดตรวจfixtureเดิม ไม่ลบข้อมูลอื่นหรือเปลี่ยนtarget. ไม่ส่งemail/เปิดauthจากการINSERTนี้.

### D.2 Submission references และ token lifecycle

Necessary RESTRICTและsubmission-owned token CASCADE: เริ่มfixtureชุดใหม่ในpsql sessionเดิมบนdisposable target:

```sql
BEGIN;
INSERT INTO public.companies
  (id,name,normalized_name,email,normalized_email,phone,address_no,subdistrict,district,province,created_at,updated_at)
VALUES (gen_random_uuid(),'CWIE DISPOSABLE FINALIZATION','cwie disposable finalization',
  'disposable@example.invalid','disposable@example.invalid','0000000','0','DISPOSABLE','DISPOSABLE','DISPOSABLE',now(),now())
RETURNING id AS cwie_company \gset
INSERT INTO public.job_submissions
  (id,company_id,submitted_email,normalized_submitted_email,verification_status,submitted_at,created_at,updated_at)
VALUES (gen_random_uuid(),:'cwie_company','disposable@example.invalid','disposable@example.invalid','pending_email_verification',now(),now(),now())
RETURNING id AS cwie_submission \gset
INSERT INTO public.company_access_tokens
  (id,company_id,job_submission_id,purpose,token_hash,expires_at,created_at,updated_at)
VALUES (gen_random_uuid(),:'cwie_company',:'cwie_submission','email_verification',encode(sha256(gen_random_uuid()::text::bytea),'hex'),now()+interval '10 minutes',now(),now());
SAVEPOINT expected_restrict;
DELETE FROM public.companies WHERE id=:'cwie_company';
```

DELETECompanyต้องได้23503เพราะยังมีJobSubmission (expected errorในinteractive sessionนี้เท่านั้น). ถ้าลบผ่านให้ROLLBACKและหยุดรายงานunexpected deletion. เมื่อถูกRESTRICTแล้วจึง:

```sql
ROLLBACK TO SAVEPOINT expected_restrict;
DELETE FROM public.job_submissions WHERE id=:'cwie_submission';
SELECT count(*) AS orphan_tokens FROM public.company_access_tokens WHERE job_submission_id=:'cwie_submission';
DELETE FROM public.companies WHERE id=:'cwie_company';
ROLLBACK;
\q
```

orphan_tokensต้อง0. ไม่มีSET NULLใหม่ในงานนี้ จึงไม่มีchanged-SET-NULLcase. ExistingJobWorkModesCASCADE/RESTRICTของRequests/OfficialDocuments/Reviews/append-onlyAcademic/Consent/Activity/Internship/Supervision/Auditsยังอยู่ ไม่ปิดTrigger/FKหรือใช้session_replication_role.

ApplicationAcceptanceใช้เฉพาะCompany/Job draftทดลองที่ผู้ใช้สร้างผ่านUIด้วยสิทธิ์เดิม (ไม่มีไฟล์/ประวัติ/CoopRequests). ตรวจDeletionPlan→confirmationครั้งเดียว→HardDelete→refresh; work modes/tokensลูกหายและauditยังอยู่. Historical/published/reviewed/request-backed recordsต้องarchiveหรือrefuseตามpolicyเดิม ไม่ถูกเปลี่ยนเป็นHardDelete. ทดสอบ409staleversion, unauthorized/ownership rejectionและข้อมูลมีไฟล์ต้องไม่ถูกลบโดยพลการ. AccountDeleteยังต้องสถานะ/Head/Admin governance/retained refs/non-FK history/storage/session guards; ห้ามใช้25บัญชีจริงทดสอบลบ. Staff baseline มาจากบทบาทหลังตรวจ active/session; ถ้าถูกปฏิเสธให้ตรวจ account/schema guards ไม่ Grant เพิ่มเพื่อแก้ปัญหา. DirectSQLไม่ลบphysicaluploadsให้เอง.

### D.3 Staff baseline และ Super Admin workspace

เปิด Source/Schema รุ่นใหม่นี้ตาม A.1 ก่อนตรวจ. Staff ทุกบัญชี active ใช้ companies.delete, job-postings.delete, job-postings.withdraw และ Catalog IT/INE ได้โดยไม่ Grant รายบุคคล. ทดสอบด้วยบัญชีเดิม ไม่ Reset/Reseed/เพิ่มสิทธิ์เพื่อให้ผ่าน. Super Admin ใช้เมนูพื้นที่เจ้าหน้าที่ด้วยบัญชีเดิม; actor ในเอกสาร/ผลตอบกลับ/ประวัติ/กิจกรรมเป็น Admin จริง และ Staff FK ต้องเป็น NULL ในเหตุการณ์ของ Admin. Staff ปกติต้องเข้า `/api/admin` ไม่ได้ และถูกปฏิเสธเมื่อ suspended/session revoked แม้ native status ยัง active.

ตรวจทุกหน้า/กลุ่ม API: Overview/คำร้องและยกเลิก/เอกสารและผลตอบกลับ/อาจารย์และรูป/Catalog legacy+annual criteria/ผล C04 อ่านอย่างเดียว/F05+ประกาศ+moderation/CO-09/กิจกรรมและกลุ่ม/เอกสารยินยอมอ่านอย่างเดียว. Teacher directory คง department/protected-account policy; บัญชี Admin ที่ไม่มี department ใช้ส่วนกลาง ไม่เลือก department แทนเอง. Profile/password/image/Google linking ส่วนบุคคลใช้ตัวตนเดิม; Admin Approval Write แทน Teacher/Head ยังปิดตาม activation guard.

ตรวจ UI ด้วยตนเองที่ 1280/390/320 px: summary ไอคอนเดียว, Modal/Dropdown เดิมไม่ล้นจอและใช้ keyboard ได้, เมนูลบ/ถอนสีแดง, confirmation เดียวพร้อมเหตุผล/loading ป้องกันกดซ้ำ, สำเร็จ refresh รายการ/summary. Draft ไม่มีประวัติใช้ Hard Delete service เดิม; published/มีประวัติใช้ withdraw/archive ตาม deletion plan. ตรวจ 409 stale version, logout/cross-tab/expiry และ error ภาษาไทย ไม่แสดง raw permission key/SQL error. ยังไม่มีผล Runtime ของ Source รอบนี้.

## E. Application และ NLP Functional Acceptance

เมื่อTransition/Verifyผ่านแล้ว:

```cmd
docker compose up -d backend frontend pgadmin
docker compose ps
curl -fsS http://localhost:5000/health/db
curl -fsS http://localhost:5173/login.html
curl -fsS http://localhost:8000/health
chcp 65001 >nul
curl -fsS -X POST http://localhost:8000/api/v1/chat -H "Content-Type: application/json" --data-raw "{\"message\":\"สมัครสหกิจศึกษาอย่างไร\"}"
curl -fsS -X POST http://localhost:8000/api/v1/resume-match -H "Content-Type: application/json" --data-raw "{\"resume_text\":\"SQL database programming\",\"job_postings\":[{\"id\":\"disposable-job\",\"company_name\":\"DISPOSABLE\",\"position\":\"Database developer\",\"description\":\"SQL database programming\"}],\"top_k\":1}"
```

Response200/healthไม่แทนfunctional acceptance: ตรวจreply/intentและmatchingจริงตามassets ไม่มีCV/PIIจริงในpayload, missing/unavailable modelให้recordblocked/degradedตามresponseไม่ปลอมPASS. ไม่เปลี่ยนNLPalgorithm/weightsเพื่อให้ผ่าน. ตรวจLoginSuperAdmin/Head/Teacher/Staffด้วยบัญชีเดิมโดยเก็บcredentialsนอกChat; Unified endpoint/ไม่มีRoleSelector, Googledisabledไม่เรียกProvider, 1280/390/320px, JWTexpiry/RememberMe/logout/cross-tab/session revocation/liveRBACเดิม. ตรวจCatalogเพิ่ม/แก้/ยกเลิก/ลบตามสิทธิ์แล้วrerunSeederต้องไม่คืนtemplateหรือเปลี่ยนrevisions/สถานะ/Grants. การทำcaseลบใช้ข้อมูลทดลองเท่านั้น.

## F. Restart Persistence

ผู้ใช้เก็บcountsและrecord identity/private-file evidenceก่อน/หลังเอง ไม่ส่งบุคลากร/hashเข้าChat. Read-onlycountsตัวอย่าง:

```cmd
docker compose exec -T postgres psql -X -U postgres -d cwie_system -c "BEGIN READ ONLY; SELECT (SELECT count(*) FROM public.teachers) teachers,(SELECT count(*) FROM public.department_staffs) staff,(SELECT count(*) FROM public.coop_prerequisite_catalog_programs) programs,(SELECT count(*) FROM public.coop_prerequisite_catalog_courses) courses,(SELECT count(*) FROM public.coop_prerequisite_catalog_grants) grants; ROLLBACK;"
docker compose restart backend frontend nlp-service
docker compose ps
docker compose exec -T postgres psql -X -U postgres -d cwie_system -c "BEGIN READ ONLY; SELECT (SELECT count(*) FROM public.teachers) teachers,(SELECT count(*) FROM public.department_staffs) staff,(SELECT count(*) FROM public.coop_prerequisite_catalog_programs) programs,(SELECT count(*) FROM public.coop_prerequisite_catalog_courses) courses,(SELECT count(*) FROM public.coop_prerequisite_catalog_grants) grants; ROLLBACK;"
```

ต้องไม่มีข้อมูลหายเพราะrestart; countsอย่างเดียวไม่พิสูจน์same-record preservation ให้ตรวจidentity/login/catalog/privatefilesเดิมด้วย. ไม่รันInit/Reset/Seedระหว่างcaseนี้ ไม่down -v/prune. Named volumes postgres_data/pgadmin_data/cwie_storageและsourcebindmountsคงเดิม. Composeยังเป็นDevelopmentไม่ใช่Production deployment.

## G. GitHub Readiness / Commit / Fresh Clone / Push — User Only

StaticตรวจพบLocalไม่มีHEAD/ไม่มีtracked files; remote mainมีhistoryที่c6d31319360ab4d3fd3418cdc88da32add2dfa0eและcommitล่าสุดเปลี่ยนREADME. ห้ามinitial-pushทับremoteหรือใช้force. ตรวจอีกครั้งก่อนintegrate:

```cmd
git status --short
git diff --check
git remote -v
git ls-remote --heads origin
git status --short --ignored
git check-ignore backend/.env frontend/.env .env backend/src/seeders/data/teachers.seed.local.json backend/src/seeders/data/staff.seed.local.json backend/src/seeders/data/admin-target.local.json HANDOFF_fitm-intern.md
git ls-files --cached --others --exclude-standard
```

ไม่ส่งfullfilelist/privatepaths/logsโดยไม่redact. Ignoreต้องครอบprivate seed/approved target/operator account sheets/local PII acceptance records/uploads/dumps/keys/weights; source locks/fonts/templates/FAQต้องอยู่. ไม่พบtoken-patternไม่ได้พิสูจน์ไม่มีsecretทั้งหมด ให้ผู้ใช้ตรวจcandidate contents+องค์กรSecretScanner/ประวัติอีกครั้ง ถ้าพบcredentialเคยcommitต้องrotateและจัดการhistoryในงานที่อนุมัติแยก. ไม่rewritehistoryเอง.

สำหรับunbornLocalนี้ ใช้clean cloneเป็นฐานintegrationโดยไม่ย้าย/ทับworkspaceเดิม:

```cmd
set "CWIE_PUBLISH_REVIEW=%TEMP%\cwie-publish-review-%RANDOM%-%RANDOM%"
git clone https://github.com/Bunyakhon/CWIE-IT-CoopConnect.git "%CWIE_PUBLISH_REVIEW%"
```

ผู้ใช้review/copyเฉพาะpublic sourceที่อนุมัติลงcloneนี้ด้วยVSCode (นำ.gitignoreใหม่ไปก่อน; ไม่copy.git/.env/privateinputs/storage/weights/logs). Local private recordsต้นฉบับคงอยู่. Stageเฉพาะไฟล์ที่reviewแล้วผ่านUI ไม่ใช้git addทั้งworkspace. จากfolderreviewหลังผู้ใช้เลือกstage:

```cmd
git diff --cached --check
git diff --cached --stat
git diff --cached --name-only
git log -5 --oneline
```

ผู้ใช้commitเฉพาะเมื่อPII/secrets/manualacceptanceที่กำหนดผ่านแล้ว จากนั้นทดสอบFreshCloneของcommitนี้ก่อนPush:

```cmd
git commit -m "Finalize CWIE fresh development workflow"
set "CWIE_FRESH_CLONE=%TEMP%\cwie-fresh-acceptance-%RANDOM%-%RANDOM%"
git clone --no-hardlinks . "%CWIE_FRESH_CLONE%"
```

FreshCloneต้องมีSource/locks/FAQ/templatesครบแต่ไม่มี.env/privateinputs/uploads/weights; Operatorจัดเตรียมinputเอง. Fixedcontainer names/portsห้ามเปิดอีกComposeชุดชนฐานปัจจุบัน ให้ใช้isolatedDBจากCผ่านComposeเดิมหรือเครื่องแยก. ทำB–Fตามscopeที่อนุมัติและเก็บผลจริงก่อนผู้ใช้Push. สุดท้ายจากreviewcloneที่commitแล้ว:

```cmd
git ls-remote --heads origin
git push origin main
```

ถ้าremoteเปลี่ยนหรือPushถูกปฏิเสธให้หยุดreviewintegration ไม่force/reset/clean. Codexไม่ได้stage/commit/pushหรือexecuteAcceptanceใด ๆ. Source/staticครบไม่แปลว่าProduction-ready; production admin/MFA/deployment hardening/backup/retention/secret-history reviewยังต้องพิจารณาแยก.

Tests: NOT RUN — USER-OWNED TESTING
Docker: NOT RUN BY CODEX
Database changes: NOT EXECUTED BY CODEX
Git commit/push: NOT PERFORMED
