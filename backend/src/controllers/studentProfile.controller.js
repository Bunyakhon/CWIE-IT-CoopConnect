const {
  Student,
  StudentFile,
  sequelize,
} = require("../models");
const fs = require("fs/promises");
const path = require("path");
const {
  resolveStoragePath,
  toStorageRelativePath,
} = require("../config/storage");
const { extractResumeText, normalizeResumeSections, isUsableResumeText } = require("../services/resumeText.service");
const { extractResumeWithOcr } = require("../services/resumeOcr.client");
const resumes = require('../services/studentResume.service').createStudentResumeService(require('../models'));

// All profile mutations use the same aggregate transaction/revision service.
const aggregateController = require("./studentProfileAggregate.controller");
const getStudentProfile = aggregateController.getProfile;
const upsertStudentProfile = aggregateController.saveProfile;
const updateStudentInfo = aggregateController.saveStudent;
const uploadProfileImage = aggregateController.uploadImage;
const getProfileImage = aggregateController.getImage;

const removeFileIfPresent = async (storagePath) => {
  if (!storagePath) {
    return;
  }

  try {
    const owner=storagePath.match(/^students\/([a-f0-9-]{36})\/resume\//i)?.[1];
    if(owner)await resumes.cleanup(owner,storagePath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
};

const uploadResume = async (req, res) => {
  const uploadedFile = req.file;
  let metadataCommitted = false;

  try {
    if (!uploadedFile) {
      return res.status(400).json({ message: "กรุณาแนบไฟล์ resume" });
    }

    const student = await Student.findByPk(req.user.id);

    if (!student) {
      await fs.unlink(uploadedFile.path).catch(() => {});
      return res.status(404).json({ message: "ไม่พบข้อมูลนักศึกษา" });
    }

    const newStoragePath = toStorageRelativePath(uploadedFile.path);
    const expectedPrefix = `students/${student.id}/resume/`;

    if (!newStoragePath.startsWith(expectedPrefix)) {
      await fs.unlink(uploadedFile.path).catch(() => {});
      return res.status(400).json({ message: "ตำแหน่งจัดเก็บไฟล์ไม่ถูกต้อง" });
    }
    const absolute=await require('../services/studentResume.service').ownedPath(student.id,newStoragePath);
    const bytes=await fs.readFile(absolute);
    if(bytes.length>10*1024*1024 || !bytes.subarray(0,5).equals(Buffer.from('%PDF-'))){
      await fs.unlink(absolute);return res.status(400).json({message:'รองรับเฉพาะไฟล์ PDF (application/pdf) ขนาดไม่เกิน 10MB'});
    }

    const originalName = (
      path.basename(uploadedFile.originalname.replace(/\\/g, "/")) || "resume.pdf"
    ).slice(0, 255);

    const { resume, previousStoragePath } = await sequelize.transaction(
      async (transaction) => {
        // Serialize first uploads too, when there is no Resume row to lock yet.
        await Student.findByPk(student.id, { attributes: ["id"], transaction, lock: transaction.LOCK.UPDATE });
        await require('../services/resumeBuilderSource.service').release(require('../models'),student.id,transaction,req.body?.builder_token,true);
        const existingResume = await StudentFile.findOne({
          where: {
            student_id: student.id,
            file_type: "resume",
          },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        const metadata = {
          original_name: originalName,
          storage_path: newStoragePath,
          mime_type: uploadedFile.mimetype,
          file_size: uploadedFile.size,
          extracted_text: null,
          extraction_method: null,
          extraction_status: "pending",
          extracted_at: null,
        };

        if (existingResume) {
          const previousPath = existingResume.storage_path;
          await existingResume.update(metadata, { transaction });
          return {
            resume: existingResume,
            previousStoragePath: previousPath,
          };
        }

        const createdResume = await StudentFile.create(
          {
            student_id: student.id,
            file_type: "resume",
            ...metadata,
          },
          { transaction },
        );

        return { resume: createdResume, previousStoragePath: null };
      },
    );
    // The managed transaction has committed; the DB now owns the uploaded file.
    metadataCommitted = true;

    if (
      previousStoragePath &&
      previousStoragePath !== newStoragePath &&
      previousStoragePath.startsWith(expectedPrefix)
    ) {
      try {
        await removeFileIfPresent(previousStoragePath);
      } catch (error) {
        console.error("REMOVE OLD RESUME ERROR:", error);
      }
    }

    let extracted = "";
    let extractionMethod = null;
    try {
      const pdfBytes = await fs.readFile(resolveStoragePath(newStoragePath));
      const nativeText = normalizeResumeSections(await extractResumeText(pdfBytes, { preserveLines: true }));
      if (isUsableResumeText(nativeText)) {
        extracted = nativeText;
        extractionMethod = "pdf_text";
      } else {
        const ocrText = normalizeResumeSections(await extractResumeWithOcr(pdfBytes));
        if (isUsableResumeText(ocrText)) {
          extracted = ocrText.slice(0, 20_000);
          extractionMethod = "ocr";
        }
      }
    } catch {
      // Extraction is supplemental; a safely stored resume remains usable as an upload.
    }

    const extractionStatus = extractionMethod ? "ready" : "failed";
    // Atomic compare-and-set: a replacement changes storage_path and resets
    // status to pending. An older extraction may never update that new file.
    const [updated] = await StudentFile.update({
      extracted_text: extractionMethod ? extracted.slice(0, 20_000) : null,
      extraction_method: extractionMethod,
      extraction_status: extractionStatus,
      extracted_at: extractionMethod ? new Date() : null,
    }, { where: { id: resume.id, student_id: student.id, file_type: "resume",
      storage_path: newStoragePath, extraction_status: "pending" } });

    if (!updated) {
      const latest = await StudentFile.findOne({ where: { student_id: student.id, file_type: "resume" },
        attributes: ["original_name", "mime_type", "file_size", "extraction_status", "extraction_method"] });
      return res.status(200).json({ message: "ผลอ่านข้อความนี้ถูกละเว้น เพราะ Resume หรือสถานะการประมวลผลเปลี่ยนแล้ว", superseded: true,
        resume: latest ? { original_name: latest.original_name, mime_type: latest.mime_type,
          file_size: Number(latest.file_size), extraction_status: latest.extraction_status,
          extraction_method: latest.extraction_method } : null });
    }

    return res.status(200).json({
      message: "อัปโหลด Resume สำเร็จ",
      resume: {
        original_name: resume.original_name,
        mime_type: resume.mime_type,
        file_size: Number(resume.file_size),
        extraction_status: extractionStatus,
        extraction_method: extractionMethod,
      },
    });
  } catch (error) {
    if (uploadedFile && !metadataCommitted) {
      await fs.unlink(uploadedFile.path).catch(() => {});
    }

    console.error("UPLOAD RESUME ERROR:", error);
    return res.status(error.status === 409 ? 409 : 500).json({ message: error.status === 409 ? error.message : "ไม่สามารถอัปโหลด Resume ได้" });
  }
};

module.exports = {
  getStudentProfile,
  getMyProfile: getStudentProfile,
  upsertStudentProfile,
  updateMyProfile: upsertStudentProfile,
  updateStudentInfo,
  uploadProfileImage,
  getProfileImage,
  uploadResume,
  getResume: resumeAction((req)=>resumes.get(req.user.id)),
  deleteResume: resumeAction((req)=>resumes.remove(req.user.id,req.body)),
  previewResume: resumeContent(false),
  downloadResume: resumeContent(true),
};

function resumeAction(action){return async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  try{res.json(await action(req));}catch(error){resumeError(error,res);}
};}
function resumeError(error,res){
  const code=error.original?.code || error.parent?.code;
  const status=['23503','55P03','40P01','40001'].includes(code)?409:error.code==='ENOENT'?404:[400,403,404,409].includes(error.status)?error.status:503;
  res.status(status).json({message:code==='23503'?'Resume นี้มีข้อมูลอ้างอิงที่ต้องรักษา จึงยังลบไม่ได้':code&&status===409?'Resume กำลังถูกแก้ไข กรุณาโหลดใหม่':status===503?'ยังจัดการไฟล์ Resume ไม่สำเร็จ กรุณาลองใหม่':status===404?'ไม่พบไฟล์ Resume':error.message});
}
function resumeContent(download){return async(req,res)=>{
  res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'"});
  try{
    const file=await resumes.file(req.user.id,req.query.id,req.query.version);
    res.type('application/pdf');
    if(download)res.download(file.path,file.name,{headers:{'Content-Type':'application/pdf'}},error=>{if(error&&!res.headersSent)resumeError(error,res);});
    else{res.attachment(file.name);res.type('application/pdf');res.set('Content-Disposition',res.get('Content-Disposition').replace(/^attachment/,'inline'));res.sendFile(file.path,error=>{if(error&&!res.headersSent)resumeError(error,res);});}
  }catch(error){resumeError(error,res);}
};}
