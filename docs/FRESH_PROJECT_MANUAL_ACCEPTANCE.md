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

### A.2 C04 Active/Inactive — Existing database only

ผลผู้ใช้ 13 ธันวาคม 2026: SQL ส่วนนี้ COMMIT/ExitCode=0 แล้ว ไม่รันซ้ำ. ผลการแก้เพิ่มเติมเรื่องลำดับและสีปุ่มอยู่ใน A.4; ขั้นตอนด้านล่างเป็นข้อมูล activation เดิม.

13 ธันวาคม 2026 · เตรียม Source/SQL เท่านั้น — **Tests: NOT RUN — USER-OWNED TESTING**. ข้อตกลงรอบนี้ยกเลิก Archive เฉพาะชุดเกณฑ์/รายวิชา C04; lifecycle โมดูลอื่นและ C04/T16/H06 approval ไม่เปลี่ยน.

ผู้ใช้สำรองฐานข้อมูลตามวิธีเดิมก่อน และใช้ source นี้กับ local PostgreSQL16/public/cwie_system เท่านั้น. ไม่ใช้ Reset/Seed/Grant ใหม่. SQL ตรวจ target/confirmation/local Unix socket และ known previous CHECK จาก reference export; unknown drift, custom Catalog trigger, snapshot/FK guard ขาด หรือเคย transition แล้วจะปฏิเสธและ rollback. ห้ามตัด guard เพื่อให้ผ่าน. A.1 เป็น prerequisite แยกเฉพาะฐานที่ยังไม่รองรับ Staff/Admin workspace เดิม.

รันจาก Project Root ใน **Windows CMD** ทีละคำสั่ง หยุดเมื่อ ExitCode ไม่เป็น 0:

```cmd
docker compose stop backend
docker compose exec -T postgres psql -X -U postgres -d cwie_system -v ON_ERROR_STOP=1 -v confirm=cwie_system -f - < backend\src\db\sql\c04-active-inactive.sql
echo ExitCode=%ERRORLEVEL%
```

เมื่อ SQL สำเร็จจึงใช้ Backend/Frontend Source ใหม่นี้ตามวิธีเริ่มระบบเดิม. ถ้าใช้ images ที่ยังเป็น Source เก่า ให้ผู้ใช้ build/start เอง:

```cmd
docker compose build backend frontend
docker compose up -d --no-deps backend frontend
```

SQL เป็น one-time forward transition ไม่ใช่ read-only: เปลี่ยนเฉพาะรายการ archived เดิมให้ is_active=false/archived_at=NULL, เพิ่ม course version และ set revision ของรายการที่ได้รับผลกระทบเพื่อกันร่างเก่า. คง UUID/รหัส/ชื่อ/เกรด/ความสัมพันธ์และสถานะของรายการอื่น ไม่เพิ่มบัญชีหรือ audit actor จำลอง. แทน CHECK เดิม 2 ตัวให้ archived_at ต้อง NULL; คงคอลัมน์ compatibility, indexes, FKs และ student snapshot/history triggers เดิมทั้งหมด. ไม่เพิ่ม persistent trigger/table/constraint ใหม่ และไม่ใช้ CASCADE. Temporary before-images/fingerprints ตรวจ row preservation และ student/request/academic/review/audit เดิมภายใน transaction โดยไม่แสดงข้อมูลส่วนตัว. Fresh schema จาก Source ใหม่นี้มี CHECK ใหม่อยู่แล้ว จึงไม่รัน SQL A.2 ซ้ำ. SQL ยังไม่ได้ parse/execute ผ่าน PostgreSQL โดย Codex.

Manual Acceptance (ทำทั้ง IT และ INE ด้วย Staff และ Super Admin ผ่าน Staff Workspace):

1. รายการที่เคย Archive แสดง Inactive และแก้ไข/เปิดกลับได้เมื่อผ่านเงื่อนไข; ไม่มีปุ่มหรือตัวกรอง Archive. ประวัติ Archive เดิมยังอ่านได้ใน History.
2. เพิ่มชุด/วิชา แก้รหัส ชื่อ เกรดขั้นต่ำ เปิด/ปิด แล้วโหลดข้อมูลใหม่. ลอง duplicate code, revision เก่า และกดซ้ำระหว่างรอ; ต้องแสดงข้อความไทยและไม่บันทึกซ้ำ.
3. ลบวิชาที่ยังไม่ถูกใช้ ทั้ง Active/Inactive; ยืนยันเพียงครั้งเดียว ไม่มีพิมพ์ข้อความ และตรวจว่า row หายจริง/count/table refresh. ถ้าลบ/ปิดวิชาแล้วชุด Active จะไม่สมบูรณ์ ต้องปฏิเสธ/rollback และให้ปิดชุดก่อน.
4. ลบชุดที่ไม่ถูกอ้างอิงทั้ง Active/Inactive พร้อมวิชา; ต้องไม่มี orphan. ดูปุ่มประวัติหลักสูตรแม้ลบชุดสุดท้ายแล้ว และดูประวัติวิชาที่ลบจากชุดที่ยังอยู่.
5. ยื่นคำร้องด้วยเกณฑ์จริง แล้วลองลบชุด/วิชาที่อยู่ใน Snapshot: ต้อง 409 พร้อมแนะนำปิดใช้งาน. แก้รหัสวิชาที่เคยใช้แล้วลองลบอีกครั้ง: ต้องยังป้องกันจากรหัสเดิมใน Audit. วิชาใหม่ที่ยังไม่ถูกใช้ในชุดเดิมลบได้หากไม่ขัดความสมบูรณ์/FK. เนื่องจาก Snapshot เก็บ code ไม่เก็บ Catalog UUID กรณีรหัสซ้ำกับประวัติเดิมจะป้องกันการลบอย่างระมัดระวัง.
6. ตรวจ Snapshot/ผลรายวิชา/ประวัติอนุมัติก่อนและหลังแก้เกณฑ์ยังเหมือนเดิม; ทดลองพิจารณา T16/H06 ตาม workflow เดิม. ไม่สร้างข้อมูลนักศึกษาหรือผล PASS แทนผู้ใช้.
7. Student/Teacher/Head ที่ไม่มีสิทธิ์ Staff/Admin เรียก mutation ต้องถูกปฏิเสธ; ทดสอบ logout/revocation/ปลอม program/set/course ID. Audit ต้องเป็น Staff หรือ Admin จริง ไม่ใช้ Staff UUID แทน Admin.
8. ตรวจ responsive 1280/390/320 px, keyboard focus/confirmation, สีแดงของลบ และ refresh หลังล้มเหลว/สำเร็จ โดยไม่ reload ทั้งหน้า. History แสดงล่าสุดไม่เกิน 100 รายการตาม contract เดิม; records เก่ายังคงอยู่ทั้งหมด.

หาก migration หรือการลบติด unknown FK/RLS/unvalidated relationship ให้คง guard และตรวจสาเหตุ ไม่ลบ/เปลี่ยนความสัมพันธ์เพื่อให้ผ่าน. Runtime acceptance และสิทธิ์เครื่องมือยังเป็นของผู้ใช้.

### A.3 F06 Calendar Management — Existing database only

ผลผู้ใช้ 13 ธันวาคม 2026: SQL ส่วนนี้ COMMIT/ExitCode=0 แล้ว ไม่รันซ้ำ. กลุ่มเริ่มต้น/การเลือกกลุ่ม/การจัดการกลุ่มรอบเพิ่มเติมใช้ A.4 ซึ่งแทนพฤติกรรมเติมกลุ่มอัตโนมัติที่ขาดของ Source รอบก่อน; ขั้นตอนด้านล่างคงเป็นข้อมูล activation เดิม.

13 ธันวาคม 2026 · Source/SQL พร้อมตรวจรับ — **Tests: NOT RUN — USER-OWNED TESTING**. ใช้ service/API/models/calendar renderer เดิม ไม่เพิ่มตาราง/Dependency/Archive และไม่เปลี่ยน C04/T16/H06. C04 SQL A.2 ยังเป็นงาน Pending Activation แยก ไม่ถูกแก้ไขหรือเรียกจาก SQL F06.

เลือกปี พ.ศ. ใน Staff Workspace; หากยังไม่มีปีให้กรอกปีและกดเลือกปีนี้. POST ที่ผ่าน live Staff/Admin authorization จะสร้างเฉพาะกลุ่มที่ยังขาดใน transaction พร้อมประวัติผู้ดำเนินการจริง: ปี 4 ใช้ปีเข้า = ปีการศึกษา−3/สีเหลืองอ่อน, ปี 3 ใช้ปีเข้า = ปีการศึกษา−2/สีฟ้าอ่อน. ใช้กลุ่มเดิมที่ตรงปีเข้า/ชั้นปีโดยไม่ rename/recolor/reorder rows เดิม. หากมีกลุ่ม custom/legacy นอกสูตร จะยังแสดง/เลือกได้ ไม่ย้าย targets หรือเขียนทับประวัติเอง; ตารางอาจมีคอลัมน์เดิมเพิ่มเพื่อไม่ซ่อนกิจกรรมเก่า. ปีใหม่ตามสูตรมี 3 คอลัมน์ตามปกติ.

ฟอร์มปกติและเพิ่มหลายกิจกรรมเหลือวันที่เริ่ม/สิ้นสุดและชื่อกิจกรรมแบบหลายบรรทัด โดยเลือกกลุ่มก่อน. ใช้ วัน/เดือน/ปี พ.ศ. เช่น 9/9/2569; ตรวจวันที่จริงก่อนแปลง −543 และจัดเก็บ Bangkok midnight/วันถัดจากวันสิ้นสุดแบบ exclusive. หน้าแสดงผลใช้วันสิ้นสุดแบบ inclusive และไม่แสดงเวลาในตารางปกติ. เมื่อแก้กิจกรรมที่มีเวลาจริง จะรักษาเวลา/วินาที/millisecond เดิมเมื่อเปลี่ยนวันที่; ไม่แปลงเป็นเต็มวันเอง. รายละเอียด/ประเภท/สถานที่/ลิงก์/บันทึกภายใน/สี/รูปแบบข้อความเดิมเก็บไว้. การแสดงปฏิทินเรียงวันที่และใช้กลุ่มเป้าหมายจริงแทนลำดับ/คอลัมน์ manual เดิม โดยไม่ลบ metadata. ไม่มี modal จัดการกลุ่มหรือ modal ดูตัวอย่างปฏิทินแยกในขั้นตอนปกติ; ยังคงหลายกิจกรรม/คัดลอก/รายละเอียด/ประวัติ/ยกเลิก/ร่าง/เผยแพร่/Public Index ตามสิทธิ์เดิม.

**Database transition:** เดิมทุกกิจกรรมมี immutable history และ FK RESTRICT รวมทั้ง trigger ห้าม DELETE จึงลบไม่ได้แม้ไม่มี business reference. SQL F06 ถอนเฉพาะ FK history.activity_id → activities.id โดยเก็บ UUID NOT NULL และ Snapshot เดิมทั้งหมด; ไม่ SET NULL/CASCADE และไม่ลบประวัติ. แทน action CHECK เดิมให้รองรับ deleted และปรับเฉพาะ DELETE branch ของ transition function ให้ต้องมีหลักฐาน deleted ฉบับถัดไปที่ตรง UUID/version/creation key/สถานะเผยแพร่ก่อนลบ. UPDATE/canceled/publication guards เดิมคงอยู่. Fresh models/schema registry ปรับให้ตรงกัน. ไม่เปลี่ยนคอลัมน์/ตาราง/index/actor FKs หรือสร้าง trigger เพิ่ม.

ลบผ่าน transaction: live actor + row lock + version → ตรวจ incoming FK จริงทุกตัว รวม custom CASCADE/SET NULL → บันทึก deleted snapshot พร้อม actor → ลบเฉพาะ target links ของกิจกรรมนั้น → hard delete → ตรวจ actor อีกครั้ง. ถ้ามี reference สำคัญ/relationship ที่ยืนยันไม่ได้/RLS ให้ปฏิเสธด้วยข้อความไทย; แนะนำยกเลิกเมื่อมี reference. Immutable history ยังอยู่และอ่านจากปุ่มประวัติกิจกรรม แม้ลบ live row แล้ว. Creation key ของรายการที่ลบจะไม่สร้างกิจกรรมกลับมาจาก request retry เดิม.

ผู้ใช้สำรอง DB ตามวิธีเดิมและหยุด Backend ก่อน ใช้ local PostgreSQL16/public/cwie_system เท่านั้น. SQL ตรวจ target/confirmation/local Unix socket, FK fields/actions, known previous function/CHECK และ immutable triggers; unknown drift/custom trigger/already-applied ให้หยุดตรวจ ไม่ตัด guard. ตรวจ counts/row fingerprints ของ 5 ตาราง F06 ก่อน/หลังภายใน transaction โดยไม่พิมพ์ข้อมูลส่วนตัว. **Codex ไม่ได้ parse/execute SQL หรือเข้าฐานข้อมูลจริง.** Fresh schema จาก Source ใหม่นี้ไม่ต้องรัน SQL ซ้ำ.

รันจาก Project Root ใน **Windows CMD** ทีละคำสั่ง หยุดเมื่อ ExitCode ไม่เป็น 0:

```cmd
docker compose stop backend
docker compose exec -T postgres psql -X -U postgres -d cwie_system -v ON_ERROR_STOP=1 -v confirm=cwie_system -f - < backend\src\db\sql\f06-calendar-management.sql
echo ExitCode=%ERRORLEVEL%
```

เมื่อ SQL สำเร็จ ให้ผู้ใช้ใช้ Source ใหม่นี้ตามวิธีเริ่มระบบเดิม หาก image ยังเป็น Source เก่า:

```cmd
docker compose build backend frontend
docker compose up -d --no-deps backend frontend
```

Manual Acceptance ด้วย Staff และ Super Admin เดิม (ไม่สร้างบัญชี/Grant เพื่อให้ผ่าน):

1. เลือก 2569 ต้องได้ปี 4/รหัส 66 และปี 3/รหัส 67; เลือก 2570 ได้ 67/68 สีเหลืองอ่อน/ฟ้าอ่อน. เปิดปีเดิมซ้ำและเปิดสองแท็บต้องไม่สร้างกลุ่มซ้ำ. ตรวจกลุ่มเก่า/targets/history เดิมยังอยู่และ actor เป็นผู้ใช้จริง.
2. เลือกปี 4 ปี 3 และทั้งสองชั้นปี เพิ่มกิจกรรมกรอกเพียง 3 ช่อง; ชื่อหลายบรรทัดแสดงครบ กลุ่มที่เลือกยังอยู่หลังบันทึก ตารางและปฏิทิน refresh โดยไม่ reload. ทั้งสองชั้นปีรวมเซลล์. หลายกิจกรรม/คัดลอกยังใช้งานได้และ retry แถวเดิมไม่สร้างซ้ำ.
3. ตรวจ 9/9/2569, 8/6/2569–15/6/2569, 2/11/2569–26/2/2570, ข้ามเดือน/สิ้นปี/29 ก.พ. และวันที่ไม่มีจริง. เลือกวันเริ่มเมื่อวันสิ้นสุดว่างต้องเติมวันเดียวกัน; วันสิ้นสุดก่อนวันเริ่มต้องถูกปฏิเสธ. ตารางแสดง พ.ศ. ถูกต้อง ไม่มี 00:00/23:59 และชื่อปีการศึกษายังคงปีที่เลือกแม้ข้ามปี.
4. แก้ชื่อ/วันที่/กลุ่มจากตาราง ค่าเดิมกลับเข้าฟอร์ม; ตรวจ optional fields เดิมและเวลาจริงของ timed activities (รวม seconds/milliseconds) ไม่หาย. Published ต้องยัง published และ published_at เดิม; canceled ยังคงแก้ไขไม่ได้ตาม lifecycle เดิม แต่ดูประวัติ/คัดลอก/ลบตามเงื่อนไขได้.
5. ลบรายการที่ไม่มี business reference: ปุ่มแดง ยืนยันครั้งเดียว ไม่พิมพ์ข้อความ; live row/target links หาย ประวัติเดิมและ deleted snapshot ยังอยู่ในประวัติกิจกรรม. กิจกรรมที่มี reference ต้องถูกปฏิเสธ/rollback; ใช้ข้อมูลอ้างอิงจริงที่ผู้ใช้มี ไม่สร้างตาราง/constraint จำลอง. ลอง version เก่าและสองแท็บต้องไม่ลบข้อมูลฉบับใหม่.
6. ตรวจ draft ไม่ปรากฏแก่ Student/Teacher/Public; published/canceled ที่เคยเผยแพร่ยังเป็นไปตาม projection เดิม และ Public Index แสดงเฉพาะรายการที่อนุญาต. Unauthorized/expired/revoked session เรียก mutation/history/automatic groups ต้องถูกปฏิเสธ; Admin ต้องไม่ถูกบันทึกเป็น Staff UUID.
7. ตรวจ 1280/390/320 px, keyboard/focus, loading/ป้องกันกดซ้ำ, ร่างไม่ถูกทิ้งเมื่อเปลี่ยนปี/ออกหน้า และ error/retry. หากโหลดไม่สำเร็จ ดู Network request `/api/coop-activities/staff/schedule` และ `/staff/groups/automatic`: URL/port/HTTP status/response ไทย, token/session, CORS และ Backend logs ในเครื่อง โดยไม่ส่ง token/ข้อมูลส่วนตัว. ตรวจ API base ตั้งค่าตาม README และ schema พร้อมใช้; ถ้าไม่มี response ให้ตรวจ Backend/port/network ก่อน.
8. ยืนยันงาน C04 และ migration c04-active-inactive.sql เดิมยังอยู่; SQL F06 ไม่เปลี่ยน Criteria Snapshot/นักศึกษา/ผลอนุมัติ. C04 Manual Acceptance และ activation เดิมยัง Pending แยกจากงานนี้.

API inspection: client root/method/route/บริการ/actor mapping ของกลุ่มตรงกัน; ไม่พบ endpoint mismatch จาก Source. ข้อความ English เดิมเป็น fallback ของ shared API client เมื่อไม่มี HTTP response จึงยังยืนยันสาเหตุ network/runtime ไม่ได้. เพิ่มข้อความไทยเฉพาะ F06 พร้อมคง status/code/error และข้อมูลร่าง ไม่มี mock/fallback กลุ่มปลอม. ประวัติหน้ารวมแสดงล่าสุด 100 รายการ; records เก่าไม่ถูกลบ. ไม่มีผล Runtime/SQL/Browser/Build/Automated Tests จาก Codex.

### A.4 C04 Order / F06 Calendar Groups

13 ธันวาคม 2026 · เพิ่มเติมตาม Manual Acceptance ของผู้ใช้เฉพาะ C04/F06. **Tests: NOT RUN — USER-OWNED TESTING**. ผู้ใช้แจ้ง C04/F06 SQL เดิม COMMIT/ExitCode=0, verification 74 tables/859 columns/441 constraints/208 indexes/41 triggers และ Backend/PostgreSQL/NLP Healthy ก่อน Source รอบนี้. Counts ไม่ใช่ FullParity และไม่ใช่ผลหลังแก้รอบนี้. SQL เดิมทั้งสองไฟล์คงเดิม ห้ามรันซ้ำเพื่อเปิดใช้ A.4.

C04 IT/INE: เอาช่องลำดับออกจากฟอร์มและ payload; Backend ไม่รับการ reorder จาก payload เดิม ใช้ max(display_order) เฉพาะ criteria_set_id + 1 (ชุดว่างเริ่ม 1) หลัง lockedSet/program lock ใน transaction/CAS เดิม. แก้ไขคงลำดับเดิม ลบไม่ renumber ไม่เปลี่ยนลำดับเก่า/Audit/Criteria Snapshot/RBAC/active-inactive/hard-delete policy. Concurrent request ที่ใช้ revision เก่าต้อง 409 แล้วโหลดข้อมูลล่าสุดก่อนส่งใหม่. คงคอลัมน์/CHECK เดิม 0–10000; ถึงขีดจำกัดให้ปฏิเสธข้อความไทย ไม่มี SQL สำหรับ C04 รอบนี้.

F06 กลุ่มปฏิทิน: เพิ่มส่วนย่อในหน้าหลัก + เพิ่มกลุ่ม/แก้ไข/ลบ. กรอกปีเข้า พ.ศ. เช่น 2565=รหัส65 และชื่อกลุ่ม (เว้นว่างใช้ชื่อคำนวณ); ไม่กรอกสี/ลำดับ/ชั้นปีเอง. ค่าใหม่คำนวณชั้นปีจากปีการศึกษา−ปีเข้า+1 และสีปี4/ปี3/อื่น ๆ; แก้ไขคงข้อมูลเดิมที่ไม่ได้เปลี่ยน. กลุ่มเก่าปี3/4ไม่ถูก normalize ชื่อทับอีกต่อไป ปฏิทินใช้ชื่อจริงจาก DB. กลุ่มทุกกลุ่มเลือกพร้อมกันได้และมีเลือกทุกกลุ่ม/สถานะที่เลือกชัดเจน. ฟอร์มกิจกรรมยัง 3 ช่อง วันที่ภาษาไทย พ.ศ./Bangkok/inclusive end/ข้ามปี และ publication/visibility เดิม.

**ป้องกันสร้างกลับถาวร:** automaticGroups กับ save/delete ใช้ advisory lock ตามปีเดียวกัน. สร้างกลุ่มเริ่มต้นเฉพาะปีที่ไม่มีทั้ง live groups และ immutable group history. การลบเก็บ deleted history พร้อม snapshot.academic_year ในตารางประวัติเดิม; แม้ลบทุกกลุ่มก็ยังถือว่าปีนั้นตั้งค่าแล้ว ไม่มีการเติมกลุ่มที่ขาดเมื่อ refresh/เข้าใหม่. ปีใน Staff selector รวมปีจากประวัติ จึงกลับมาจัดการปีว่างเดิมได้. ไม่มี soft delete/active/archive/marker table/column ใหม่. ถ้าไม่มีกลุ่มให้เพิ่มก่อนสร้างกิจกรรม; หากต้องการกลุ่มที่เคยลบอีกครั้ง ให้เพิ่มเองด้วย UUID ใหม่ ไม่แก้ประวัติเดิม.

**Hard delete กลุ่ม:** live actor + year/row locks + version → ตรวจ incoming FK จริงรวม custom CASCADE/SET NULL/RLS/unvalidated และ current presentation column references → บันทึก immutable deleted group snapshot → ลบเฉพาะกลุ่ม → final actor check ใน transaction. มีกิจกรรม/ข้อมูลสำคัญอ้างอิงให้ 409 พร้อมแนะนำแก้กลุ่มเป้าหมายของกิจกรรมก่อน. ไม่ลบ target links/activities/history ตามกลุ่ม. Historical activity/group snapshots อยู่ครบและยังอ่านจาก snapshots เดิมได้หลังจัด target ใหม่แล้วลบกลุ่ม. ปีอื่น/บัญชีนักศึกษา/ข้อมูลส่วนตัว/ประวัติฝึกงาน/C04/T16/H06 ไม่เปลี่ยน.

**SQL ใหม่จำเป็น:** `backend/src/db/sql/f06-calendar-groups.sql` ถอนเฉพาะ group_history.group_id → groups.id FK โดยหาและเทียบ catalog fields/actions (รองรับชื่อ FK จาก export/fresh schema), คง original UUID NOT NULL และแทน action CHECK เดิมให้รับ deleted. คง actor FKs, indexes, immutable update/delete/truncate guards เดิม. ไม่มี DML บนข้อมูลเดิม ไม่เพิ่มตาราง/คอลัมน์/trigger/constraint ซ้ำ; fresh models/schema registry ตรงกัน. Preflight ตรวจ local PostgreSQL16/public/cwie_system/confirmation, known previous CHECK/FK/immutable guards/RLS; postflight ตรวจ counts/row fingerprints 5 ตาราง F06 ใน transaction. Unknown drift/already-applied ให้หยุดตรวจ ห้ามตัด guard. SQL ยังไม่ได้ parse/execute โดย Codex.

ผู้ใช้สำรอง DB ตามวิธีเดิม แล้วรันจาก Project Root ใน **Windows CMD** ทีละคำสั่ง หยุดเมื่อ ExitCode ไม่เป็น 0:

```cmd
docker compose stop backend
docker compose exec -T postgres psql -X -U postgres -d cwie_system -v ON_ERROR_STOP=1 -v confirm=cwie_system -f - < backend\src\db\sql\f06-calendar-groups.sql
echo ExitCode=%ERRORLEVEL%
```

เมื่อ SQL สำเร็จจึงเริ่ม Source ใหม่ตามวิธีเดิม หากใช้ image เก่าให้ผู้ใช้ทำเอง:

```cmd
docker compose build backend frontend
docker compose up -d --no-deps backend frontend
```

Manual Acceptance รอบเพิ่มเติม (Staff และ Super Admin จริง):

1. C04 IT/INE: เพิ่มวิชาโดยไม่มีช่องลำดับ ชุดว่างเริ่ม 1 และแต่ละชุดนับแยก; แก้ข้อมูลแล้วลำดับเดิมไม่เปลี่ยน ลบแถวกลางไม่ renumber แล้วเพิ่มได้ max+1. ใช้สองแท็บเพิ่มพร้อมกันต้องไม่ซ้ำ/ไม่ข้าม CAS; 409 ให้โหลดแล้วส่งใหม่. Snapshot/Audit และ Active/Inactive/Hard Delete เดิมยังถูกต้อง.
2. F06 ปีที่ไม่เคยตั้งกลุ่ม: ได้ปี4/ปี3เริ่มต้น. เพิ่มรุ่น2565/2568หรือชื่ออื่น แก้ชื่อ แล้วตัวเลือกและหัวคอลัมน์เปลี่ยนทันที. ชื่อที่ผู้ใช้แก้ต้องไม่ถูกสูตรทับเมื่อ refresh. ตรวจแยกปีการศึกษาอื่นยังเหมือนเดิม.
3. เลือกกลุ่มเดียว หลายกลุ่ม ทั้งหมด 3 กลุ่มขึ้นไป เพิ่มกิจกรรม 3 ช่อง แล้วกลุ่มเลือกเดิมคงอยู่; คอลัมน์ตามกลุ่มจริง ทั้งหมดรวม colspan และบางกลุ่มแสดงเฉพาะคอลัมน์ที่เกี่ยวข้อง รวมกลุ่มไม่ติดกัน. ตรวจหลายกิจกรรม/คัดลอก/แก้ไข/เผยแพร่/วันข้ามปีเดิม.
4. ลบกลุ่มที่ไม่มี references รวมปี3/4เริ่มต้นได้ ปุ่มแดง/ยืนยันครั้งเดียว ไม่มีพิมพ์ข้อความ. ลบแล้ว refresh/กลับเข้าหน้า/สลับปี/สองแท็บต้องไม่สร้างกลับ. ลบทุกกลุ่มแล้วเข้าใหม่ต้องยังว่าง แจ้งให้เพิ่มกลุ่มก่อนสร้างกิจกรรม และเลือกปีเดิมได้; เพิ่มเองอีกครั้งได้โดยประวัติเดิมยังอยู่.
5. กลุ่มที่มีกิจกรรมอ้างอิงต้อง 409 ไทยและไม่มีข้อมูลถูกลบ; แก้ target ของกิจกรรมไปกลุ่มอื่นก่อนแล้วจึงลบได้. ตรวจ Snapshot ที่เผยแพร่/ประวัติกลุ่มเดิมไม่เปลี่ยน และไม่มีการลบบัญชีหรือข้อมูลนักศึกษา. ลอง version เก่า/สิทธิ์ไม่ถูกต้อง/เพิกถอน session ต้องถูกปฏิเสธ; actor เป็น Staff/Admin จริง.
6. ตรวจสีปุ่ม C04/F06 ทุกตาราง/ฟอร์ม/เมนู/confirm: หลักและบันทึกน้ำเงิน #1D4ED8, เพิ่ม/เผยแพร่เขียว #15803D, แก้เหลืองอ่อน, เปิดเขียวอ่อน, ปิด/ยกเลิก neutral, ลบแดงอ่อน/ยืนยันลบแดงเข้ม #B91C1C. ตรวจ Computed Styles หาก global CSS override; สไตล์มี scope c04-f06-actions เท่านั้น หน้าอื่นต้องเหมือนเดิม. ตรวจ Hover/Focus/Disabled/Loading, Keyboard, ตารางปุ่มประมาณ40px, ช่องว่าง8px และ Responsive 1280/390/320 พร้อม horizontal scroll หลายคอลัมน์.

ข้อจำกัด: หัวกลุ่มต้องมีปีเข้า/ชั้นปีตาม schema เดิม จึงใช้ปีเข้า พ.ศ. เต็ม ไม่เดาศตวรรษจากรหัส2หลัก. Existing CHECK C04 จำกัดลำดับ10000. CSS/browser/SQL runtime และการรับรองหลัง activation เป็นหน้าที่ผู้ใช้; source/syntax ไม่ใช่ผล Runtime Acceptance.

### A.5 F06 Date Picker / Public Calendar

14 ธันวาคม 2026 (Asia/Bangkok) · Source เฉพาะ F06. **Tests: NOT RUN — USER-OWNED TESTING**. ผู้ใช้แจ้ง SQL ทั้ง3ไฟล์ Apply แล้ว/verification 74 tables,859 columns,440 constraints,208 indexes,41 triggers และ Backend/PostgreSQL/NLP Healthy ก่อนแก้รอบนี้; supersede Pending Activation ใน A.4 ไม่ใช่ผล Codex/ผลหลังแก้/FullParity. ไม่ต้อง SQL ใหม่หรือ Restart Backend; ใช้ Frontend Source ล่าสุดตามวิธีเดิม.

หลักฐานจาก Source ปัจจุบัน (19 ธันวาคม 2026): `index.js` เปิด `homepage: true` ใน `coopAnnualSchedule.js`. หน้าแรกไม่สร้าง Dropdown และไม่ส่ง `academic_year` ทั้งตอนโหลดและกด Retry. `getPublicActivitySchedule` เรียก `GET /api/public/coop-activities/schedule` โดยไม่ต้อง Login (`auth: false`). ใน `coopActivity.service.js` ปีที่ใช้ได้ใน `years` มาจากกิจกรรมที่มี `published_at` ไม่เป็น NULL, `status` เป็น `published` หรือ `canceled`, `show_on_index=true` และมีปีการศึกษาที่ใช้ได้ เรียงปีจากมากไปน้อย. เมื่อไม่ได้ระบุปี API ส่งปีแรกจาก `years` เป็น `academic_year` พร้อมกลุ่ม/กิจกรรมของปีนั้น ไม่อิงปีปัจจุบันหรือปีที่มีเพียงกลุ่ม/ร่าง/รายการที่ซ่อน. หากไม่มีปีที่เข้าเงื่อนไข API ส่ง `academic_year: null` และรายการว่าง.

การเผยแพร่ครั้งแรกส่ง `show_on_index=true`; ร่างส่ง `false`. รายการเผยแพร่เดิมรักษาค่าเดิมจนผู้ใช้เปลี่ยน checkbox “แสดงบนปฏิทินหน้าแรก” และบันทึก โดยคงสถานะเผยแพร่/ประวัติเดิม. การยกเลิกกิจกรรม (`canceled`) ไม่ใช่การซ่อนจากหน้าแรก: รายการที่ยังเข้าเงื่อนไข Public ยังถูกส่งกลับและแสดงสถานะยกเลิก. เมื่อโหลดสำเร็จและมีข้อมูล หน้าแรกแสดง “ปีการศึกษา <ปี พ.ศ.>” เป็นข้อความเหนือปฏิทิน ไม่แสดงตัวเลือกปีหรือปีซ้ำในตาราง. Loading, Empty และ Error ไม่แสดงบรรทัดปีหรือตาราง; Empty แสดงข้อความเดียว ส่วน Error มีปุ่ม Retry.

Manual Acceptance โดยผู้ใช้:

1. Staff และ Super Admin ผ่าน Staff Workspace: กดช่อง/ไอคอนทั้งสอง เลือกเดือนและพิมพ์ปี พ.ศ. โดยตรง; วันเริ่มเติมวันสิ้นสุดเฉพาะเมื่อว่าง เลือกวันสิ้นสุดก่อนเริ่มไม่ได้. ตรวจวันเดียว หลายวัน ก.พ./ปีอธิกสุรทิน และข้าม ธ.ค.–ม.ค. ยังคง3ช่อง ไม่มีเวลา และรวมวันสุดท้าย.
2. แก้ชื่ออย่างเดียวในกิจกรรมเก่าที่มีเวลา เปรียบเทียบ starts_at/ends_at/is_all_day ใน GET ก่อนและหลัง ต้องรักษา instant/นาฬิกา/มิลลิวินาทีเดิม; แก้เฉพาะวันต้องคงเวลาประเทศไทยเดิม. ลองเครื่องตั้ง timezone อื่นเพื่อยืนยันว่าวันไม่เลื่อน. เพิ่มหลายกิจกรรม/คัดลอกแถวใช้ Picker เดียวกัน ร่าง/Retry key/แถวล็อกเดิมยังทำงาน.
3. ตรวจ Keyboard: Tab, Enter/Space/ArrowDown เปิด, ลูกศร/Home/End เลื่อนวัน, Page Up/Down เปลี่ยนเดือน (Shift เปลี่ยนปี), Escape ปิดเฉพาะ Picker ก่อนปิดหน้าต่างเพิ่มหลายกิจกรรม; คลิกด้านนอกปิด. ตรวจ Focus/Disabled/ระหว่างบันทึก และ 1280/390/320px.
4. ใช้ข้อมูลทดสอบที่มีกิจกรรมสาธารณะอย่างน้อยสองปี และมีร่างหรือรายการที่ซ่อนไว้ในปีที่สูงกว่า แล้วเปิดหน้าแรกแบบไม่ Login. ผลที่คาด: เห็นเฉพาะปฏิทินปีการศึกษาสูงสุดที่มีกิจกรรมสาธารณะ มีข้อความปี พ.ศ. หนึ่งครั้งและไม่มี Dropdown; ปีที่มีเพียงร่าง/รายการที่ซ่อนไม่ถูกเลือก. เผยแพร่ร่างในปีที่สูงกว่าจาก Staff แล้ว Refresh: ปีใหม่ต้องขึ้นอัตโนมัติ พร้อมชื่อ/วันที่/กลุ่มที่กำหนดจริง. ในปีที่แสดง ให้ตรวจกลุ่มเดียว หลายกลุ่ม กลุ่มไม่ติดกัน (อย่างน้อย 3 กลุ่ม) และกิจกรรมข้ามปีปฏิทิน.
5. เอาเครื่องหมาย “แสดงบนปฏิทินหน้าแรก” ออกจากรายการเผยแพร่แล้วบันทึก. ผลที่คาดเมื่อ Guest Refresh: รายการหายจากหน้าแรก แต่สถานะเผยแพร่/ประวัติเดิมยังอยู่และ Student ยังเห็นตามสิทธิ์เดิม. เมื่อซ่อนจนปีล่าสุดไม่มีรายการสาธารณะ หน้าแรกต้องแสดงปีล่าสุดที่ยังเข้าเงื่อนไขโดยอัตโนมัติ; เปิดการแสดงรายการในปีที่สูงกว่าอีกครั้งแล้ว Refresh ต้องกลับมาแสดงปีนั้น. กิจกรรมที่เป็น `canceled` แต่ยังผ่านเงื่อนไข Public ต้องยังแสดงว่า “ยกเลิก”. เมื่อไม่มีรายการสาธารณะทุกปี ต้องเห็น “ยังไม่มีกำหนดการที่เผยแพร่” เพียงครั้งเดียว ไม่มีบรรทัดปีหรือตาราง. ระหว่างโหลดต้องเห็นข้อความกำลังโหลด; เมื่อ API ผิดพลาดต้องแสดง Error และปุ่ม “ลองโหลดกำหนดการอีกครั้ง” แทน Empty. เมื่อ API กลับมาพร้อม ให้กด Retry แล้วต้องได้ผลตามข้อมูลล่าสุด.
6. Smoke ส่วนกลุ่มเดิม: Card/สีปุ่ม/Plusหนึ่งตัวไม่เปลี่ยน, เพิ่ม/แก้/ลบ/เลือกหลายกลุ่ม/Refresh และกลุ่มที่ลบไม่สร้างกลับ; ยืนยัน Staff/Admin actor จริงและร่าง/ข้อมูลภายใน/meeting URL/ประวัติไม่ปรากฏใน Public API.

หากยังไม่เชื่อมต่อ ให้ผู้ใช้ตรวจ DevTools Network เอง: (ก) หน้า Staff POST/PUT /api/coop-activities/staff[/:id] ต้องสำเร็จ และ request/response มี status=published, show_on_index=true, academic_year พ.ศ. กับ groups ที่เลือก; (ข) หน้า Guest GET /api/public/coop-activities/schedule ต้องไป Backend host ตาม VITE_API_URL (fallback localhost:5000) โดยไม่มี Authorization หรือพารามิเตอร์ `academic_year` และตอบ 200 JSON; ตรวจว่า `academic_year` ตรงกับ `years[0]` และ `groups`/`activities` เป็นของปีนั้น หรือเป็นผลว่างตามเงื่อนไขข้างต้น; (ค) ถ้า 200 แต่ `activities` ว่าง เทียบ flags/ปีใน Staff GET ก่อน อย่าคาดว่ามีข้อมูลเผยแพร่เพียงเพราะ Backend Healthy; (ง) 401/403 ตรวจ URL/proxy/CORS และ Origin เทียบ FRONTEND_URL/development origins; 404 ตรวจ mount/proxy/Source ที่ใช้งาน; 503 ตรวจ readiness/DB/Backend log ช่วงเวลาเดียวกันและ response message โดยไม่รัน migration ซ้ำหรือพิมพ์ Secrets. Public route เดิมส่งข้อความรวมและไม่ได้ log exception รายคำขอ จึงอาจไม่มีรายละเอียดใน log; เก็บ HTTP status/message/เวลาที่เกิดเหตุเพื่อวินิจฉัยต่อ ไม่ส่ง token/ข้อมูลบัญชี. Console module/import errors ให้ตรวจ Source ล่าสุดและการโหลด index.js.

ข้อจำกัด: รอบแก้คำอธิบายนี้ตรวจเทียบ Source เท่านั้น ไม่ได้ตรวจ Network/CORS/runtime payload/DB rows/Computed Styles/keyboard/mobile จริง และไม่เปลี่ยนผลตรวจรับเดิม. ไม่มี Source, Backend, DB, SQL, API, RBAC หรือ Workflow เปลี่ยนแปลง. **Tests: NOT RUN — USER-OWNED TESTING**.

### A.6 C04 / S05 Criteria and Request Period

14 ธันวาคม 2026 · **SOURCE COMPLETE / NEW SQL ACTIVATION + MANUAL ACCEPTANCE PENDING. Tests: NOT RUN — USER-OWNED TESTING.** ผู้ใช้แจ้ง SQL3ไฟล์เดิม Apply แล้ว/verification 74 tables,859 columns,440 constraints,208 indexes,41 triggers และ Backend Healthy ก่อนรอบนี้; ไม่ใช่ผล Codex/FullParity/ผล Source ใหม่.

Root Cause จาก Source: eligibility.catalog คืนก่อนหา Active set/courses เมื่อไม่มี coop.request_period; preview controller บังคับว่าต้องมี period และ Student UI ตั้ง catalog error เมื่อไม่มี period ID จึงซ่อน GPAX/รายวิชาแม้ชุด Active. C04 service ให้ can_configure_period เฉพาะ Admin+settings.write และ SystemSetting.updated_by เป็น Admin FK NOT NULL จึงบันทึก Staff จริงไม่ได้. CSS import/classes มีจริง แต่ Staff button selector ใช้ :is ที่มี ID และ reset --staff-button-* ชนะ class-only semantic CSS.

อ้างอิงเอกสารที่อ่านได้: docs/testing/C04_PHASE1_MANUAL_ACCEPTANCE.md ส่วน FINAL BUSINESS LOGIC/W3-07,17,19–24 และ COOP_REQUEST_MANUAL_TEST_CHECKLIST.md. C04 คัดกรอง/จัดการเกณฑ์และอ่านประวัติ; ไม่มี Human Approval C04 แยก ส่วน T16/H06/ownership/academic updates เดิมคงอยู่. Academic Period ต้องคงเพราะเป็น FK/Snapshot context ของคำร้อง/บริบทอื่นที่ใช้งานจริง; เปิดรับยังควบคุมการยื่นใหม่ แต่ไม่ขวางการอ่าน/preview. ไม่เพิ่มขั้นตอนรอ Admin. ระบบ auto-review ปฏิเสธการถอดข้อความ docs/requirements/profile.pdf เพราะอาจมีข้อมูลส่วนบุคคล จึงยังไม่ยืนยันเอกสาร PDF ดังกล่าวและไม่ใช้ทางอ้อมอ่านต่อ.

Source ใหม่ใช้ปี query ที่เลือกชัดเจน → ปีของภาคเปิดรับที่ตั้งไว้ → ปี Active เดียวเฉพาะหลักสูตรเมื่อไม่มีภาค; หลายปีไม่มีภาคให้เลือกเอง ไม่มี latest-year fallback. Student.major/gpa มาจาก DB; Active/Inactive/GT (>)/เกรดขั้นต่ำ/verified results เดิมคงอยู่. ปิดรับหรือเลือกเกณฑ์ปีอื่นยัง preview ได้ แต่ can_submit=false; S05 ส่งจริงอิง configured period ไม่รับ academic_year จาก body และตรวจ revision/qualifications ใหม่. GET/Preview อ่านอย่างเดียวไม่สร้าง Official Snapshot. Staff/Admin จัดการภาคผ่าน criteria/request-period เดียวกัน พร้อม version/transaction/real actor audit; program history รวม open/close period. C04 CSS scope เพิ่ม c04-criteria-actions เฉพาะ Staff/portal/modals ไม่แตะ F06 styles เดิมหรือ Frontend Super Admin.

**SQL ใหม่จำเป็น:** backend/src/db/sql/c04-request-period-staff.sql เพิ่ม system_settings.updated_by_staff nullable UUID FK→department_staffs.id RESTRICT; ผ่อน NOT NULL เฉพาะ updated_by เดิมและคง Admin FK. CHECK บังคับหนึ่ง actor: Admin ใช้ทุก setting เดิมได้ หรือ Staff ใช้เฉพาะ coop.request_period. Admin settings write ล้าง Staff actor เมื่อ Admin เป็นผู้แก้และใช้ row lock/CAS เดิม. ไม่มี table/trigger/index ใหม่/ไม่มี DML หรือแก้ข้อมูล/Snapshot/ประวัติเก่า. Fresh model+integrity ตรงกัน. SQL มี target/local PG16/public/cwie_system/confirm guard, transaction/lock, known FK/nullability/RLS preflight และ fingerprint setting rows ก่อน/หลัง (ไม่นับคอลัมน์ใหม่ที่เป็น null). Unknown drift/already-applied ให้หยุด ไม่ตัด guard. ไม่ Parse/Execute โดย Codex.

ผู้ใช้สำรอง DB ตามวิธีเดิม แล้วรันจาก Project Root ใน **Windows CMD** ทีละคำสั่ง หยุดเมื่อ ExitCode ไม่เป็น0. ต้อง Apply ก่อนใช้ Backend model ใหม่ เพราะ SystemSetting มีคอลัมน์เพิ่ม:

```cmd
docker compose stop backend
docker compose exec -T postgres psql -X -U postgres -d cwie_system -v ON_ERROR_STOP=1 -v confirm=cwie_system -f - < backend\src\db\sql\c04-request-period-staff.sql
echo ExitCode=%ERRORLEVEL%
```

เมื่อ SQL สำเร็จ ใช้ Source/Image ใหม่ตามวิธีเดิม (ผู้ใช้เป็นผู้รัน):

```cmd
docker compose build backend frontend
docker compose up -d --no-deps backend frontend
```

ไม่รัน SQL3ไฟล์เดิมซ้ำ ไม่ db:init/reset/seed. Fresh schema ที่สร้างจาก Source นี้มี actor column/FK/CHECK แล้ว ไม่รัน forward SQL นี้ซ้ำ. ให้ผู้ใช้ตรวจ schema/health ตาม Runbook เดิมหลัง Activation; counts อาจเปลี่ยนจาก actor column/FK/CHECK ไม่ใช่ข้อสรุป FullParity. หากยังไม่ Apply หน้า C04 แสดงว่ารอ SQL สำหรับจัดการภาค ไม่อ้างว่ารอสิทธิ์ Super Admin. [Method/Endpoint/Request/Response/RBAC Contract](#c04-s05-api-contract) พร้อมให้ทีม Frontend Admin ใช้; ไม่สร้าง/แก้ Dashboard/Navigation/หน้าจอ Admin.

Manual Acceptance โดยผู้ใช้ (IT และ INE แยกกัน):

1. ปิดรับ/ยังไม่ตั้งภาค แล้วเปิดฟอร์ม S05 ด้วยบัญชีจริงที่ไม่มี active request. หลักสูตรจาก DB ต้องถูกต้อง ไม่ปะปน IT/INE; หากมี Active ปีเดียวต้องเห็น GPAX/รหัส/ชื่อ/เกรดขั้นต่ำทันที. กรณีผู้ใช้ INE GPAX3.50/threshold2.50 คาดว่า GPAX ผ่านแบบ >; 2.50 เท่าขอบไม่ผ่าน. ใช้ข้อมูลจริงที่ผู้ใช้ยืนยัน ไม่แก้ DB เพื่อทำให้ผ่าน. กรอกผลวิชาจริงต้องประเมินได้แม้ปิดรับ และปุ่มยื่นยังปิด.
2. มีหลายปี Active และไม่มีภาค: ต้องให้เลือกปี ไม่เลือกชุดล่าสุดเอง. สลับปี/กลับปีเดิมต้องแยกร่างตาม set/year ไม่ปะปนผลวิชา. ไม่มี Active set/ไม่มี active course ให้ข้อความตั้งค่า แยกจากปิดรับ; API หยุด/503 ให้ข้อความ Error+Retry. รีโหลดหลัง Staff เปลี่ยน GPAX/รายวิชา/revision ต้องเห็นข้อมูลใหม่ โดยไม่แตะ Snapshot คำร้องเก่า.
3. Staff กำหนดปี พ.ศ./ภาค1หรือ2/เปิดรับได้เอง; ตรวจ reuse period เดิมและไม่มี duplicate(year,semester). Student รีโหลดต้องเห็นภาคที่เปิดจริง เกณฑ์ตรงปีนั้น และยื่นได้เมื่อผ่าน validation/qualifications/advisor/head ตามเดิม. สองแท็บตั้งภาคพร้อมกันด้วย version เก่าต้อง409 ไม่มี partial setting/period/audit; เก็บร่างให้เทียบข้อมูลล่าสุดก่อนส่งใหม่.
4. ปิดรับ/เปลี่ยนภาคระหว่างนักศึกษากรอก: request เก่าหรือ preview เก่าต้องไม่ข้าม Backend gate; 409 และข้อมูลฟอร์มยังอยู่. เปิดรับใหม่แล้วตรวจใหม่. เลือกเกณฑ์ปีที่ไม่ตรงภาคเปิดรับยังดู/ตรวจได้แต่ยื่นไม่ได้. ปิดรับไม่เปลี่ยนคำร้อง/approved status/AcademicPeriod FK/Snapshot เดิม ไม่ขวาง Cancel/academic update ตามสิทธิ์เดิม.
5. ใช้ Super Admin session จริงเรียก shared Staff API: permissions/list/detail/create/edit/active/inactive/course CRUD/history/request-period/read eligibility ต้องใช้ได้เหมือน Staff โดยไม่ต้อง Staff Profile/ปลอม UUID/settings.write. ตรวจ audit actor เป็น Admin และ setting.updated_by=Admin/updated_by_staff=null; Staff เป็นค่ากลับกัน. Admin กลับไปแก้ setting ผ่าน API เดิมต้องผ่าน CHECK และ Actor ถูกต้อง. Unauthorized/expired/revoked session ต้องยังถูกปฏิเสธ. ไม่ทดสอบเปิด Production guard หรือให้สิทธิ์เอง.
6. ชุด/วิชา Active และ Inactive ยังแก้/เปิดกลับ/ลบเมื่อไม่มี retained refs ได้; ชุด/วิชาอ้างอิง Snapshot ต้อง409/แนะนำปิดแทน. ลำดับ max+1/CAS/transaction/immutable history/grade locks เดิมครบ. ตรวจ C04 buttons เพิ่มเขียว/แก้เหลือง/ลบแดง/เปิดเขียว/ปิดเทา/จัดการวิชาน้ำเงิน/ประวัติ outlineน้ำเงิน รวม menu/modal Hover/Focus/Disabled/Loading/1280/390/320px. F06 กลุ่ม/Card/semantic colors/date picker/public publish/refresh/ไม่สร้างกลุ่มกลับต้องเหมือนรอบก่อน.
7. ก่อน/หลัง GET catalog และ POST preview ตรวจจำนวนคำร้อง/official snapshot ผ่านวิธีผู้ใช้เดิม ต้องไม่สร้าง records; S05 submit สำเร็จเท่านั้นจึงบันทึก Snapshot transaction เดิม. ตรวจผลที่เคย verify ยังล็อก/ไม่ใช้เกณฑ์ใหม่ทับอดีต. T16/H06 พิจารณาตาม advisor/head stage เดิม ไม่มีปุ่มอนุมัติ C04 ใหม่ของ Staff/Admin.

ข้อจำกัด/Decision Required: Source ปัจจุบัน coopAcademic.rules คืน can_submit=true สำหรับ pending_grades และ Student UI มี workflow อัปเดตผลหลังยื่น ขณะที่ FINAL BUSINESS LOGIC ใน C04_PHASE1 บางบรรทัดระบุ pending ส่งไม่ได้. รอบนี้คง Source/Workflow เดิม ไม่เปลี่ยนนโยบาย pending grades หรือสิทธิ์อนุมัติแทน Teacher/Head โดยเดา; ต้องยืนยันนโยบายแยกหากต้องการแก้ความต่างนี้. Approval จริงยังต้อง eligible ตาม guards เดิม. Runtime/SQL parser/live catalog/network/Browser/computed CSS/บัญชี IT/INE/Admin จริงยังไม่ตรวจ; Source/Syntax ไม่ใช่ผลตรวจรับ.

#### C04 S05 API Contract

14 ธันวาคม 2026 · Source contract สำหรับผู้พัฒนา Frontend Super Admin; **Tests: NOT RUN — USER-OWNED TESTING**. ไม่มี Frontend Super Admin ใหม่หรือแก้ไฟล์หน้าจอ Super Admin ในรอบนี้. SQL ใหม่ยังไม่ Apply โดย Codex.

ใช้ Application JWT เดิมใน `Authorization: Bearer <JWT>`; ไม่สร้าง Staff account/profile หรือเปลี่ยน claims เป็น Staff. Shared base `B = /api/staff/coop-prerequisite-catalog/criteria` รองรับ live Department Staff และ native/Teacher-backed Super Admin ผ่าน actor resolver เดิม. Staff มี IT/INE baseline โดยไม่รอ Admin grant. Admin มีความสามารถ Staff เดียวกันโดยไม่ต้องมี `settings.write` เพื่อใช้ภาคเปิดรับที่ B. Alias `/api/admin/coop-prerequisite-catalog/criteria` เดิมใช้ router/service เดียวกัน แต่ parent รับเฉพาะ Admin. Session/revocation/production Strong Authentication guard เดิมยังอยู่; ไม่ใช่การเปิด Admin นอก Local Development.

Response สำเร็จทุก endpoint B: `{success:true,data:...}`; Error `{success:false,message,code?}`. อ่าน `data` ชั้นเดียว ห้ามสันนิษฐานว่า body เป็น array ตรง ๆ. ปีการศึกษาคือจำนวนเต็มปีที่ผู้ดำเนินการกำหนด (UI ใช้ พ.ศ.) ไม่แปลงเป็นปี ค.ศ. อัตโนมัติ. UUID/revision ต้องมาจาก response จริง.

| Method | Endpoint | Request | data ที่ตอบ / สิทธิ์ |
|---|---|---|---|
| GET | B/permissions | ไม่มี | `{programs,grade_options,default_minimum_grade}`; Staff/Admin |
| GET | B?program=IT หรือ INE | query program | `{sets,request_period}`; sets มี course_count/active_course_count/revision/is_active |
| POST | B | `{program,academic_year,copy_from?,copy_revision?}` | `{set}`; ชุดใหม่ยัง Inactive ใช้ threshold เริ่มต้นเดิม แก้ GPAX แล้วเปิดเมื่อครบ |
| GET | B/copy-preview | query `{program,source}`; source=`legacy` หรือ UUID ชุดสาขาเดียวกัน | `{revision,courses}`; ส่ง revision นี้เป็น copy_revision หากคัดลอก |
| GET | B/:id | UUID ชุด | `{set,courses}` รวมรายวิชา Active/Inactive |
| PATCH | B/:id | `{expected_revision,academic_year?,gpax_threshold?,is_active?}` | `{set}`; GPAX string/number 0–4 ทศนิยม≤2, operator คง `gt` (>) |
| DELETE | B/:id | `{expected_revision}` | `{id,deleted:true,deleted_course_count}`; Hard Delete เฉพาะไม่มี retained references ลบ courses ใน transaction |
| POST | B/:id/courses | `{expected_revision,course_code,course_name,english_name?,minimum_grade?,is_active?}` | `{course,set}`; รหัส9หลัก/minimum default C/order max+1 อัตโนมัติ |
| PATCH | B/:id/courses/:courseId | `{expected_revision,course_code?,course_name?,english_name?,minimum_grade?,is_active?}` | `{course,set}`; revision ของชุด ไม่ใช่ version วิชา; ไม่เปลี่ยนลำดับ |
| DELETE | B/:id/courses/:courseId | `{expected_revision}` | `{id,deleted:true,set}`; ลบเฉพาะไม่มีประวัติอ้างอิงสำคัญ |
| GET | B/history?program=IT หรือ INE | query program | `{events,limit:100}` รวมประวัติชุด/วิชาที่ลบและภาคเปิดรับส่วนกลาง |
| GET | B/:id/history | UUID ชุด | `{events,limit:100}`; actor_type/actor_name มาจากตัวตนจริง |
| GET | B/request-period | ไม่มี | `{period,state,version,schema_ready,can_configure,programs}`; Staff/Admin |
| PUT | B/request-period | เปิด/เปลี่ยน: `{expected_version,academic_year,semester}`; ปิด: `{expected_version,academic_period_id:null}` | context เหมือน GET; semester 1/2; reuse/create Academic Period ตาม unique(year,semester) |

minimum_grade: `A,B+,B,C+,C` เท่านั้น. Active set ต้องมีเกณฑ์และ active courses ครบ; ปิด/ลบวิชาสุดท้ายต้องปิดชุดก่อน. ปิดชุด/วิชาไม่ลบข้อมูล. เกณฑ์ปัจจุบันแก้ได้ทั้ง Active/Inactive โดย Snapshot คำร้องเดิมคงเดิม. ทุก mutation ใช้ transaction/live authorization/final actor check/audit เดิม; ห้ามส่ง actor_id หรืออาศัย frontend role flags.

`request_period.period` เป็น `{id,academic_year,semester}` หรือ null; state=`open|closed|missing_period`; programs เป็นรายการ `{program,state:ready|missing_criteria|incomplete}`. `version=0` หมายถึงยังไม่มี setting. `can_configure=false,schema_ready=false` คือรอ activation SQL ใหม่ ไม่ใช่ต้องขออนุมัติ Super Admin. ปิด/เปลี่ยนภาคมีผลเฉพาะคำร้องใหม่ ไม่แก้ period FK/Snapshot ของคำร้องเดิม. ส่งข้อมูลเดิมซ้ำด้วย version ปัจจุบันเป็น no-op; ไม่สร้าง period/audit ซ้ำ. Reload context หลัง mutation; แสดง 409 และเก็บร่างเมื่อ version เปลี่ยน ให้ผู้ดำเนินการตรวจข้อมูลล่าสุดก่อนใช้ version ใหม่.

Audit ภาคเปิดรับใช้ storage เดิม: StaffAccountAuditLog หรือ AdminAuditLog ตาม actor จริง action=`C04_CATALOG_CHANGE`, changes.operation=`OPEN_REQUEST_PERIOD|CLOSE_REQUEST_PERIOD`, resource_type=`coop_request_period`, before/after. Staff target_id เป็น UUID ภาคจริง (รวม UUID อ้างอิงเดิมกรณีภาคหาย); actor FK ไม่ปลอมข้ามตาราง. อ่านผ่าน program history ได้ทั้งสองหลักสูตร.

##### Eligibility และขอบเขต Approval

| Method | Endpoint | Request | Response / สิทธิ์ |
|---|---|---|---|
| GET | /api/staff/eligibility-reviews | query program?,academic_year?,evaluation?,review_status?,search?,page? | `{success:true,data:{rows,total,page,page_size,programs,years}}`; Staff/Admin อ่านคำร้องและผลประเมินตาม scope เดิม |
| GET | /api/staff/eligibility-reviews/:id | request UUID | `{success:true,data:{request,history,request_history,review_revision,review_status,read_only:true}}`; Staff/Admin |
| GET | /api/coop-requests/prerequisite-catalog | query academic_year? และ academic_period_id? | Student เจ้าของ JWT เท่านั้น; catalog อธิบายด้านล่าง |
| POST | /api/coop-requests/eligibility-preview | `{academic_year?,academic_period_id?,prerequisite_catalog_revision,prerequisite_courses:[{course_code,status,grade}]}` | Student; `{success:true,data:{status,gpax,courses,counts,reasons,criteria,can_submit,preliminary:true,submission_open,submission_message}}` |

C04 ไม่มี Staff Verify/Return/Approve endpoint ใหม่: ใช้คัดกรองอัตโนมัติและอ่านประวัติตามเอกสาร C04 ปัจจุบัน ส่วน T16/H06 ยังใช้ advisor/head scope/stage/decision guards เดิม. Super Admin ใช้ C04 APIs เท่า Staff ได้ครบ แต่ไม่ใช้ Student API โดยปลอม Student ID หรือปลอม Teacher/Head เพื่อข้าม workflow. ผล verify/return ในประวัติเก่าเป็น read-only. Source เดิมอาจคืน can_submit=true สำหรับ pending_grades ใน S05 เมื่อเปิดรับ แต่ไม่ถือว่า eligible สำหรับการอนุมัติ; ดู Decision Required ใน A.6 ก่อนเปลี่ยนนโยบายนี้.

Student catalog data: `{program,gpax,courses,saved_results,grade_options,criteria,revision,schema_ready,criteria_years,criteria_academic_year,selection_required,period,periods,academic_period_id,academic_year,request_period_state,submission_open,submission_message,status,can_submit,message?}`. Criteria มี `{id,revision,academic_year,program,threshold,operator:'gt',gpax,courses}`; courses มีรหัส/ชื่อ/เกรดขั้นต่ำ/ลำดับ; saved_results ล็อกผลที่เคย verify ไว้ตาม logic เดิม. หน้าอื่นต้องไม่ส่ง Student.gpa/program/threshold/snapshot มาแทนค่าจาก DB.

coop.request_period เป็น setting กลางเดิม จึงเปลี่ยนบริบทหน้าที่อ่านภาคปัจจุบันด้วย เช่นปฏิทินนักศึกษา; ไม่ย้าย/ลบกิจกรรมหรือแก้ Public Calendar query. F06 source และ workflow กิจกรรม/กลุ่ม/การเผยแพร่คงเดิม. การปิดรับไม่แก้ภาคหรือ Snapshot ของคำร้องที่ยื่นแล้ว.

การเลือกปี: query ชัดเจน → ภาคที่ตั้งค่า coop.request_period → ปี Active เดียวของหลักสูตรเมื่อไม่มีภาคเปิดรับ; หากหลายปีไม่มีภาคให้เลือกเอง ไม่เลือกปีล่าสุด. ปีที่เลือกไม่ตรงปีเปิดรับยังตรวจได้แต่ `submission_open=false`. ไม่พบ Active set/courses ให้ configuration message; ปิดรับให้ submission_message แยกจาก API error. GET/Preview ไม่สร้าง Official Snapshot/Request/Academic History. GPAX ใช้ `>` เท่านั้นและค่าจาก DB. ปุ่มยื่นต้องผ่านทั้ง opening และผลประเมินปัจจุบัน.

S05 POST `/api/coop-requests` เดิมยังรับข้อมูลคำร้องเดิมพร้อม academic_period_id/prerequisite_catalog_revision/prerequisite_courses; **ไม่เพิ่ม academic_year ใน submission body**. Backend ใช้ configured period จริงและ Student.major/gpa จาก DB ตรวจ revision/verified grades/qualifications ซ้ำก่อนบันทึก Snapshot ใน transaction เดิม. เกณฑ์หรือภาคเปลี่ยนคืน409 ไม่ใช้ผล preview เก่าหรือสร้างคำร้องบางส่วน. การยกเลิกคำร้องและการอัปเดตผลวิชาการเดิมไม่ถูก opening gate ใหม่ขวาง.

Errors ที่เกี่ยวข้อง: 400 payload/เกรด/ปีผิด; 401 session หมดอายุ; 403 live actor/scope ไม่ผ่าน; 404 ไม่พบชุด/วิชา/คำร้อง; 409 `C04_STALE_REVISION`, `C04_COPY_SOURCE_CHANGED`, `C04_DELETE_REFERENCED`, `COOP_ACADEMIC_PERIOD_CHANGED`, `COOP_PREREQUISITE_CATALOG_CHANGED`, `COOP_ACADEMIC_RESULTS_CHANGED`; 503 `C04_PERIOD_SCHEMA_REQUIRED` หรือ schema unavailable. ไม่ถือ network/503 เป็นไม่มีเกณฑ์ และไม่ retry mutation ด้วย revision ใหม่อัตโนมัติ.

Activation สำหรับ existing database: ใช้ `backend/src/db/sql/c04-request-period-staff.sql` เท่านั้นก่อนเริ่ม Backend Source ใหม่นี้; Fresh schema ที่สร้างจาก Source นี้มี actor contract แล้ว ไม่รัน SQL ซ้ำ; เพิ่ม nullable Staff FK1ช่อง/ผ่อน updated_by ให้ CHECK เลือก actor จริง และจำกัด Staff ได้เฉพาะ coop.request_period. คง Admin FK เดิม ไม่มี table/trigger ใหม่หรือ DML. Fresh models+integrity ตรงกัน. ดู CMD/Manual Acceptance ใน Runbook A.6; Codex ไม่ Execute SQL/Tests/Browser/Build.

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
