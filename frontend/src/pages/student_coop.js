import { mountResumeBuilder } from './resumeBuilder.js';
import { mountStudentResume } from './studentResume.js';
import { jobCapacityNode } from './jobCapacityView.js';
import { revealNavigationItem } from "../ui/navigationScroll.js";
import { mountCoopDocumentStatus } from './coopDocumentStatus.js';
import { getMyCoopDocumentContent } from '../api/coopRequest.api.js';
import { mountStudentSidebar } from './studentSidebar.js';
import { populateJobCategorySelect } from '../data/jobCategories.js';
import { createMentorStatusSync } from "./studentMentorSync.js";
import { mountTopicExams } from './coopTopicExams.js';
import { mountStudentFinalExam } from './coopFinalExamReaders.js';
import { studentTopicExamView } from './studentCoopProjectView.js';
import { mountStudentProjectLinks } from './studentProjectLinks.js';
import { supportsStudentDashboard, canUseCoopFeatures, canOpenStudentPanel, applyStudentDashboardAccess } from "./studentDashboardAccess.js";
import { mountStudentOverview } from "./studentOverview.js";
import { renderProfileAdvisors } from "./studentProfileAdvisors.js";
import { mountStudentAnnualCalendar } from './coopAnnualSchedule.js';
import { getActivitySchedule } from '../api/coopActivities.api.js';
import { mountStudentGoogleAccount } from "./studentGoogleAccount.js";
import { renderAccountProfile, accountProfileState } from "./studentAccountOverview.js";
import { MAX_PERSON_NAME_LENGTH, isThaiPersonName } from "../validators/personName.js";
import { initStudentInternshipLog } from "./studentInternshipLog.js";
import { initStudentSupervision } from "./studentSupervision.js";
import { StudentProfileDraft, readProfileInputs, writeProfileInputs, PROFILE_INPUTS } from "./studentProfileDraft.js";
import { mountStudentProfileWorkspace } from "./studentProfileWorkspace.js";
import { mountStudentProfilePdfImport } from "./studentProfilePdfImport.js";
import { profileMessage, profileFieldError, clearProfileFieldError, clearProfileErrors, notifyProfileChange, profileModalFocus } from "./studentProfileFeedback.js";
import { getCurrentStudent } from "../api/auth.api.js";
import { getStudentToken, clearStudentSession, updateStoredStudent, subscribeStudentSession } from "../auth/studentAuthStorage.js";
import { getMyJobMatches, getMyJobMatchingSource, getPublishedJobs } from "../api/jobMatching.api.js";
import { createJobCard, renderMatchingAnalysis, semanticStatusLabel } from "./studentJobRecommendations.js";
import { mountStudentCompanyDirectory } from './studentCompanyDirectory.js';
import { mountStudentPlacementWorkspace } from './studentPlacementWorkspaces.js';
import { mountStudentPlacementTabs } from './studentPlacementTabs.js';
import { studentPlacementRequest } from '../api/studentPlacement.api.js';
import { addressOptions } from "./studentProfileAddress.js";
import {
  getMyStudentProfile,
  getStudentProfileImage,
  updateMyStudentProfile,
  updateStudentInfo,
  uploadStudentProfileImage,
  deleteStudentProfileImage,
} from "../api/studentProfile.api.js";
import { getTeachers } from "../api/teacher.api.js";
import { getMyCompanyEvaluation, saveMyCompanyEvaluation } from "../api/studentCoop.api.js";
import { initCompanyEvaluation } from "./studentCompanyEvaluation.js";
import { getMyCoopProject, saveMyCoopProject, getMyProjectAdvisorRequest, getProjectAdvisorTeachers, requestMyProjectAdvisor, getMyCoopProjectFiles, uploadMyCoopProjectFile, previewMyCoopProjectFile } from "../api/studentCoop.api.js";
import { getMyProjectAdvisorLifecycle, confirmMyProjectAdvisor, projectAdvisorExpectedPending, getStudentMentorSnapshot, resendStudentMentorVerification, createStudentMentor, updateStudentMentor, deleteStudentMentor } from "../api/studentCoop.api.js";
import {
  cancelCoopRequest,
  createCoopRequest,
  searchCompanies,
  checkCompanyDuplicate,
  getPublishedJobPostingForCoopRequest,
  getCoopRequestById,
  getCoopPrerequisiteCatalog,
  previewCoopEligibility,
  getMyCoopRequests,
  getClassAdvisorReadiness,
  getDepartmentHead,
} from "../api/coopRequest.api.js";
import { renderEligibility, ELIGIBILITY_LABELS } from './coopEligibilityView.js';
import { mountContentModal, setButtonLoading, showActionModal, showConfirmModal, showToast } from "../ui/feedback.js";
import { readWithRecovery } from "../api/readWithRecovery.js";
import { academicSummaryNode, mountAcademicCourses } from './coopAcademicCourses.js';
import '../styles/coop_academic.css';

console.log("KIWI student cooperative dashboard loaded");

const companyEvaluation = initCompanyEvaluation({ document, getEvaluation: getMyCompanyEvaluation, saveEvaluation: saveMyCompanyEvaluation, showToast, setButtonLoading, formatDate });
const topicExams = mountTopicExams({ document, container: document.getElementById('co09Student'), view: studentTopicExamView });
const finalExam = mountStudentFinalExam({ document, root: document.getElementById('studentFinalExam'), isLive: () => !!projectContext() && document.getElementById('panel-coop')?.classList.contains('active') });
const studentOverview = mountStudentOverview({ document, list: getMyCoopRequests, getToken: getStudentToken, statusLabel: value => getCoopRequestStatusMeta(value).label, formatDate, navigate: id => navigateDashboardPanel(id) });
let jobBrowserCompanyId = null;
let studentActivities = null;
const placementUnauthorized = () => { clearAuthentication(); redirectToLogin(); };
const placementWorkspaces = {
  'panel-work-location': mountStudentPlacementWorkspace({ root: document.getElementById('panel-work-location'), kind: 'work-location', request: studentPlacementRequest, getToken: getStudentToken, onUnauthorized: placementUnauthorized, onOpenRequest: () => navigateDashboardPanel('panel-request') }),
  'panel-company-recommendation': mountStudentPlacementWorkspace({ root: document.getElementById('panel-company-recommendation'), kind: 'company-recommendation', request: studentPlacementRequest, getToken: getStudentToken, onUnauthorized: placementUnauthorized, onOpenRequest: () => navigateDashboardPanel('panel-request') }),
};
const resumeBuilder = mountResumeBuilder({ root: document.getElementById('resumeBuilder'), getToken: getStudentToken, onUnauthorized: placementUnauthorized });
const placementTabs = mountStudentPlacementTabs({ document, onNavigate: id => navigateDashboardPanel(id) });
mountStudentSidebar({ document });
const studentCompanyWorkspace = mountStudentCompanyDirectory({ document, request: studentPlacementRequest, getToken: getStudentToken,
  canWrite: () => canUseCoopFeatures(currentStudent), onUnauthorized: placementUnauthorized,
  onBrowse: company => { if (company !== undefined) jobBrowserCompanyId = company?.id || null; resetJobBrowser(); return loadJobBrowser(1); },
  onJobRequest: button => handleJobRequestClick({ target: button }, { fallbackFocus: document.querySelector('#panel-job-matching h2') }),
});
function hasUnsavedPlacementWork() { return resumeBuilder.hasChanges() || Object.values(placementWorkspaces).some(workspace => workspace.hasChanges()) || dailyLogWorkspace?.hasChanges() || mentorModal?.classList.contains('open'); }
function clearPlacementWorkspaces() { studentActivities?.dispose(); studentActivities = null; resumeBuilder.reset(); currentDocumentTracking?.dispose(); detailDocumentTracking?.dispose(); currentDocumentTracking = null; detailDocumentTracking = null; studentCompanyWorkspace.reset(); dailyLogWorkspace?.reset(); Object.values(placementWorkspaces).forEach(workspace => workspace.reset()); evaluationTabVisited = false; jobBrowserCompanyId = null; invalidateJobMatchingSource(); resetJobBrowser(); resetResumeSelection(); }

// ==============================
// Elements
// ==============================

const userNameDisplay =
  document.getElementById("userNameDisplay");

const overviewGreeting =
  document.getElementById("overviewGreeting");

const logoutBtn =
  document.getElementById("logoutBtn");
let studentLogoutInProgress = false;
let studentLogoutCompleted = false;
let studentLogoutConfirmationOpen = false;

// ==============================
// Profile - Student
// ==============================

const profileFullName =
  document.getElementById("profileFullName");


const profileStudentId =
  document.getElementById("profileStudentId");

const profileEmail =
  document.getElementById("profileEmail");

const profileFirstName =
  document.getElementById("profileFirstName");

const profileLastName =
  document.getElementById("profileLastName");

const profileStudentIdDetail =
  document.getElementById("profileStudentIdDetail");

const profileEmailDetail =
  document.getElementById("profileEmailDetail");

const profileMajor =
  document.getElementById("profileMajor");

const profileYear =
  document.getElementById("profileYear");

const profileGpa =
  document.getElementById("profileGpa");

const profileTrack =
  document.getElementById("profileTrack");


// ==============================
// Profile - StudentProfile
// ==============================













const profileFatherName =
  document.getElementById("profileFatherName");

const profileFatherAge =
  document.getElementById("profileFatherAge");

const profileFatherOccupation =
  document.getElementById("profileFatherOccupation");

const profileMotherName =
  document.getElementById("profileMotherName");

const profileMotherAge =
  document.getElementById("profileMotherAge");

const profileMotherOccupation =
  document.getElementById("profileMotherOccupation");

const profileParentAddress =
  document.getElementById("profileParentAddress");

const profileParentPhone =
  document.getElementById("profileParentPhone");

const profileEmergencyName =
  document.getElementById("profileEmergencyName");

const profileEmergencyRelation =
  document.getElementById("profileEmergencyRelation");

const profileEmergencyAddress =
  document.getElementById("profileEmergencyAddress");

const profileEmergencyPhone =
  document.getElementById("profileEmergencyPhone");

// ==============================
// Profile Edit Modal
// ==============================

let currentStudentProfile = null;
let studentProfileRevision = null;
let studentInfoRevision = null;
let hasLoadedStudentProfile = false;
let studentProfileDraft = null;
let studentProfileLoadSequence = 0;
let currentStudent = null;
let selectedProfileImageFile = null;
let selectedProfileImageRevision = null;
let profileImageObjectUrl = null;
let selectedProfileImageObjectUrl = null;
let profileImageLoadSequence = 0;
let profileImageSessionToken = null;

const profileEditModal =
  document.getElementById("profileEditModal");

const closeProfileEditModal =
  document.getElementById("closeProfileEditModal");

const cancelProfileEditBtn =
  document.getElementById("cancelProfileEditBtn");

const saveProfileBtn =
  document.getElementById("saveProfileBtn");

const profileEditMessage =
  document.getElementById("profileEditMessage");

const studentInfoForm = document.getElementById("studentInfoForm");
const studentFirstNameInput = document.getElementById("studentFirstNameInput");
const studentLastNameInput = document.getElementById("studentLastNameInput");
const studentIdInput = document.getElementById("studentIdInput");
const studentEmailInput = document.getElementById("studentEmailInput");
const studentMajorInput = document.getElementById("studentMajorInput");
const studentYearLevelInput = document.getElementById("studentYearLevelInput");
const studentGpaInput = document.getElementById("studentGpaInput");
const studentAdvisorInput = document.getElementById("studentAdvisorInput");
const studentInfoMessage = document.getElementById("studentInfoMessage");
const profileAvatarButton = document.getElementById("profileAvatarButton");
const profileAvatarImage = document.getElementById("profileAvatarImage");
const profileAvatarPlaceholder = document.getElementById("profileAvatarPlaceholder");
const navProfileImage = document.getElementById("navProfileImage");
const navProfileImagePlaceholder = document.getElementById("navProfileImagePlaceholder");
const modalProfileImage = document.getElementById("modalProfileImage");
const modalProfileImagePlaceholder = document.getElementById("modalProfileImagePlaceholder");
const profileImageEditorSection = document.getElementById("profileImageEditorSection");
const profileImageInput = document.getElementById("profileImageInput");
const uploadProfileImageBtn = document.getElementById("uploadProfileImageBtn");
const removeProfileImageBtn = document.getElementById("removeProfileImageBtn");
const profileImageMessage = document.getElementById("profileImageMessage");
const profilePanel = document.getElementById("panel-profile");
const profileLoadMessage = document.getElementById("profileLoadMessage");

let isStudentInfoSaving = false;
let isTeacherDirectoryLoaded = false;
let hasAdvisorSelectionChanged = false;
let isProfileImageUploading = false;
let isStudentProfileSaving = false;
let studentGoogleAccount;
let dailyLogWorkspace = null, studentSupervisionWorkspace = null;

// ==============================
// Authentication
// ==============================

let studentAuthenticationRead = null;
let studentAuthenticationReadFailed = false;
function loadStudentSection(label, token, load, statusElement) {
  const live = () => Boolean(token) && token === getStudentToken() && !studentLogoutCompleted;
  return Promise.resolve().then(() => live() && load()).catch(error => {
    if (!live()) return;
    console.error('Student section initialization failed:', label, error?.name, error?.status || '');
    const message = `โหลด${label}ไม่สำเร็จ`;
    if (statusElement) {
      statusElement.setAttribute('aria-busy', 'false');
      statusElement.textContent = message;
    } else showToast(message, 'error');
  });
}
function checkAuthentication() {
  if (studentAuthenticationRead) return studentAuthenticationRead;
  studentAuthenticationRead = readAuthentication().finally(() => { studentAuthenticationRead = null; });
  return studentAuthenticationRead;
}

async function readAuthentication() {
  studentAuthenticationReadFailed = false;
  if (studentLogoutCompleted) { redirectToLogin(); return; }
  const token = getStudentToken();
  studentOverview.clear();
  let authenticated = false;

  if (!token) {
    revokeStudentProjectSession();
    redirectToLogin();
    return;
  }

  try {
    const result = await readWithRecovery(getCurrentStudent, () => token === getStudentToken() && !studentLogoutCompleted);
    if (getStudentToken() !== token) { handleStudentSessionChange(); return; }

    if (!result.data) {
      throw new Error(
        "ไม่พบข้อมูลนักศึกษา"
      );
    }

    const student = result.data;

    // Admit only Co-op after live backend verification; shared workflows stay intact.
    if (!supportsStudentDashboard(student)) {

      clearAuthentication();

      window.location.href =
        "/login.html";

      return;
    }

    updateStoredStudent(student, token);
    authenticated = true;

    // แสดงข้อมูลจาก students
    renderStudent(student);
    applyStudentDashboardAccess(document, student);
    void loadStudentSection('ภาพรวมนักศึกษา', token, () => studentOverview.load(student), document.getElementById('coopOverviewStatus'));
    if (!canOpenStudentPanel(student, document.querySelector(".content-panel.active")?.id)) activateDashboardPanel("panel-overview");
    void loadStudentSection('ข้อมูลบัญชี Google', token, () => {
      studentGoogleAccount ||= mountStudentGoogleAccount({ document });
      if (document.getElementById("panel-google-account")?.classList.contains("active")) return studentGoogleAccount?.load();
    });
    void loadStudentSection('ประวัตินักศึกษา', token, async () => {
      const studentProfile = await loadStudentProfile();
      if (token === getStudentToken() && !studentLogoutCompleted) await loadTeachers(studentProfile?.advisor_teacher_id);
    }, profileLoadMessage);
    if (canUseCoopFeatures(student)) {
      void loadStudentSection('บันทึกการปฏิบัติงาน', token, () => {
        dailyLogWorkspace ||= initStudentInternshipLog({ onOverview: (data, ownerToken) => studentOverview.acceptLogs(data, ownerToken) });
      }, document.getElementById('dailyStatus'));
      void loadStudentSection('นัดนิเทศ', token, () => {
        if (studentSupervisionWorkspace) return studentSupervisionWorkspace.load({ force: true });
        studentSupervisionWorkspace = initStudentSupervision({ onOverview: (data, ownerToken) => studentOverview.acceptSupervision(data, ownerToken) });
      }, document.getElementById('studentSupervisionStatus'));
      void loadStudentSection('ข้อมูลโครงการสหกิจศึกษา', token, () => {
        if (!startStudentProjectSession(token)) return;
        if (document.getElementById('panel-coop')?.classList.contains('active')) return loadStudentCoopProjectSections();
        return loadProjectAdvisorRequest();
      }, projectMessage);
    }
    return !studentLogoutCompleted && getStudentToken() === token;
  } catch (error) {
    if (getStudentToken() !== token) { handleStudentSessionChange(); return; }
    if (error.status === 401 || (!authenticated && [403, 404].includes(error.status))) {
      revokeStudentProjectSession();
      clearStudentSession({ expectedToken: token });
      redirectToLogin();
      return;
    }
    // Offline/timeout/5xx cannot prove the session invalid. Keep credentials and
    // drafts; do not render the cached account before backend verification.
    studentAuthenticationReadFailed = true;
    if (!authenticated) {
      studentOverview.accountUnavailable();
      setText(userNameDisplay, 'ยังตรวจสอบบัญชีไม่ได้');
    }
    showToast(authenticated ? "ยังโหลดข้อมูลไม่ครบ ระบบจะตรวจเมื่อกลับมาเปิดหน้านี้" : "ยังตรวจสอบการเข้าสู่ระบบไม่ได้ ระบบจะตรวจเมื่อกลับมาเปิดหน้านี้", "error");
  }
}

// ==============================
// Load Student Profile
// ==============================

async function loadStudentProfile() {
  const loadSequence = typeof studentProfileLoadSequence === "number" ? ++studentProfileLoadSequence : null;
  const token = getStudentToken();
  setProfileLoading(true);
  profilePanel.dataset.loadState = "loading";
  accountProfileState(document, "loading");
  showMessage(profileLoadMessage, "กำลังโหลดข้อมูลประวัตินักศึกษา...", "loading");

  try {
    const result = await readWithRecovery(getMyStudentProfile, () => token === getStudentToken() && loadSequence === studentProfileLoadSequence);
    if (loadSequence !== null && loadSequence !== studentProfileLoadSequence) return null;
    if (!token || token !== getStudentToken()) return null;

    if (!result.student) {
      throw new Error(
        "ไม่พบข้อมูลประวัตินักศึกษา"
      );
    }
    profileImageSessionToken = token;

    // Capture against the previous snapshot before renderStudent changes it.
    const academicDraft = typeof captureStudentInfoDraft === "function" ? captureStudentInfoDraft() : null;
    // แสดงข้อมูลพื้นฐานจาก students อีกครั้ง
    renderStudent(result.student);

    // Capture at response time so edits made during the request are also retained.
    currentStudent = result.student;
    syncCoopPrerequisiteProgram();
    populateStudentInfoForm(result.student);
    if (typeof restoreStudentInfoDraft === "function") restoreStudentInfoDraft(academicDraft);

    // เก็บข้อมูล student_profiles ปัจจุบัน
    currentStudentProfile =
      result.student.profile || null;
    studentProfileRevision = result.profile_revision || null;
    if (typeof studentInfoRevision !== "undefined" && !academicDraft) studentInfoRevision = studentProfileRevision;
    hasLoadedStudentProfile = Boolean(studentProfileRevision);
    if (typeof profileWorkspace !== "undefined") profileWorkspace?.acceptSnapshot(result);
    if (typeof studentProfileDraft !== "undefined" && studentProfileDraft
      && !studentProfileDraft.hasChanges(readProfileInputs(document))) {
      fillProfileEditForm(currentStudentProfile);
      studentProfileDraft = new StudentProfileDraft(readProfileInputs(document), studentProfileRevision);
    }

    // Re-render once the profile is available so its prefix is included in the name.
    renderStudent(currentStudent);

    // แสดงข้อมูลจาก student_profiles
    renderStudentProfile(
      currentStudentProfile
    );

    if (currentStudentProfile) {
      clearMessage(profileLoadMessage);
    } else {
      showMessage(profileLoadMessage, "ยังไม่มีรายละเอียดประวัติเพิ่มเติม", "info");
    }

    profilePanel.dataset.loadState = "ready";
    await loadProfileImage(Boolean(result.student.profile_image));

    return result.student;
  } catch (error) {
    console.error(
      "LOAD STUDENT PROFILE ERROR:",
      profileRequestDiagnostic(error)
    );

    if (loadSequence !== null && loadSequence !== studentProfileLoadSequence) return null;
    // A failed refresh must not turn an existing profile/draft into an empty form.
    accountProfileState(document, "error");
    profilePanel.dataset.loadState = "error";

    if (error.status === 401) {
      clearAuthentication();
      redirectToLogin();
      return null;
    }

    showMessage(
      profileLoadMessage,
      error.message || "ไม่สามารถโหลดข้อมูลประวัตินักศึกษาได้",
      "error"
    );

    return null;
  } finally {
    if (loadSequence === null || loadSequence === studentProfileLoadSequence) setProfileLoading(false);
  }
}

function setProfileLoading(isLoading) {
  profilePanel?.classList.toggle("is-loading", isLoading);
  profilePanel?.classList.toggle("is-ready", !isLoading);
  profilePanel?.setAttribute("aria-busy", String(isLoading));
  // Empty startup controls are not a draft. Enable academic entry only after
  // the first aggregate snapshot supplied the revision used by its write API.
  for (const input of [studentFirstNameInput, studentLastNameInput, studentMajorInput, studentYearLevelInput, studentGpaInput]) {
    if (input) input.disabled = !hasLoadedStudentProfile;
  }
  const academicSave = document.getElementById("saveStudentInfoBtn");
  if (academicSave) academicSave.disabled = !hasLoadedStudentProfile || isStudentInfoSaving;
  notifyProfileChange(document);
}

// Inputs stay mounted; the documents tab refreshes through the draft-preserving loader.
const profileTabControllers = new WeakMap();
function initProfileTabs(tablist, defaultTabId, onSelect = () => {}) {
  if (!tablist) return null;
  if (profileTabControllers.has(tablist)) return profileTabControllers.get(tablist);
  const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
  const controller = {
    activeId: defaultTabId,
    select(id, focus = false) {
      const selected = tabs.find(tab => tab.id === id);
      if (!selected) return;
      controller.activeId = id;
      for (const tab of tabs) {
        const active = tab === selected;
        tab.setAttribute("aria-selected", String(active));
        tab.setAttribute("tabindex", active ? "0" : "-1");
        tab.classList.toggle("is-active", active);
        const content = document.getElementById(tab.getAttribute("aria-controls"));
        if (content) content.hidden = !active;
      }
      if (tablist.id === "studentProfileTabs") {
        const shortcuts = document.querySelectorAll('[data-profile-section]');
        for (const shortcut of shortcuts) {
          const panel = document.getElementById(shortcut.dataset.profileSection)?.closest('[role="tabpanel"]');
          shortcut.hidden = panel?.id !== selected.getAttribute("aria-controls");
        }
        const navigation = document.querySelector("#panel-profile .profile-section-nav");
        if (navigation) navigation.hidden = ![...shortcuts].some(shortcut => !shortcut.hidden);
      }
      if (focus) selected.focus();
      if (focus) selected.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      onSelect(id);
    },
  };
  for (const tab of tabs) {
    tab.addEventListener("click", () => controller.select(tab.id));
    tab.addEventListener("keydown", event => {
      const index = tabs.indexOf(tab);
      const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
        : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
        : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
      if (next === null) return;
      event.preventDefault(); controller.select(tabs[next].id, true);
    });
  }
  profileTabControllers.set(tablist, controller);
  controller.select(defaultTabId);
  return controller;
}
const studentProfileTabs = initProfileTabs(document.getElementById("studentProfileTabs"), "profilePersonalTab", id => {
  if (id === "profileDocumentsTab") profileWorkspace?.refreshDocuments();
});
let profilePdfImport = null;
const profileWorkspace = typeof mountStudentProfileWorkspace === "function" ? mountStudentProfileWorkspace({
  document, reload: loadStudentProfile,
  prepareLegacy: prepareUnifiedLegacyDraft,
  beginMutation: () => { ++studentProfileLoadSequence; },
  reveal: revealProfileSection,
  syncLegacyProfile: syncProfileModalDraft,
  rebaseLegacy: rebaseUnifiedLegacyDraft,
  externalBusy: () => isStudentProfileSaving || isStudentInfoSaving || isProfileImageUploading || profilePdfImport?.busy,
  onSnapshot: result => { profilePdfImport?.acceptSnapshot(result); renderAccountProfile(document, result); syncProfileModalDraft(); },
  onUnauthorized: () => { clearAuthentication(); redirectToLogin(); },
  onCommit: applyProfileWorkspaceCommit,
}) : null;
let profileOutcome = "ready";
const profileFocus = profileModalFocus(profileEditModal, document.getElementById("profileChangePhoto"));
function refreshProfileSaveState() {
  const age = document.getElementById("editAge");
  if (age) { const birthDate = profileWorkspace?.profileValues().birth_date; age.value = birthDate ? calculateAge(birthDate) : ""; }
  const target = document.getElementById("profileSaveState");
  if (!target) return;
  const saving = isStudentInfoSaving || isStudentProfileSaving || isProfileImageUploading || profileWorkspace?.busy || profilePdfImport?.busy;
  if (saveProfileBtn) saveProfileBtn.disabled = saving || !hasLoadedStudentProfile;
  const dirty = hasUnsavedStudentProfile();
  const loadFailed = profilePanel?.dataset.loadState === "error";
  const review = document.getElementById("profileReviewAll");
  if (review) { review.hidden = !profileWorkspace?.hasConflict; review.disabled = saving; }
  for (const id of ["profileSaveAll", "profileSaveAllTop"]) {
    const control = document.getElementById(id);
    if (control) control.disabled = saving || !hasLoadedStudentProfile;
  }
  profileWorkspace?.refreshControls();
  const imageSessionReady = !!profileImageSessionToken && profileImageSessionToken === getStudentToken();
  if (uploadProfileImageBtn) uploadProfileImageBtn.disabled = saving || !hasLoadedStudentProfile || !imageSessionReady || !selectedProfileImageFile;
  if (removeProfileImageBtn) removeProfileImageBtn.disabled = saving || !hasLoadedStudentProfile || !imageSessionReady || !currentStudent?.profile_image;
  const state = profileWorkspace?.savingProfile || isStudentInfoSaving || isStudentProfileSaving ? "saving" : saving ? "working"
    : loadFailed ? "load-error" : profileWorkspace?.hasConflict ? "conflict" : profileWorkspace?.saveFailed ? "error" : profileOutcome === "error" ? "attention"
    : !hasLoadedStudentProfile ? "loading" : dirty ? "unsaved" : profileOutcome === "saved" ? "saved" : "ready";
  target.dataset.state = state;
  target.textContent = { saving: "กำลังบันทึก", working: "กำลังดำเนินการ", conflict: "ข้อมูลขัดแย้ง · โปรดตรวจฉบับล่าสุด", error: "บันทึกไม่สำเร็จ · Draft ยังอยู่", "load-error": "โหลดไม่สำเร็จ · ลองอีกครั้งได้", attention: "โปรดตรวจข้อความแจ้งเตือน", loading: "กำลังโหลดประวัติ", unsaved: "มีข้อมูลที่ยังไม่บันทึก", saved: "บันทึกแล้ว", ready: "ข้อมูลพร้อมแก้ไข" }[state];
  for (const id of ["profileSaveActionState", "profileSaveTopState"]) {
    const actionState = document.getElementById(id);
    if (actionState) { actionState.dataset.state = state; actionState.textContent = target.textContent; }
  }
}
document.addEventListener("student-profile-state", event => {
  if (event.detail?.outcome) profileOutcome = event.detail.outcome;
  queueMicrotask(refreshProfileSaveState);
});
for (const type of ["input", "change"]) document.addEventListener(type, event => {
  if (!profilePanel?.contains(event.target) && !profileEditModal?.contains(event.target)) return;
  if (profilePanel?.contains(event.target) && PROFILE_INPUTS[event.target.name]) {
    setInputElementValue(document.getElementById(PROFILE_INPUTS[event.target.name]), event.target.value);
  } else if (profileEditModal?.contains(event.target)) {
    const field = Object.keys(PROFILE_INPUTS).find(key => PROFILE_INPUTS[key] === event.target.id);
    if (field) profileWorkspace?.setProfileField(field, event.target.value);
  }
  clearProfileFieldError(event.target);
  profileOutcome = "edit";
  if (document.getElementById("profileEditForm")?.contains(event.target)) showMessage(profileEditMessage, "รูปโปรไฟล์ใช้ปุ่มอัปโหลดรูปเพื่อบันทึกแยก", "info");
  queueMicrotask(refreshProfileSaveState);
});
profilePdfImport = typeof mountStudentProfilePdfImport === "function" ? mountStudentProfilePdfImport({
  document, getSnapshot: () => profileWorkspace?.snapshot,
  externalBusy: () => isStudentProfileSaving || isStudentInfoSaving || isProfileImageUploading || profileWorkspace?.busy,
  onUnauthorized: () => { clearAuthentication(); redirectToLogin(); },
  onCommit: (result, revision) => { profileWorkspace?.acceptSnapshot(result, { ownRevision: revision }); applyProfileWorkspaceCommit(result, revision); },
}) : null;
function revealProfileSection(element) {
  const panel = element?.closest('[role="tabpanel"]');
  if (panel?.id) {
    const tab = document.querySelector('#studentProfileTabs [aria-controls="' + panel.id + '"]');
    if (tab) { if (profileEditModal?.classList.contains("open")) closeProfileModal(); studentProfileTabs?.select(tab.id); }
  }
  element?.scrollIntoView?.({ block: "center" });
}
document.querySelectorAll('[data-profile-section]').forEach(button => button.addEventListener("click", () => {
  const section = document.getElementById(button.dataset.profileSection);
  revealProfileSection(section); section?.querySelector("input, select, textarea")?.focus();
}));
function rebaseUnifiedLegacyDraft() {
  const target = document.getElementById("profileAcademicConflict");
  if (target) {
    target.replaceChildren();
    for (const [field, input, label] of [["first_name", studentFirstNameInput, "ชื่อ"], ["last_name", studentLastNameInput, "นามสกุล"],
      ["major", studentMajorInput, "สาขา"], ["year_level", studentYearLevelInput, "ชั้นปี"], ["gpa", studentGpaInput, "GPA สะสม"], ["advisor_teacher_id", studentAdvisorInput, "อาจารย์ที่ปรึกษาประจำชั้น"]]) {
      const mine = input.value.trim(), latest = String(currentStudent?.[field] ?? "").trim();
      if (mine === latest || field === "gpa" && mine && latest && Number(mine) === Number(latest)) continue;
      const item = document.createElement("p");
      const value = field === "advisor_teacher_id" ? input.selectedOptions?.[0]?.textContent || "ยังไม่กำหนด" : mine || "ว่าง";
      const stored = field === "advisor_teacher_id" ? formatTeacherName(currentStudent?.advisorTeacher) : latest || "ว่าง";
      item.textContent = label + " · ค่าที่คุณแก้: " + value + " · ฉบับล่าสุด: " + stored; target.append(item);
    }
    target.hidden = !target.children.length;
  }
  studentInfoRevision = studentProfileRevision;
  if (studentProfileDraft) studentProfileDraft.revision = studentProfileRevision;
}
function syncProfileModalDraft() {
  if (!studentProfileDraft || !profileWorkspace?.snapshot) return;
  fillProfileEditForm(profileWorkspace.snapshot.profile);
  studentProfileDraft = new StudentProfileDraft(readProfileInputs(document), profileWorkspace.snapshot.profile_revision);
  writeProfileInputs(document, profileWorkspace.profileValues());
}
function prepareUnifiedLegacyDraft() {
  const controls = { first_name: studentFirstNameInput, last_name: studentLastNameInput, major: studentMajorInput,
    year_level: studentYearLevelInput, gpa: studentGpaInput, advisor_teacher_id: studentAdvisorInput };
  const sentStudent = Object.fromEntries(Object.entries(controls).map(([key, input]) => [key, input.value]));
  const student = prepareStudentInfoPatch();
  if (!student) { revealProfileSection(studentInfoForm); studentInfoForm?.querySelector('[aria-invalid="true"]')?.focus(); throw new Error("โปรดแก้ไขข้อมูลนักศึกษาที่ระบุ"); }
  const sentProfile = studentProfileDraft ? readProfileInputs(document) : null;
  // Modal inputs mirror the inline drafts, which validate and save these fields.
  // Keeping one owner for each field prevents stale modal values overwriting a
  // section that was explicitly reviewed or discarded in the unified editor.
  const revisions = [];
  if (Object.keys(student).length) revisions.push(studentInfoRevision);
  return { student, revisions, accept(result) {
    document.getElementById("profileAcademicConflict")?.replaceChildren();
    const laterStudent = Object.fromEntries(Object.entries(controls).map(([key, input]) => [key, input.value]));
    currentStudent = result.student; currentStudentProfile = result.profile;
    populateStudentInfoForm(result.student);
    for (const [key, value] of Object.entries(laterStudent)) if (value !== sentStudent[key]) controls[key].value = value;
    hasAdvisorSelectionChanged = (studentAdvisorInput.value || null) !== (result.student.advisor_teacher_id || null);
    studentInfoRevision = result.profile_revision;
    if (studentProfileDraft) {
      const laterProfile = readProfileInputs(document); fillProfileEditForm(result.profile);
      writeProfileInputs(document, studentProfileDraft.acceptSaved(readProfileInputs(document), result.profile_revision, sentProfile, laterProfile));
    }
  } };
}
function applyProfileWorkspaceCommit(result, previousRevision) {
  ++studentProfileLoadSequence;
  setProfileLoading(false);
  clearMessage(profileLoadMessage);
  const academicDraft = captureStudentInfoDraft();
  const modalRaw = studentProfileDraft ? readProfileInputs(document) : null;
  const modalBaseline = studentProfileDraft ? { ...studentProfileDraft.baseline } : null;
  currentStudent = result.student; currentStudentProfile = result.profile;
  studentProfileRevision = result.profile_revision; hasLoadedStudentProfile = true;
  populateStudentInfoForm(currentStudent); restoreStudentInfoDraft(academicDraft);
  if (studentInfoRevision === previousRevision) studentInfoRevision = result.profile_revision;
  if (studentProfileDraft && studentProfileDraft.revision === previousRevision) {
    fillProfileEditForm(currentStudentProfile);
    const merged = studentProfileDraft.acceptSaved(readProfileInputs(document), result.profile_revision, modalBaseline, modalRaw);
    writeProfileInputs(document, merged);
    setInputValue("editAge", merged.birth_date ? calculateAge(merged.birth_date) : "");
  }
  if (selectedProfileImageRevision === previousRevision) selectedProfileImageRevision = result.profile_revision;
  if (studentInfoMessage?.textContent === "มีการแก้ไขที่ยังไม่บันทึก") clearMessage(studentInfoMessage);
  renderStudent(currentStudent); renderStudentProfile(currentStudentProfile); syncCoopPrerequisiteProgram();
}
document.querySelector('.sidebar-item[data-target="panel-profile"]')?.addEventListener("click", () => studentProfileTabs?.select("profilePersonalTab"));

function captureStudentInfoDraft() {
  if (!currentStudent || !studentInfoForm || (typeof hasLoadedStudentProfile !== "undefined" && !hasLoadedStudentProfile)) return null;
  const draft = { first_name: studentFirstNameInput.value, last_name: studentLastNameInput.value, major: studentMajorInput.value, year: studentYearLevelInput.value, gpa: studentGpaInput.value, advisor: studentAdvisorInput.value, advisorChanged: hasAdvisorSelectionChanged };
  draft.changedFields = [];
  for (const field of ["first_name", "last_name"]) {
    if (draft[field].trim() !== String(currentStudent[field] ?? "").trim()) draft.changedFields.push(field);
  }
  if (draft.major !== (currentStudent.major || "")) draft.changedFields.push("major");
  if (draft.year !== String(currentStudent.year_level ?? "")) draft.changedFields.push("year");
  if ((draft.gpa.trim() ? Number(draft.gpa) : null) !== (currentStudent.gpa == null ? null : Number(currentStudent.gpa))) draft.changedFields.push("gpa");
  if (draft.advisorChanged) draft.changedFields.push("advisor");
  return draft.changedFields.length ? draft : null;
}

function restoreStudentInfoDraft(draft) {
  if (!draft) return;
  const changed = new Set(draft.changedFields || ["major", "year", "gpa", "advisor"]);
  if (changed.has("first_name")) setInputElementValue(studentFirstNameInput, draft.first_name);
  if (changed.has("last_name")) setInputElementValue(studentLastNameInput, draft.last_name);
  if (changed.has("major")) setInputElementValue(studentMajorInput, draft.major);
  if (changed.has("year")) setInputElementValue(studentYearLevelInput, draft.year);
  if (changed.has("gpa")) setInputElementValue(studentGpaInput, draft.gpa);
  if (changed.has("advisor")) setInputElementValue(studentAdvisorInput, draft.advisor);
  hasAdvisorSelectionChanged = draft.advisorChanged;
}

// ==============================
// Render Student
// ==============================

function formatTeacherName(teacher) {
  if (!teacher) {
    return "-";
  }

  return [teacher.academic_title, teacher.first_name, teacher.last_name]
    .filter(Boolean)
    .join(" ") || "-";
}

function getStudentCode(student) {
  // The student code is authoritative only when read from students.student_id.
  // Email may legitimately begin with "s" and must never be used as a fallback.
  return String(student?.student_id || "").trim() || "-";
}

function populateStudentInfoForm(student) {
  if (!student) {
    return;
  }

  // Editing controls always show stored Thai fields, never the display fallback.
  setInputElementValue(studentFirstNameInput, student.first_name ?? "");
  setInputElementValue(studentLastNameInput, student.last_name ?? "");
  setInputElementValue(studentIdInput, getStudentCode(student));
  setInputElementValue(studentEmailInput, student.email);

  const major = student.major || "";
  if (
    studentMajorInput &&
    major &&
    !Array.from(studentMajorInput.options).some((option) => option.value === major)
  ) {
    const option = document.createElement("option");
    option.value = major;
    option.textContent = major;
    studentMajorInput.appendChild(option);
  }

  setInputElementValue(studentMajorInput, major);
  setInputElementValue(studentYearLevelInput, student.year_level ?? "");
  setInputElementValue(studentGpaInput, student.gpa ?? "");

  if (studentAdvisorInput) {
    preserveCurrentAdvisorOption(student.advisor_teacher_id);
    studentAdvisorInput.value = student.advisor_teacher_id || "";
    hasAdvisorSelectionChanged = false;
  }
}

function setInputElementValue(element, value) {
  if (element) {
    element.value = value ?? "";
  }
}

function preserveCurrentAdvisorOption(advisorId) {
  if (!advisorId || Array.from(studentAdvisorInput.options).some((option) => option.value === advisorId)) {
    return;
  }

  const option = document.createElement("option");
  option.value = advisorId;
  option.textContent = currentStudent?.advisorTeacher?.id === advisorId
    ? formatTeacherName(currentStudent.advisorTeacher)
    : "อาจารย์ที่ปรึกษาปัจจุบัน";
  option.disabled = true;
  studentAdvisorInput.appendChild(option);
}

async function loadTeachers(selectedTeacherId = currentStudent?.advisor_teacher_id) {
  if (!studentAdvisorInput) {
    return;
  }

  isTeacherDirectoryLoaded = false;
  hasAdvisorSelectionChanged = false;
  studentAdvisorInput.disabled = true;
  studentAdvisorInput.setAttribute("aria-busy", "true");
  studentAdvisorInput.replaceChildren();
  const loadingOption = document.createElement("option");
  loadingOption.value = "";
  loadingOption.textContent = "กำลังโหลดรายชื่ออาจารย์...";
  studentAdvisorInput.appendChild(loadingOption);
  preserveCurrentAdvisorOption(selectedTeacherId);
  studentAdvisorInput.value = selectedTeacherId || "";

  try {
    const result = await getTeachers();
    if (!Array.isArray(result?.teachers)) {
      throw new Error("ไม่สามารถโหลดรายชื่ออาจารย์ได้");
    }

    studentAdvisorInput.replaceChildren();
    const emptyOption = document.createElement("option");
    emptyOption.value = "";
    emptyOption.textContent = "ยังไม่ได้กำหนด";
    studentAdvisorInput.appendChild(emptyOption);

    const teachers = result.teachers;
    teachers.forEach((teacher) => {
      const option = document.createElement("option");
      option.value = teacher.id;
      option.textContent = formatTeacherName(teacher);
      studentAdvisorInput.appendChild(option);
    });

    if (teachers.length === 0) {
      const noTeacherOption = document.createElement("option");
      noTeacherOption.value = "";
      noTeacherOption.textContent = "ไม่พบรายชื่ออาจารย์";
      noTeacherOption.disabled = true;
      studentAdvisorInput.appendChild(noTeacherOption);
    }

    preserveCurrentAdvisorOption(selectedTeacherId);
    studentAdvisorInput.value = selectedTeacherId || "";
    isTeacherDirectoryLoaded = true;
  } catch (error) {
    console.error("LOAD TEACHERS ERROR:", error);
    loadingOption.textContent = "ไม่สามารถโหลดรายชื่ออาจารย์ได้";

    if (error.status === 401) {
      clearAuthentication();
      redirectToLogin();
      return;
    }

    showMessage(studentInfoMessage, error.message || "ไม่สามารถโหลดรายชื่ออาจารย์ได้", "error");
  } finally {
    studentAdvisorInput.disabled = !isTeacherDirectoryLoaded;
    studentAdvisorInput.setAttribute("aria-busy", "false");
  }
}

studentAdvisorInput?.addEventListener("change", () => {
  if (isTeacherDirectoryLoaded) {
    hasAdvisorSelectionChanged = (studentAdvisorInput.value || null) !== (currentStudent?.advisor_teacher_id || null);
  }
});

function clearProfileImageObjectUrl() {
  ++profileImageLoadSequence;
  if (profileImageObjectUrl) {
    URL.revokeObjectURL(profileImageObjectUrl);
    profileImageObjectUrl = null;
  }
  clearSelectedProfileImageUrl();
  for (const [image, placeholder] of [[profileAvatarImage, profileAvatarPlaceholder], [navProfileImage, navProfileImagePlaceholder], [modalProfileImage, modalProfileImagePlaceholder]]) {
    setProfileImageTarget(image, placeholder, null);
  }
}

function clearSelectedProfileImageUrl() {
  if (selectedProfileImageObjectUrl) URL.revokeObjectURL(selectedProfileImageObjectUrl);
  selectedProfileImageObjectUrl = null;
}

function setProfileImageTarget(image, placeholder, objectUrl) {
  if (image) {
    image.onerror = objectUrl ? () => {
      if (image.getAttribute("src") === objectUrl) setProfileImageTarget(image, placeholder, null);
    } : null;
    if (objectUrl) image.src = objectUrl;
    else image.removeAttribute("src");
    image.hidden = !objectUrl;
  }
  if (placeholder) { placeholder.hidden = !!objectUrl; placeholder.style.display = objectUrl ? "none" : ""; }
}

function renderCommittedProfileImage() {
  setProfileImageTarget(profileAvatarImage, profileAvatarPlaceholder, profileImageObjectUrl);
  setProfileImageTarget(navProfileImage, navProfileImagePlaceholder, profileImageObjectUrl);
  if (selectedProfileImageFile && !selectedProfileImageObjectUrl) selectedProfileImageObjectUrl = URL.createObjectURL(selectedProfileImageFile);
  setProfileImageTarget(modalProfileImage, modalProfileImagePlaceholder, selectedProfileImageFile ? selectedProfileImageObjectUrl : profileImageObjectUrl);
}

function resetProfileImagePreview() {
  if (profileImageObjectUrl) URL.revokeObjectURL(profileImageObjectUrl);
  profileImageObjectUrl = null;
  renderCommittedProfileImage();
}

function showProfileImagePreview(objectUrl, { selected = false } = {}) {
  if (selected) {
    clearSelectedProfileImageUrl(); selectedProfileImageObjectUrl = objectUrl;
    setProfileImageTarget(modalProfileImage, modalProfileImagePlaceholder, objectUrl);
    return;
  }
  if (profileImageObjectUrl) URL.revokeObjectURL(profileImageObjectUrl);
  profileImageObjectUrl = objectUrl;
  renderCommittedProfileImage();
}

function profileRequestDiagnostic(error) {
  // Conflict errors contain a full private snapshot in .data. Never log it,
  // the message, the request/response, or an Error object with custom properties.
  const status = error?.status;
  return { status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null };
}

async function loadProfileImage(hasProfileImage) {
  const ticket = ++profileImageLoadSequence, token = getStudentToken(), reference = currentStudent?.profile_image;
  if (!token || token !== profileImageSessionToken) return false;
  if (!hasProfileImage) {
    resetProfileImagePreview();
    return true;
  }

  try {
    const image = await getStudentProfileImage();
    if (ticket !== profileImageLoadSequence || token !== getStudentToken() || reference !== currentStudent?.profile_image) return false;
    showProfileImagePreview(URL.createObjectURL(image));
    return true;
  } catch (error) {
    if (ticket !== profileImageLoadSequence || token !== getStudentToken()) return false;
    console.error("LOAD PROFILE IMAGE ERROR:", profileRequestDiagnostic(error));

    if (error.status === 401) {
      clearAuthentication();
      redirectToLogin();
      return;
    }

    resetProfileImagePreview();
    return false;
  }
}

function setStudentInfoButtonState(button, isLoading, loadingLabel, defaultLabel) {
  if (!button) {
    return;
  }

  button.disabled = isLoading;
  button.setAttribute("aria-busy", String(isLoading));
  button.innerHTML = isLoading
    ? `<i class="fa-solid fa-spinner fa-spin"></i>${loadingLabel}`
    : defaultLabel;
  notifyProfileChange(document);
}

async function uploadSelectedProfileImage({ remove = false } = {}) {
  if (isProfileImageUploading || isStudentProfileSaving || (typeof isStudentInfoSaving !== "undefined" && isStudentInfoSaving) || (typeof profileWorkspace !== "undefined" && profileWorkspace?.busy) || (typeof profilePdfImport !== "undefined" && profilePdfImport?.busy)) {
    return;
  }

  const token = getStudentToken();
  if (!token || token !== profileImageSessionToken) {
    redirectToLogin();
    return;
  }

  if (!remove && !selectedProfileImageFile) {
    showMessage(profileImageMessage, "กรุณาเลือกรูปโปรไฟล์", "error");
    return;
  }

  const formData = new FormData();
  if (!remove) formData.append("profile_image", selectedProfileImageFile);
  const revision = remove ? studentProfileRevision : selectedProfileImageRevision;
  isProfileImageUploading = true;
  if (typeof studentProfileLoadSequence === "number") ++studentProfileLoadSequence;
  clearMessage(profileImageMessage);
  profileImageInput.disabled = true;
  setStudentInfoButtonState(
    uploadProfileImageBtn,
    true,
    "กำลังอัปโหลด...",
    '<i class="fa-solid fa-cloud-arrow-up"></i>อัปโหลดรูป'
  );

  try {
    const result = remove ? await deleteStudentProfileImage(revision) : await uploadStudentProfileImage(formData, revision);
    if (token !== getStudentToken()) return;
    if (!result?.student || !result.profile_revision) throw new Error("ยังยืนยันผลบันทึกรูปไม่ได้ กรุณาโหลดประวัติล่าสุด Draft ยังอยู่");
    // A photo is an aggregate mutation too. Advance every local baseline from
    // exactly its submitted revision, preserving unsaved fields and real conflicts.
    applyProfileWorkspaceCommit(result, revision);
    profileWorkspace?.acceptSnapshot(result, { ownRevision: revision });

    selectedProfileImageFile = null;
    selectedProfileImageRevision = null;
    const selectedPreview = selectedProfileImageObjectUrl;
    selectedProfileImageObjectUrl = null;
    if (profileImageInput) {
      profileImageInput.value = "";
    }
    if (remove) { if (selectedPreview) URL.revokeObjectURL(selectedPreview); resetProfileImagePreview(); }
    else if (selectedPreview) showProfileImagePreview(selectedPreview);
    const loaded = await loadProfileImage(Boolean(result.student.profile_image));
    if (token !== getStudentToken()) return;
    const message = remove ? "นำรูปโปรไฟล์ออกแล้ว" : "อัปโหลดรูปโปรไฟล์สำเร็จ";
    showMessage(profileImageMessage, loaded ? message : message + " แต่ยังโหลดรูปแสดงผลไม่ได้ กรุณาเปิดประวัติอีกครั้ง", loaded ? "success" : "info");
    notifyProfileChange(document, "saved");
    showToast(message, "success");
  } catch (error) {
    if (token !== getStudentToken()) return;
    console.error("UPLOAD PROFILE IMAGE ERROR:", profileRequestDiagnostic(error));

    if (error.status === 401) {
      clearAuthentication();
      redirectToLogin();
      return;
    }

    showMessage(profileImageMessage, error.message || "ไม่สามารถอัปโหลดรูปโปรไฟล์ได้", "error");
    if (error.status === 409) {
      showConfirmModal({
        title: "ตรวจสอบประวัติล่าสุดก่อนจัดการรูป",
        message: "ข้อมูลเปลี่ยนจากหน้าต่างอื่น Draft และรูปที่เลือกยังอยู่ ต้องการโหลดข้อมูลล่าสุดเพื่อตรวจสอบก่อนดำเนินการอีกครั้งหรือไม่?",
        confirmLabel: "โหลดล่าสุดและเก็บรูปที่เลือก",
        onConfirm: async () => {
          if (token !== getStudentToken()) return;
          const latest = await loadStudentProfile();
          if (!latest || !studentProfileRevision) throw new Error("โหลดไม่สำเร็จ รูปที่เลือกยังอยู่");
          selectedProfileImageRevision = studentProfileRevision;
        },
      });
    }
  } finally {
    isProfileImageUploading = false;
    profileImageInput.disabled = false;
    setStudentInfoButtonState(
      uploadProfileImageBtn,
      false,
      "",
      '<i class="fa-solid fa-cloud-arrow-up"></i>อัปโหลดรูป'
    );
    refreshProfileSaveState();
  }
}

function prepareStudentInfoPatch() {
  const major = studentMajorInput?.value.trim() || "";
  const yearLevel = studentYearLevelInput?.value ? Number(studentYearLevelInput.value) : null;
  const gpaValue = studentGpaInput?.value.trim() || "";
  const gpa = gpaValue ? Number(gpaValue) : null;

  clearMessage(studentInfoMessage);
  clearProfileErrors(studentInfoForm);
  if (studentGpaInput.validity.badInput) {
    profileFieldError(studentGpaInput, "กรุณากรอก GPA เป็นตัวเลขระหว่าง 0.00–4.00");
    showMessage(studentInfoMessage, "โปรดแก้ไข GPA สะสม", "error"); return;
  }
  if (yearLevel !== null && (!Number.isSafeInteger(yearLevel) || yearLevel < 1 || yearLevel > 4)) {
    profileFieldError(studentYearLevelInput, "เลือกชั้นปีตั้งแต่ 1 ถึง 4 หรือเว้นว่าง");
    showMessage(studentInfoMessage, "กรุณากรอกสาขาและชั้นปีให้ถูกต้อง", "error");
    return;
  }
  if (gpa !== null && (!/^\d(?:\.\d{1,2})?$/.test(gpaValue) || gpa < 0 || gpa > 4)) {
    profileFieldError(studentGpaInput, "กรอก GPA 0.00–4.00 โดยมีทศนิยมไม่เกิน 2 ตำแหน่ง");
    showMessage(studentInfoMessage, "GPA ต้องอยู่ระหว่าง 0.00 ถึง 4.00", "error");
    return;
  }

  const candidate = {
    major: major || null,
    year_level: yearLevel,
    gpa,
  };
  const payload = Object.fromEntries(Object.entries(candidate).filter(([key, value]) =>
    key === "gpa" ? (currentStudent?.[key] == null ? null : Number(currentStudent[key])) !== value : (currentStudent?.[key] ?? null) !== value));
  for (const [field, input, label] of [["first_name", studentFirstNameInput, "ชื่อ"], ["last_name", studentLastNameInput, "นามสกุล"]]) {
    const value = input.value.trim();
    // Preserve untouched legacy names, including English names in the main columns.
    if (value === String(currentStudent?.[field] ?? "").trim()) continue;
    if (!isThaiPersonName(value)) {
      profileFieldError(input, [...value].length > MAX_PERSON_NAME_LENGTH ? `${label}ต้องไม่เกิน ${MAX_PERSON_NAME_LENGTH} อักขระ` : `กรุณากรอก${label}เป็นภาษาไทย ไม่ใช้ตัวเลขหรือสัญลักษณ์พิเศษ`);
      showMessage(studentInfoMessage, [...value].length > MAX_PERSON_NAME_LENGTH
        ? `${label}ต้องมีความยาวไม่เกิน ${MAX_PERSON_NAME_LENGTH} อักขระ`
        : `กรุณากรอก${label}เป็นภาษาไทยเท่านั้น`, "error");
      input.focus();
      return;
    }
    payload[field] = value;
  }
  // Omitted fields are preserved by the backend; only user changes update the advisor.
  if (isTeacherDirectoryLoaded && hasAdvisorSelectionChanged) {
    payload.advisor_teacher_id = studentAdvisorInput.value || null;
  }
  return payload;
}

async function saveStudentInfo(event) {
  event.preventDefault();
  if (isStudentInfoSaving || (typeof isStudentProfileSaving !== "undefined" && isStudentProfileSaving) || (typeof isProfileImageUploading !== "undefined" && isProfileImageUploading) || (typeof profileWorkspace !== "undefined" && profileWorkspace?.busy) || (typeof profilePdfImport !== "undefined" && profilePdfImport?.busy)) {
    return;
  }

  const token = getStudentToken();
  if (!token) {
    redirectToLogin();
    return;
  }

  const payload = prepareStudentInfoPatch();
  if (!payload) return;
  if (!Object.keys(payload).length) {
    showMessage(studentInfoMessage, "ไม่มีข้อมูลที่เปลี่ยนแปลง", "info");
    return;
  }

  const defaultButtonLabel = '<i class="fa-solid fa-floppy-disk"></i>บันทึกข้อมูลนักศึกษา';
  const saveStudentInfoBtn = document.getElementById("saveStudentInfoBtn");
  isStudentInfoSaving = true;
  if (typeof studentProfileLoadSequence === "number") ++studentProfileLoadSequence;
  setStudentInfoButtonState(saveStudentInfoBtn, true, "กำลังบันทึก...", defaultButtonLabel);

  try {
    const result = await updateStudentInfo(payload, studentInfoRevision);
    if (typeof profileWorkspace !== "undefined") profileWorkspace?.acceptSnapshot(result, { ownRevision: studentInfoRevision });
    if (!result.profile_revision || !result.student) throw new Error("ไม่สามารถยืนยันผลบันทึกได้ กรุณาโหลดข้อมูลล่าสุด");
    const remainingDraft = captureStudentInfoDraft();
    currentStudent = result.student;
    populateStudentInfoForm(currentStudent);
    restoreStudentInfoDraft(remainingDraft);
    hasAdvisorSelectionChanged = (studentAdvisorInput.value || null) !== (currentStudent.advisor_teacher_id || null);
    studentInfoRevision = result.profile_revision;
    studentProfileRevision = result.profile_revision;

    const student = await loadStudentProfile();
    const pendingAcademic = captureStudentInfoDraft();
    await loadTeachers(student?.advisor_teacher_id);
    restoreStudentInfoDraft(pendingAcademic);
    showMessage(studentInfoMessage, !student ? "บันทึกสำเร็จ แต่โหลดข้อมูลซ้ำไม่สำเร็จ กรุณาลองโหลดข้อมูลล่าสุด" : !isTeacherDirectoryLoaded ? "บันทึกสำเร็จ แต่ยังโหลดรายชื่ออาจารย์ไม่ได้ กรุณากดลองโหลดรายชื่ออีกครั้ง" : captureStudentInfoDraft() ? "บันทึกสำเร็จ ข้อมูลที่แก้ระหว่างบันทึกยังอยู่ กรุณาบันทึกอีกครั้งเมื่อพร้อม" : "บันทึกข้อมูลนักศึกษาสำเร็จ", "success");
    notifyProfileChange(document, !student || !isTeacherDirectoryLoaded ? "error" : "saved");
    showToast("บันทึกข้อมูลนักศึกษาสำเร็จ", "success");
  } catch (error) {
    console.error("SAVE STUDENT INFO ERROR:", profileRequestDiagnostic(error));

    if (error.status === 401) {
      clearAuthentication();
      redirectToLogin();
      return;
    }

    showMessage(studentInfoMessage, error.message || "ไม่สามารถบันทึกข้อมูลนักศึกษาได้", "error");
    if (error.status === 409) {
      showConfirmModal({
        title: "โหลดข้อมูลนักศึกษาล่าสุด",
        message: "ข้อมูลเปลี่ยนจากหน้าต่างอื่น การแก้ไขของคุณยังอยู่ ต้องการทิ้งการแก้ไขข้อมูลการศึกษาและโหลดล่าสุดหรือไม่?",
        confirmLabel: "ทิ้งการแก้ไขและโหลดล่าสุด",
        onConfirm: async () => {
          const latest = await loadStudentProfile();
          if (!latest || !studentProfileRevision) throw new Error("โหลดไม่สำเร็จ การแก้ไขเดิมยังอยู่");
          populateStudentInfoForm(latest);
          studentInfoRevision = studentProfileRevision;
        },
      });
    }
  } finally {
    isStudentInfoSaving = false;
    setStudentInfoButtonState(saveStudentInfoBtn, false, "", defaultButtonLabel);
  }
}

profileImageInput?.addEventListener("change", () => {
  const file = profileImageInput.files?.[0];
  clearMessage(profileImageMessage);

  if (!file) {
    selectedProfileImageFile = null;
    selectedProfileImageRevision = null;
    uploadProfileImageBtn.disabled = true;
    clearSelectedProfileImageUrl(); renderCommittedProfileImage(); notifyProfileChange(document);
    return;
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    profileImageInput.value = "";
    selectedProfileImageFile = null;
    selectedProfileImageRevision = null;
    uploadProfileImageBtn.disabled = true;
    showMessage(profileImageMessage, "รองรับเฉพาะ JPG, PNG และ WEBP", "error");
    clearSelectedProfileImageUrl(); renderCommittedProfileImage();
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    profileImageInput.value = "";
    selectedProfileImageFile = null;
    selectedProfileImageRevision = null;
    uploadProfileImageBtn.disabled = true;
    showMessage(profileImageMessage, "ขนาดรูปต้องไม่เกิน 5 MB", "error");
    clearSelectedProfileImageUrl(); renderCommittedProfileImage();
    return;
  }

  selectedProfileImageFile = file;
  selectedProfileImageRevision = studentProfileRevision;
  showProfileImagePreview(URL.createObjectURL(file), { selected: true });
  uploadProfileImageBtn.disabled = false;
  notifyProfileChange(document, "edit");
});

document.getElementById("editBirthDate")?.addEventListener("change", () => {
  setInputValue("editAge", calculateAge(getInputValue("editBirthDate")));
});

uploadProfileImageBtn?.addEventListener("click", uploadSelectedProfileImage);
removeProfileImageBtn?.addEventListener("click", () => {
  if (removeProfileImageBtn.disabled) return;
  const token = getStudentToken();
  showConfirmModal({ title: "นำรูปโปรไฟล์ออก?", message: "รูปในหน้าประวัติและ Navbar จะกลับเป็นรูปเริ่มต้น ข้อมูลประวัติที่ยังไม่บันทึกยังอยู่", confirmLabel: "นำรูปออก",
    onConfirm: () => { if (token && token === getStudentToken()) return uploadSelectedProfileImage({ remove: true }); } });
});
studentInfoForm?.addEventListener("submit", event => { event.preventDefault(); profileWorkspace?.saveAll(); });
window.addEventListener("pagehide", clearProfileImageObjectUrl);

function renderStudent(student) {
  renderProfileAdvisors(document, student, { loaded: isAdvisorLoaded, request: projectAdvisorRequest, confirmed: confirmedProjectAdvisor });
  currentStudent = student;
  renderJobMatchingSource();
  const firstName =
    student.first_name || "";

  const lastName =
    student.last_name || "";

  const prefix = String(currentStudentProfile?.prefix || "").trim();
  const fullName = [prefix, firstName, lastName].filter(Boolean).join(" ") || "-";
  const displayName = [firstName, lastName].some(value => value.trim()) ? fullName
    : [currentStudentProfile?.english_first_name, currentStudentProfile?.english_last_name].filter(Boolean).join(" ") || "-";

  const studentId = getStudentCode(student);

  const email =
    student.email || "-";

  const major =
    student.major || "-";

  const year =
    student.year_level || "-";

  const gpa =
    student.gpa ?? "-";

  const status =
    translateStatus(student.status);

  // Navbar
  if (userNameDisplay) {
    userNameDisplay.textContent =
      displayName;
  }

  // Welcome
  if (overviewGreeting) {
    overviewGreeting.textContent =
      `ยินดีต้อนรับ ${displayName}`;
  }

  // Profile main
  setText(
    profileFullName,
    displayName
  );

  setText(
    profileStudentId,
    studentId
  );

  setText(
    profileEmail,
    email
  );
  setText(document.getElementById("profileSummaryMajor"), [student.major, student.year_level ? "ชั้นปี " + student.year_level : null].filter(Boolean).join(" · ") || "ยังไม่ระบุ");
  setText(document.getElementById("profileSummaryStatus"), status);
  setText(document.getElementById("studentStatus"), `สถานะนักศึกษา: ${status}`);

  renderStudentAccountInfo(student);

  // Profile details
  setText(
    profileFirstName,
    firstName || "-"
  );

  setText(
    profileLastName,
    lastName || "-"
  );

  setText(
    profileStudentIdDetail,
    studentId
  );

  setText(
    profileEmailDetail,
    email
  );

  setText(
    profileMajor,
    major
  );

  setText(
    profileYear,
    year
  );

  setText(
    profileGpa,
    gpa
  );

  setText(
    profileTrack,
    student.track === "internship" ? "ฝึกงาน" : "สหกิจศึกษา"
  );

}

// ==============================
// Render Student Profile
// ==============================

function renderStudentAccountInfo(student) {
  // Only the verified current actor and its owner Profile supply account details.
  const profile = student?.id && currentStudentProfile?.student_id === student.id ? currentStudentProfile : null;
  const name = [student?.first_name, student?.last_name].filter(value => typeof value === "string" && value.trim()).join(" ")
    || [profile?.english_first_name, profile?.english_last_name].filter(value => typeof value === "string" && value.trim()).join(" ");
  setText(document.getElementById("studentAccountName"), student ? name || "ยังไม่ได้ระบุชื่อ" : "กรุณาเข้าสู่ระบบใหม่");
  setText(document.getElementById("studentAccountStudentId"), student ? getStudentCode(student) : "—");
  setText(document.getElementById("studentAccountEmail"), student?.email || "—");
  document.getElementById("studentAccountInfo")?.setAttribute("aria-busy", "false");
  setText(document.getElementById("studentAccountInfoStatus"), student ? "ข้อมูลบัญชีปัจจุบัน · อ่านอย่างเดียว" : "สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบอีกครั้ง");
}

function renderStudentProfile(profile) {
  renderJobMatchingSource();
  if (!profile) {
    console.log(
      "Student profile is empty."
    );

    return;
  }

  // บิดา
  setText(
    profileFatherName,
    profile.father_name || "-"
  );

  setText(
    profileFatherAge,
    profile.father_age
      ? `${profile.father_age} ปี`
      : "-"
  );

  setText(
    profileFatherOccupation,
    profile.father_occupation || "-"
  );

  // มารดา
  setText(
    profileMotherName,
    profile.mother_name || "-"
  );

  setText(
    profileMotherAge,
    profile.mother_age
      ? `${profile.mother_age} ปี`
      : "-"
  );

  setText(
    profileMotherOccupation,
    profile.mother_occupation || "-"
  );

  // ผู้ปกครอง
  setText(
    profileParentAddress,
    profile.parent_contact_address || "-"
  );

  setText(
    profileParentPhone,
    profile.parent_phone || "-"
  );

  // ผู้ติดต่อฉุกเฉิน
  setText(
    profileEmergencyName,
    profile.emergency_contact_name || "-"
  );

  setText(
    profileEmergencyRelation,
    profile.emergency_contact_relation || "-"
  );

  setText(
    profileEmergencyAddress,
    profile.emergency_contact_address || "-"
  );

  setText(
    profileEmergencyPhone,
    profile.emergency_contact_phone || "-"
  );
}

// ==============================
// Profile Helper
// ==============================

function formatProfileDate(dateValue) {
  if (!dateValue) {
    return "-";
  }

  const date =
    new Date(
      `${dateValue}T00:00:00`
    );

  if (Number.isNaN(date.getTime())) {
    return "-";
  }

  return new Intl.DateTimeFormat(
    "th-TH",
    {
      day: "numeric",
      month: "long",
      year: "numeric",
    }
  ).format(date);
}

function calculateAge(birthDate) {
  if (!birthDate) {
    return "-";
  }

  const birth =
    new Date(
      `${birthDate}T00:00:00`
    );

  if (Number.isNaN(birth.getTime())) {
    return "-";
  }

  const today =
    new Date();

  let age =
    today.getFullYear() -
    birth.getFullYear();

  const monthDifference =
    today.getMonth() -
    birth.getMonth();

  if (
    monthDifference < 0 ||
    (
      monthDifference === 0 &&
      today.getDate() <
        birth.getDate()
    )
  ) {
    age--;
  }

  return `${age} ปี`;
}

function setText(
  element,
  value
) {
  if (element) {
    element.textContent =
      value ?? "-";
  }
}

// ==============================
// Edit Student Profile Modal
// ==============================

function openProfileEditModal() {
  if (isStudentProfileSaving || isProfileImageUploading) {
    return;
  }

  if (!hasLoadedStudentProfile || !studentProfileRevision) {
    showMessage(profileLoadMessage, "กรุณาโหลดข้อมูลประวัติให้สำเร็จก่อนแก้ไข", "error");
    return;
  }
  fillProfileEditForm(currentStudentProfile);
  studentProfileDraft = new StudentProfileDraft(readProfileInputs(document), studentProfileRevision);
  writeProfileInputs(document, profileWorkspace?.profileValues() || {});


  clearMessage(
    profileEditMessage
  );

  profileFocus.open();
  profileEditModal?.classList.add(
    "open"
  );

  profileEditModal?.setAttribute(
    "aria-hidden",
    "false"
  );

  document.body.style.overflow =
    "hidden";

  profileImageInput?.focus();
}

function closeProfileModal() {
  if (isStudentProfileSaving) {
    return;
  }

  profileEditModal?.classList.remove(
    "open"
  );

  profileEditModal?.setAttribute(
    "aria-hidden",
    "true"
  );

  profileFocus.close();
}

function openProfileImageEditor() {
  openProfileEditModal();

  window.setTimeout(() => {
    profileImageEditorSection?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, 0);
}

function fillProfileEditForm(profile) {
  const data = profile || {};

  setInputValue(
    "editPrefix",
    data.prefix
  );

  setInputValue(
    "editBirthDate",
    data.birth_date
  );

  setInputValue(
    "editAge",
    data.birth_date ? calculateAge(data.birth_date) : ""
  );

  setInputValue(
    "editHeight",
    data.height_cm
  );

  setInputValue(
    "editWeight",
    data.weight_kg
  );

  setInputValue(
    "editNationality",
    data.nationality
  );

  setInputValue(
    "editEthnicity",
    data.ethnicity
  );

  setInputValue(
    "editReligion",
    data.religion
  );

  setInputValue(
    "editBloodType",
    data.blood_type
  );

  setInputValue(
    "editMedicalConditions",
    data.medical_conditions
  );

  setInputValue(
    "editAllergies",
    data.allergies
  );

  setInputValue(
    "editSpecialAbilities",
    data.special_abilities
  );

  setInputValue(
    "editRelatedSkills",
    data.related_skills
  );

  // ที่อยู่
  setInputValue(
    "editHometownAddress",
    data.hometown_address
  );

  setInputValue(
    "editHometownPhone",
    data.hometown_phone
  );

  setInputValue(
    "editCurrentAddress",
    data.current_address
  );

  setInputValue(
    "editCurrentPhone",
    data.current_phone
  );

  // บิดา
  setInputValue(
    "editFatherName",
    data.father_name
  );

  setInputValue(
    "editFatherAge",
    data.father_age
  );

  setInputValue(
    "editFatherOccupation",
    data.father_occupation
  );

  // มารดา
  setInputValue(
    "editMotherName",
    data.mother_name
  );

  setInputValue(
    "editMotherAge",
    data.mother_age
  );

  setInputValue(
    "editMotherOccupation",
    data.mother_occupation
  );

  // ผู้ปกครอง
  setInputValue(
    "editParentAddress",
    data.parent_contact_address
  );

  setInputValue(
    "editParentPhone",
    data.parent_phone
  );

  // ผู้ติดต่อฉุกเฉิน
  setInputValue(
    "editEmergencyName",
    data.emergency_contact_name
  );

  setInputValue(
    "editEmergencyRelation",
    data.emergency_contact_relation
  );

  setInputValue(
    "editEmergencyAddress",
    data.emergency_contact_address
  );

  setInputValue(
    "editEmergencyPhone",
    data.emergency_contact_phone
  );
}

function setInputValue(
  id,
  value
) {
  const element =
    document.getElementById(id);

  if (!element) {
    return;
  }

  element.value =
    value ?? "";
}

function applySavedStudentProfile(result, sentRaw) {
  if (typeof profileWorkspace !== "undefined") profileWorkspace?.acceptSnapshot(result, { ownRevision: studentProfileDraft?.revision });
  const currentRaw = readProfileInputs(document);
  currentStudentProfile = result.profile || null;
  studentProfileRevision = result.profile_revision;
  if (currentStudent) currentStudent.profile = currentStudentProfile;
  fillProfileEditForm(currentStudentProfile);
  const merged = studentProfileDraft.acceptSaved(
    readProfileInputs(document), studentProfileRevision, sentRaw, currentRaw,
  );
  writeProfileInputs(document, merged);
  setInputValue("editAge", merged.birth_date ? calculateAge(merged.birth_date) : "");
  renderStudentProfile(currentStudentProfile);
  if (currentStudent) renderStudent(currentStudent);
}

let studentProfileConflict = false;
const reloadProfileConflictBtn = document.getElementById("reloadProfileConflictBtn");
function reloadStudentProfileAfterConflict() {
  if (isStudentProfileSaving || isProfileImageUploading) return;
  showConfirmModal({
    title: "โหลดประวัติล่าสุด",
    message: "การแก้ไขที่ยังไม่บันทึกในทั้งสองหมวดจะถูกทิ้ง และใช้ข้อมูลล่าสุดจากระบบ ต้องการดำเนินการต่อหรือไม่?",
    confirmLabel: "ทิ้งการแก้ไขและโหลดล่าสุด",
    returnFocus: reloadProfileConflictBtn,
    onConfirm: async () => {
      const discardedRaw = readProfileInputs(document);
      const latest = await loadStudentProfile();
      if (!latest || !studentProfileRevision) throw new Error("โหลดข้อมูลไม่สำเร็จ การแก้ไขเดิมยังคงอยู่");
      applySavedStudentProfile({ profile: currentStudentProfile, profile_revision: studentProfileRevision }, discardedRaw);
      studentProfileConflict = false;
      reloadProfileConflictBtn.hidden = true;
      showMessage(profileEditMessage, "โหลดข้อมูลล่าสุดแล้ว กรุณาตรวจสอบก่อนแก้ไข", "info");
    },
  });
}
reloadProfileConflictBtn?.addEventListener("click", reloadStudentProfileAfterConflict);

async function saveStudentProfile() {
  if (isStudentProfileSaving || isProfileImageUploading || (typeof isStudentInfoSaving !== "undefined" && isStudentInfoSaving) || (typeof profileWorkspace !== "undefined" && profileWorkspace?.busy) || (typeof profilePdfImport !== "undefined" && profilePdfImport?.busy)) return;
  if (!getStudentToken()) { redirectToLogin(); return; }
  if (!hasLoadedStudentProfile || !studentProfileDraft?.revision) {
    showMessage(profileEditMessage, "กรุณาโหลดข้อมูลประวัติให้สำเร็จก่อนบันทึก", "error");
    return;
  }
  if (studentProfileConflict) {
    showMessage(profileEditMessage, "ข้อมูลมีการเปลี่ยนแปลงจากหน้าต่างอื่น การแก้ไขของคุณยังอยู่ กรุณาโหลดข้อมูลล่าสุดก่อนบันทึก", "error");
    return;
  }
  clearMessage(profileEditMessage);
  clearProfileErrors(document.getElementById("profileEditForm"));
  let sentRaw, payload;
  try {
    for (const [field, id] of Object.entries(PROFILE_INPUTS)) {
      const input = document.getElementById(id);
      if (input?.validity?.badInput) {
        throw Object.assign(new Error("กรุณาระบุวันที่หรือตัวเลขให้ครบถ้วนและถูกต้อง"), { field });
      }
    }
    sentRaw = readProfileInputs(document);
    payload = studentProfileDraft.patch(sentRaw);
  } catch (error) {
    if (error.field) {
      const input = document.getElementById(PROFILE_INPUTS[error.field]);
      if (input) { revealProfileSection(input); profileFieldError(input, error.message); }
    }
    showMessage(profileEditMessage, error.message, "error");
    return;
  }
  if (!Object.keys(payload).length) {
    showMessage(profileEditMessage, "ไม่มีข้อมูลที่เปลี่ยนแปลง", "info");
    return;
  }
  const revision = studentProfileDraft.revision;
  isStudentProfileSaving = true;
  notifyProfileChange(document);
  // A GET started before this write must not replace the committed response.
  ++studentProfileLoadSequence;
  setProfileLoading(false);
  try {
    if (saveProfileBtn) {
      saveProfileBtn.disabled = true;
      saveProfileBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...`;
    }
    const result = await updateMyStudentProfile(payload, revision);
    if (!result.profile_revision || !Object.hasOwn(result, "profile")) {
      throw new Error("ไม่สามารถยืนยันผลบันทึกได้ กรุณาโหลดข้อมูลล่าสุดก่อนลองอีกครั้ง");
    }
    applySavedStudentProfile(result, sentRaw);
    notifyProfileChange(document, "saved");
    const refreshed = await loadStudentProfile();
    showMessage(profileEditMessage, refreshed
      ? "บันทึกข้อมูลเรียบร้อยแล้ว"
      : "บันทึกสำเร็จ แต่โหลดข้อมูลซ้ำไม่สำเร็จ แสดงข้อมูลที่ระบบยืนยันจากการบันทึก", refreshed ? "success" : "info");
    showToast("บันทึกข้อมูลประวัติเรียบร้อยแล้ว", "success");
    if (refreshed) {
      setTimeout(() => {
        if (!isStudentProfileSaving && !studentProfileDraft.hasChanges(readProfileInputs(document))) closeProfileModal();
      }, 500);
    }
  } catch (error) {
    if (error.status === 401) { clearAuthentication(); redirectToLogin(); return; }
    if (error.status === 409) {
      studentProfileConflict = true;
      if (reloadProfileConflictBtn) reloadProfileConflictBtn.hidden = false;
    }
    showMessage(profileEditMessage, error.status === 409
      ? `${error.message} การแก้ไขของคุณยังคงอยู่ หากต้องการใช้ข้อมูลล่าสุด ให้เลือกทิ้งการแก้ไขและโหลดใหม่`
      : error.message || "เกิดข้อผิดพลาดในการบันทึกข้อมูล", "error");
  } finally {
    isStudentProfileSaving = false;
    notifyProfileChange(document);
    if (saveProfileBtn) {
      saveProfileBtn.disabled = false;
      saveProfileBtn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูล`;
    }
  }
}

window.addEventListener("beforeunload", event => {
  // Logout already obtained consent to discard drafts; do not block it again.
  if (studentLogoutCompleted) return;
  if (studentProfileDraft?.hasChanges(readProfileInputs(document)) || captureStudentInfoDraft() || selectedProfileImageFile || (typeof profileWorkspace !== "undefined" && profileWorkspace?.hasChanges()) || (typeof profilePdfImport !== "undefined" && profilePdfImport?.hasChanges()) || hasUnsavedProjectWork() || hasUnsavedPlacementWork()) {
    event.preventDefault();
    event.returnValue = "";
  }
});

document.getElementById("profileEditForm")?.addEventListener("submit", event => event.preventDefault());

profileAvatarButton?.addEventListener("click", openProfileImageEditor);
document.getElementById("profileChangePhoto")?.addEventListener("click", openProfileImageEditor);

profileAvatarButton?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    openProfileImageEditor();
  }
});

closeProfileEditModal?.addEventListener(
  "click",
  closeProfileModal
);

cancelProfileEditBtn?.addEventListener(
  "click",
  closeProfileModal
);

profileEditModal?.addEventListener(
  "click",
  (event) => {
    if (
      event.target ===
      profileEditModal
    ) {
      closeProfileModal();
    }
  }
);

document.addEventListener(
  "keydown",
  (event) => {
    if (
      event.key === "Escape" && !document.querySelector('.app-confirm-overlay:not(.is-leaving)') &&
      profileEditModal?.classList.contains(
        "open"
      )
    ) {
      closeProfileModal();
    }
  }
);

// ==============================
// Translate Status
// ==============================

function translateStatus(status) {
  const statusMap = {
    pending:
      "รอดำเนินการ",

    searching:
      "กำลังค้นหาสถานประกอบการ",

    placed:
      "ได้สถานประกอบการแล้ว",

    in_progress:
      "กำลังปฏิบัติงานสหกิจศึกษา",

    completed:
      "เสร็จสิ้นสหกิจศึกษา",
  };

  return (
    statusMap[status] ||
    status ||
    "-"
  );
}

// ==============================
// Logout
// ==============================

function hasUnsavedStudentProfile() {
  return Boolean(studentProfileDraft?.hasChanges(readProfileInputs(document)) || captureStudentInfoDraft() || selectedProfileImageFile || profileWorkspace?.hasChanges() || profilePdfImport?.hasChanges());
}
function completeStudentLogout(expectedToken) {
  if (consentDocuments?.isBusy()) { showToast('กรุณารอให้บันทึกเอกสารเสร็จก่อนออกจากระบบ', 'warning'); return; }
  if (studentLogoutInProgress || studentLogoutCompleted) return;
  studentLogoutInProgress = true;
  logoutBtn.disabled = true;
  logoutBtn.setAttribute("aria-busy", "true");
  try {
    if (!clearAuthentication({ expectedToken })) {
      throw new Error("ยังล้างสถานะเข้าสู่ระบบไม่ได้ หรือบัญชีเข้าสู่ระบบเปลี่ยนแล้ว กรุณาลองออกจากระบบอีกครั้ง");
    }
    studentLogoutCompleted = true;
    studentActivities?.dispose(); studentActivities = null;
    currentDocumentTracking?.dispose(); detailDocumentTracking?.dispose(); currentDocumentTracking = null; detailDocumentTracking = null;
    consentDocuments?.dispose();
    // Stop cached/pending work and discard only this Student page's UI state.
    ++studentProfileLoadSequence;
    currentStudent = currentStudentProfile = studentProfileDraft = null;
    studentProfileRevision = studentInfoRevision = selectedProfileImageRevision = null;
    hasLoadedStudentProfile = false;
    selectedProfileImageFile = null;
    currentMentor = null;
    coopRequests = [];
    coopRequestHasDraft = false;
    for (const cleanup of [clearProfileImageObjectUrl, () => studentGoogleAccount?.dispose(), () => mentorStatusSync.destroy(), invalidateJobMatchingSource, resetJobBrowser]) {
      try { cleanup(); } catch { /* Session is already cleared; continue teardown. */ }
    }
  } finally {
    if (studentLogoutCompleted) {
      // A history/BFCache restore must not expose the previous Student's UI.
      try {
        for (const field of document.querySelectorAll("input, textarea, select")) {
          field.value = "";
          if (field.type === "checkbox" || field.type === "radio") field.checked = false;
        }
      } finally {
        document.body.replaceChildren();
        redirectToLogin();
      }
    } else {
      studentLogoutInProgress = false;
      logoutBtn.disabled = false;
      logoutBtn.setAttribute("aria-busy", "false");
    }
  }
}

function logout(event) {
  event?.preventDefault();
  if (studentLogoutInProgress || studentLogoutCompleted || studentLogoutConfirmationOpen) return;
  if (resumeBuilder.isBusy() || consentDocuments?.isBusy() || dailyLogWorkspace?.isBusy() || Object.values(placementWorkspaces).some(workspace => workspace.isSaving())) { showToast('กรุณารอให้บันทึกข้อมูลเสร็จก่อนออกจากระบบ', 'warning'); return; }
  const expectedToken = getStudentToken();
  if (hasUnsavedStudentProfile() || hasUnsavedProjectWork() || hasUnsavedPlacementWork() || consentDocuments?.hasChanges()) {
    studentLogoutConfirmationOpen = true;
    showConfirmModal({ title: "ออกจากระบบโดยยังไม่บันทึก?", message: "ข้อมูลและร่างที่ยังไม่ได้บันทึกจะหายเมื่อออกจากระบบ", confirmLabel: "ออกจากระบบ", onClose: () => { studentLogoutConfirmationOpen = false; }, onConfirm: () => completeStudentLogout(expectedToken) });
    return;
  }
  try { completeStudentLogout(expectedToken); }
  catch (error) { if (!studentLogoutCompleted) showToast(error.message, "error"); }
}

function clearAuthentication(options) {
  // A late failure from this logged-out page must not clear a newer login.
  if (studentLogoutCompleted) return true;
  // Browser authentication must be removed before optional UI cleanup can fail.
  if (options?.expectedToken === null) {
    // An inactive Student tab must not publish logout for a newer Role session.
    try {
      if (sessionStorage.getItem("token") !== null || localStorage.getItem("token") !== null) return false;
    } catch { return false; }
  } else if (!clearStudentSession(options)) return false;
  profileImageSessionToken = null;
  for (const cleanup of [clearProfileImageObjectUrl, revokeStudentProjectSession, clearPlacementWorkspaces, clearMentorWorkspace, () => studentOverview.clear()]) {
    try { cleanup(); } catch { /* Keep clearing the remaining Student UI state. */ }
  }
  return true;
}

function handleStudentSessionChange() {
  clearPlacementWorkspaces();
  if (studentLogoutCompleted) { redirectToLogin(); return; }
  profileImageSessionToken = null;
  clearProfileImageObjectUrl();
  notifyProfileChange(document);
  revokeStudentProjectSession();
  invalidateJobMatchingSource();
  resetJobBrowser();
  coopHeadSequence++;
  coopHeadContext = null;
  coopHeadError = null;
  coopHeadLoading = false;
  renderCoopPreviewHead();
  coopRequestDetailSequence++;
  coopRequestDetailId = null;
  coopRequestDetailLoading = false;
  if (coopRequestDetailData) coopRequestDetailData.hidden = true;
  document.getElementById('coopDetailHeadApproval')?.replaceChildren();
  coopClassAdvisorSequence++;
  coopClassAdvisor = null;
  coopClassAdvisorLoading = false;
  closeCoopPendingConfirm?.(); coopPendingSubmitConfirm = false;
  coopRequestHasDraft = false;
  coopRequestForm?.reset();
  coopPrerequisiteState = new Map();
  coopCourseDrafts.clear();
  coopRequests = [];
  coopRequestsLoaded = false;
  coopRequestsLoadError = false;
  coopAcademicDetail?.dispose();
  document.getElementById('coopAcademicDetail')?.replaceChildren();
  clearMentorWorkspace();
  studentOverview.clear();
  renderStudentAccountInfo(null);
  renderAccountProfile(document, null);
  if (hasUnsavedStudentProfile()) {
    showActionModal({ title: "สถานะเข้าสู่ระบบเปลี่ยนแล้ว", message: "กรุณาเก็บข้อมูลที่ยังไม่บันทึกก่อนกลับไปเข้าสู่ระบบ ข้อมูลในหน้านี้จะไม่ถูกส่งไปยังบัญชีอื่น", actionLabel: "ไปหน้าเข้าสู่ระบบ", onAction: redirectToLogin });
  } else redirectToLogin();
}

document.addEventListener('student:google-profile-updated', () => {
  if (!studentLogoutCompleted && !studentLogoutInProgress && getStudentToken() && currentStudent?.id) {
    // Existing aggregate refresh retains unsaved profile/academic/image drafts.
    loadStudentProfile();
  }
});
document.getElementById("studentAccountProfileEdit")?.addEventListener("click", () => {
  document.querySelector('.sidebar-item[data-target="panel-profile"]')?.click();
  document.getElementById("profilePersonalTab")?.focus();
});

function redirectToLogin() {
  window.location.replace(window.location.hash === "#panel-job-matching"
    ? "/login.html?next=student-job-search" : "/login.html");
}

logoutBtn?.addEventListener(
  "click",
  logout
);

// ==============================
// Sidebar
// ==============================

const sidebarItems =
  document.querySelectorAll(
    ".sidebar-item[data-target]"
  );

const contentPanels =
  document.querySelectorAll(
    ".content-panel"
  );

let dashboardRoute = 'panel-overview', evaluationTabVisited = false, consentDocuments, consentDocumentsMount;
async function loadStudentConsentDocuments() {
  try {
    const session = getStudentToken();
    if (!consentDocuments && !consentDocumentsMount) consentDocumentsMount = import('./studentConsentDocuments.js').then(({ mountConsentDocuments }) => {
      if (!session || getStudentToken() !== session) return;
      consentDocuments = mountConsentDocuments({ root: document.getElementById('studentConsentDocuments'), role: 'student' });
    }).finally(() => { consentDocumentsMount = null; });
    if (consentDocumentsMount) await consentDocumentsMount;
    if (getStudentToken() === session) await consentDocuments?.load();
  } catch { const root = document.getElementById('studentConsentDocuments'); if (root) root.textContent = 'เปิดเอกสารประกอบไม่สำเร็จ กรุณาลองเปิดเมนูคำร้องอีกครั้ง'; }
}
function activateDashboardPanel(targetId, { recordHistory = true, preserveEvaluation = false, resumeAction, allowResumeDraft = false } = {}) {
  if (targetId !== 'panel-request' && consentDocuments?.canLeave() === false) { showToast('กรุณาปิดพื้นที่เอกสารก่อนเปลี่ยนหน้า ร่างที่ยังไม่บันทึกยังอยู่', 'warning'); return Promise.resolve(false); }
  if (resumeBuilder.isBusy()) { showToast('กรุณารอการบันทึก Resume ก่อนเปลี่ยนเมนู', 'warning'); return Promise.resolve(false); }
  const leavingResumeBuilder = targetId !== 'panel-resume-builder' && document.getElementById('panel-resume-builder')?.classList.contains('active');
  if (leavingResumeBuilder && resumeBuilder.hasChanges() && !allowResumeDraft) {
    const opener = document.activeElement;
    showConfirmModal({ title: 'ออกจาก Resume ที่ยังไม่บันทึก?', message: 'ร่างยังอยู่เมื่อกลับมาใน Builder แต่จะหายเมื่อรีเฟรชหรือออกจากระบบ กรุณาบันทึกก่อนปิดหน้า', confirmLabel: 'ออกและเก็บร่างไว้',
      returnFocus: () => document.getElementById('panel-resume-builder')?.classList.contains('active') ? opener : targetId === 'panel-job-matching' ? document.querySelector('#resumeWorkspace h3') : document.querySelector('.sidebar-item.active'),
      onConfirm: () => activateDashboardPanel(targetId, { recordHistory, preserveEvaluation, resumeAction, allowResumeDraft: true }) });
    return Promise.resolve(false);
  }
  if (dailyLogWorkspace?.isBusy() || mentorModal?.classList.contains('open')) { showToast('กรุณาบันทึกหรือปิดฟอร์มที่กำลังใช้งานก่อนเปลี่ยนแท็บ', 'warning'); return Promise.resolve(false); }
  if (Object.values(placementWorkspaces).some(workspace => workspace.isSaving())) { showToast('กรุณารอให้บันทึกข้อมูลเสร็จก่อนเปลี่ยนหน้า', 'warning'); return Promise.resolve(false); }
  if (targetId !== 'panel-job-matching' && !studentCompanyWorkspace.canLeave()) return Promise.resolve(false);
  // The former upload destination now opens the combined project panel.
  if (targetId === "panel-report-upload") targetId = "panel-coop";
  const requestedId = targetId;
  targetId = placementTabs.resolve(targetId);
  if (!canOpenStudentPanel(currentStudent, targetId)) return Promise.resolve(false);
  const samePanel = document.getElementById(targetId)?.classList.contains('active');
  placementTabs.select(requestedId);
  const navigationId = targetId === 'panel-resume-builder' ? 'panel-job-matching' : targetId;
  sidebarItems.forEach((item) => item.classList.toggle("active", item.dataset.target === navigationId));
  revealNavigationItem(document.querySelector('.sidebar-menu'), [...sidebarItems].find(item => item.dataset.target === navigationId));
  contentPanels.forEach((panel) => panel.classList.toggle("active", panel.id === targetId));
  dashboardRoute = requestedId;
  const routeUrl = window.location.pathname + window.location.search + `#${requestedId}`;
  if (window.location.hash !== `#${requestedId}`) window.history[recordHistory ? 'pushState' : 'replaceState'](window.history.state, '', routeUrl);
  mentorStatusSync.setActive(placementTabs.isActive('panel-mentor'));
  studentCompanyWorkspace.setActive(targetId === 'panel-job-matching');
  if (targetId === 'panel-activities') {
    if (!studentActivities || !document.getElementById('activityCalendar').activityController) {
      const token = getStudentToken();
      studentActivities = mountStudentAnnualCalendar({
        root: document.getElementById('activityCalendar'),
        loadPeriod: async () => (await getCoopPrerequisiteCatalog()).data?.period,
        load: query => getActivitySchedule(query),
        isLive: () => !!token && getStudentToken() === token && !studentLogoutCompleted,
        onUnauthorized: () => { if (clearAuthentication({ expectedToken: token })) redirectToLogin(); },
      });
      return studentActivities.ready.then(() => true);
    }
    return studentActivities.refresh().then(() => true);
  }
  if (targetId === "panel-evaluate") {
    const recommendation = placementWorkspaces['panel-company-recommendation'].load();
    if ((preserveEvaluation || requestedId === 'panel-company-recommendation') && samePanel && evaluationTabVisited) return recommendation.then(() => true);
    evaluationTabVisited = true;
    return Promise.all([companyEvaluation.load(), recommendation]).then(([result]) => { if (result !== true) evaluationTabVisited = false; return result; });
  }
  if (targetId === 'panel-daily' && placementTabs.isActive('panel-mentor')) {
    const location = placementWorkspaces['panel-work-location'];
    return location.load({ force: !location.hasChanges() });
  }
  if (placementWorkspaces[requestedId]) return placementWorkspaces[requestedId].load({ force: requestedId === 'panel-work-location' && !placementWorkspaces[requestedId].hasChanges() });
  if (targetId === 'panel-overview') studentSupervisionWorkspace?.load({ force: !samePanel });
  if (targetId !== 'panel-coop') finalExam?.clear();
  if (requestedId === 'panel-daily') return dailyLogWorkspace?.load();
  if (targetId === "panel-request") { loadStudentConsentDocuments(); return loadCoopRequests(); }
  if (targetId === "panel-coop") loadStudentCoopProjectSections();
  if (targetId === 'panel-resume-builder') { resumeWorkspace?.setMode('builder'); resumeBuilder.load({ create: resumeAction === 'new' }); }
  if (targetId === "panel-job-matching") { refreshJobMatchingSource(); resumeWorkspace?.load(); }
  if (targetId === "panel-google-account") studentGoogleAccount?.load();
  if (['panel-profile', 'panel-google-account'].includes(targetId) && profilePanel.dataset.loadState !== 'loading'
    && !hasUnsavedStudentProfile() && !isStudentInfoSaving && !isStudentProfileSaving && !isProfileImageUploading
    && !profileWorkspace?.busy && !profilePdfImport?.busy) loadStudentProfile();
  if (targetId === 'panel-job-matching' && leavingResumeBuilder) {
    document.querySelector('#resumeWorkspace h3')?.focus({ preventScroll: true });
    document.getElementById('resumeWorkspace')?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  } else window.scrollTo({ top: 0, behavior: "smooth" });
  return Promise.resolve(true);
}

function navigateDashboardPanel(targetId, options = {}) {
  if (!currentStudent || studentLogoutCompleted || !getStudentToken()) return;
  if (mentorModal?.classList.contains("open")) return;
  const activePlacement = Object.entries(placementWorkspaces).find(([id]) => placementTabs.isActive(id));
  const proceed = () => activateDashboardPanel(targetId, { preserveEvaluation: true, ...options });
  if (placementTabs.isActive('panel-daily') && targetId !== 'panel-daily' && dailyLogWorkspace?.hasChanges()) {
    showConfirmModal({ title: 'มีบันทึกที่ยังไม่ได้บันทึก', message: 'ร่างจะคงอยู่เมื่อกลับมาในแท็บนี้ กรุณาบันทึกก่อนรีเฟรชหรือออกจากระบบ', confirmLabel: 'ไปยังแท็บที่เลือก', onConfirm: proceed }); return;
  }
  if (activePlacement && !placementTabs.sharesView(targetId, activePlacement[0]) && activePlacement[1].hasChanges()) {
    showConfirmModal({ title: 'ออกจากข้อมูลที่ยังไม่บันทึก?', message: 'ร่างยังอยู่เมื่อกลับมาในแท็บนี้ แต่จะหายเมื่อรีเฟรชหรือออกจากระบบ', confirmLabel: 'ไปยังแท็บที่เลือก', onConfirm: proceed }); return;
  }
  if (targetId !== 'panel-profile' && document.getElementById('panel-profile')?.classList.contains('active') && hasUnsavedStudentProfile()) {
    showConfirmModal({ title: 'ออกจากหน้าประวัติ?', message: 'Draft ยังอยู่เมื่อกลับมา แต่จะหายเมื่อรีเฟรชหรือออกจากระบบ', onConfirm: proceed }); return;
  }
  if (targetId !== 'panel-coop' && document.getElementById('panel-coop')?.classList.contains('active') && hasUnsavedProjectWork()) {
    const context = projectContext();
    showConfirmModal({ title: 'ออกจากหน้าโครงการ?', message: 'ร่างยังอยู่เมื่อกลับมา แต่จะหายเมื่อรีเฟรชหรือออกจากระบบ', onConfirm: () => context && acceptProjectResponse(context) && proceed() }); return;
  }
  return proceed();
}

window.addEventListener('hashchange', () => {
  if (!currentStudent || !getStudentToken()) return;
  const requested = window.location.hash.slice(1) || 'panel-overview';
  if (!document.getElementById(placementTabs.resolve(requested))?.classList.contains('content-panel')) return;
  // Keep URL and visible state consistent while an unsaved-draft dialog is open.
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + `#${dashboardRoute}`);
  navigateDashboardPanel(requested, { recordHistory: false });
});

window.addEventListener('resize', () => revealNavigationItem(document.querySelector('.sidebar-menu'), document.querySelector('.sidebar-item.active')));

sidebarItems.forEach(
  (item) => {
    item.addEventListener("click", event => {
      const targetId = item.dataset.target === 'panel-daily' ? 'panel-mentor' : item.dataset.target;
      if (placementTabs.isActive('panel-daily') && targetId !== 'panel-daily' && dailyLogWorkspace?.hasChanges()) {
        event.preventDefault(); event.stopImmediatePropagation();
        showConfirmModal({ title: 'มีบันทึกที่ยังไม่ได้บันทึก', message: 'ร่างจะคงอยู่เมื่อกลับมาในแท็บนี้ กรุณาบันทึกก่อนรีเฟรชหรือออกจากระบบ', confirmLabel: 'ไปยังเมนูที่เลือก', onConfirm: () => activateDashboardPanel(targetId) }); return;
      }
      const activePlacement = Object.entries(placementWorkspaces).find(([id]) => placementTabs.isActive(id));
      if (activePlacement && !placementTabs.sharesView(targetId, activePlacement[0]) && activePlacement[1].hasChanges()) {
        event.preventDefault(); event.stopImmediatePropagation();
        showConfirmModal({ title: 'ออกจากหน้าข้อมูลที่ยังไม่บันทึก?', message: 'ร่างยังอยู่เมื่อกลับมาในหน้านี้ แต่จะหายเมื่อรีเฟรชหรือออกจากระบบ', confirmLabel: 'ไปยังเมนูที่เลือก', onConfirm: () => activateDashboardPanel(targetId) }); return;
      }
      if (targetId && targetId !== "panel-coop" && document.getElementById("panel-coop")?.classList.contains("active") && hasUnsavedProjectWork()) {
        event.preventDefault(); event.stopImmediatePropagation();
        const context = projectContext();
        showConfirmModal({ title: "ออกจากหน้าโครงการ?", message: "ร่างหัวข้อและลิงก์ยังอยู่เมื่อกลับมาในหน้านี้ แต่จะหายหากรีเฟรชหรือปิดหน้า กรุณาบันทึกก่อนออกจากระบบ", confirmLabel: "ไปยังเมนูที่เลือก", onConfirm: () => context && acceptProjectResponse(context) && activateDashboardPanel(targetId) });
        return;
      }
      if (!targetId || targetId === "panel-profile" || !document.getElementById("panel-profile")?.classList.contains("active") || !hasUnsavedStudentProfile()) return;
      event.preventDefault(); event.stopImmediatePropagation();
      showConfirmModal({ title: "ออกจากหน้าประวัติ?", message: "Draft ยังอยู่เมื่อกลับมาในหน้านี้ แต่จะหายหากรีเฟรชหรือปิดหน้า กรุณาบันทึกก่อนออกจากระบบ", confirmLabel: "ไปยังเมนูที่เลือก", onConfirm: () => activateDashboardPanel(targetId) });
    }, true);
    item.addEventListener(
      "click",
      () => {
        const targetId =
          item.dataset.target;

        if (!targetId) {
          return;
        }

        activateDashboardPanel(targetId === 'panel-daily' ? 'panel-mentor' : targetId);
      }
    );
  }
);

// ==============================
// Job Matching
// ==============================

const jobMatchingSkillsBtn = document.getElementById("jobMatchingSkillsBtn");
const jobMatchingResumeBtn = document.getElementById("jobMatchingResumeBtn");
const jobMatchingCombinedBtn = document.getElementById("jobMatchingCombinedBtn");
const jobMatchingMessage = document.getElementById("jobMatchingMessage");
const jobMatchingLoading = document.getElementById("jobMatchingLoading");
const jobMatchingLoadingTitle = document.getElementById("jobMatchingLoadingTitle");
const jobMatchingLoadingCaption = document.getElementById("jobMatchingLoadingCaption");
const jobMatchingProgressValue = document.getElementById("jobMatchingProgressValue");
const jobMatchingProgressTrack = document.getElementById("jobMatchingProgressTrack");
const jobMatchingProgressFill = document.getElementById("jobMatchingProgressFill");
const jobMatchingProgressNote = document.getElementById("jobMatchingProgressNote");
const jobMatchingResults = document.getElementById("jobMatchingResults");
const jobMatchingEmpty = document.getElementById("jobMatchingEmpty");
const jobMatchingResultSource = document.getElementById("jobMatchingResultSource");
const jobMatchingAnalysis = document.getElementById("jobMatchingAnalysis");
const jobMatchingRetry = document.getElementById("jobMatchingRetry");
let resumeWorkspace = null;
let resumeState = { loaded: false, busy: false, ready: false, status: "unknown" };
let jobMatchingRequestSequence = 0, jobMatchingAbort = null, requestedMatchingSource = null;
let resumeChangeSequence = 0, resumeSkillsFallback = false;
let isJobMatchingLoading = false;
let lastMatchingSource = null;
let savedJobMatchingSource = null;
let jobMatchingSourceState = "idle";
let jobMatchingSourceSequence = 0;
let jobMatchingSourceVersion = 0;
let jobMatchingRetrySource = "skills";
let jobMatchingProgressTimer = null;
let jobMatchingProgressTimeout = null;
let jobMatchingProgress = 0;
let jobMatchingProgressStartedAt = 0;

function updateJobMatchingProgress(value) {
  jobMatchingProgress = value;
  jobMatchingProgressValue.textContent = `${value}%`;
  jobMatchingProgressTrack.setAttribute("aria-valuenow", String(value));
  jobMatchingProgressFill.style.width = `${value}%`;
}

function stopJobMatchingProgress() {
  if (jobMatchingProgressTimer !== null) {
    window.clearInterval(jobMatchingProgressTimer);
    jobMatchingProgressTimer = null;
  }
  if (jobMatchingProgressTimeout !== null) {
    window.clearTimeout(jobMatchingProgressTimeout);
    jobMatchingProgressTimeout = null;
  }
}

function startJobMatchingProgress() {
  stopJobMatchingProgress();
  jobMatchingProgressNote.textContent = "เปอร์เซ็นต์แสดงการรอการตอบกลับ ไม่ใช่ความคืบหน้าการวิเคราะห์จริง";
  updateJobMatchingProgress(0);
  jobMatchingProgressStartedAt = Date.now();
  jobMatchingProgressTimer = window.setInterval(() => {
    const elapsed = Math.min(Date.now() - jobMatchingProgressStartedAt, 5000);
    const ratio = elapsed / 5000;
    // Ease out: move quickly at first, then slow toward the 95% ceiling.
    updateJobMatchingProgress(Math.min(95, Math.round(95 * (1 - (1 - ratio) ** 2))));
    if (elapsed >= 5000) {
      window.clearInterval(jobMatchingProgressTimer);
      jobMatchingProgressTimer = null;
    }
  }, 50);
}

function waitForJobMatchingProgressMinimum() {
  const remaining = Math.max(0, 5000 - (Date.now() - jobMatchingProgressStartedAt));
  if (remaining === 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    jobMatchingProgressTimeout = window.setTimeout(() => {
      jobMatchingProgressTimeout = null;
      resolve();
    }, remaining);
  });
}

function completeJobMatchingProgress(sourceLabel) {
  stopJobMatchingProgress();
  return new Promise((resolve) => {
    const start = Date.now();
    jobMatchingProgressTimer = window.setInterval(() => {
      const ratio = Math.min(1, (Date.now() - start) / 250);
      updateJobMatchingProgress(Math.min(100, Math.round(95 + 5 * ratio)));
      if (ratio >= 1) {
        stopJobMatchingProgress();
        jobMatchingProgressNote.textContent = `วิเคราะห์จาก${sourceLabel}เสร็จแล้ว`;
        jobMatchingProgressTimeout = window.setTimeout(() => {
          jobMatchingProgressTimeout = null;
          resolve();
        }, 400);
      }
    }, 16);
  });
}

function renderJobMatchingSource() {
  const unavailable = jobMatchingSourceState === "error"
    ? "โหลดข้อมูลที่บันทึกไม่สำเร็จ กรุณาเปิดเมนูนี้ใหม่"
    : "กำลังโหลดข้อมูลที่บันทึก...";
  setText(document.getElementById("jobMatchingMajor"), savedJobMatchingSource
    ? savedJobMatchingSource.major?.trim() || "ยังไม่ได้ระบุ" : unavailable);
  const target = document.getElementById("jobMatchingSkills");
  if (target) {
    target.replaceChildren();
    if (!savedJobMatchingSource) {
      target.textContent = unavailable;
    } else {
      const skills = savedJobMatchingSource.computer_skills;
      if (skills.length) {
        const list = createJobMatchingElement("div", "", "job-skill-chips");
        skills.forEach((skill) => {
          const level = skill.proficiency_label || skill.proficiency;
          list.append(createJobMatchingElement("span", `${skill.skill_name}${level ? ` · ${level}` : ""}`, "job-skill-chip"));
        });
        target.append(list);
      }
      const related = savedJobMatchingSource.related_skills?.trim();
      if (related) target.append(createJobMatchingElement("p", `Related Skills: ${related}`, "job-related-skills"));
      if (!skills.length && !related) target.textContent = "ยังไม่ได้ระบุ";
    }
  }
  const modeButtons = [[jobMatchingSkillsBtn, "skills", "ทักษะ Profile", "fa-wand-magic-sparkles"], [jobMatchingResumeBtn, "resume", "Resume", "fa-file-lines"], [jobMatchingCombinedBtn, "combined", "ทักษะ + Resume", "fa-layer-group"]];
  for (const [button, mode, label, iconName] of modeButtons) {
    if (!button) continue;
    const pending = isJobMatchingLoading && requestedMatchingSource === mode;
    button.disabled = resumeState.busy || pending || (mode === 'resume' ? !resumeState.ready : mode === 'skills' ? jobMatchingSourceState !== 'ready' : jobMatchingSourceState !== 'ready' && !resumeState.ready);
    button.setAttribute('aria-pressed', String(lastMatchingSource === mode));
    button.setAttribute('aria-busy', String(pending));
    const icon = document.createElement('i'); icon.className = `fa-solid ${pending ? 'fa-spinner fa-spin' : iconName}`; icon.setAttribute('aria-hidden', 'true');
    button.replaceChildren(icon, document.createTextNode(` ${label}`));
  }
  const availability = document.getElementById('jobMatchingAvailability');
  if (availability) availability.textContent = resumeState.busy ? 'กำลังจัดการ Resume กรุณารอ…' : !resumeState.loaded ? 'ยังตรวจข้อมูล Resume ไม่สำเร็จ กรุณาโหลดข้อมูล Resume ด้านล่าง'
    : resumeState.ready ? 'Resume พร้อมใช้ · โหมดที่เลือกจะตรงกับแหล่งข้อมูลในผลวิเคราะห์จริง'
      : `${resumeState.status === 'missing' ? 'ยังไม่มี Resume' : resumeState.status === 'pending' ? 'กำลังอ่านข้อความ Resume' : 'Resume ยังไม่พร้อมใช้วิเคราะห์'} · ปิดโหมด Resume ชั่วคราว โหมดผสมจะใช้ทักษะ 100% เมื่อมีทักษะที่บันทึกไว้`;

}

function invalidateJobMatchingSource() {
  ++jobMatchingRequestSequence;
  jobMatchingAbort?.abort(); jobMatchingAbort = null;
  isJobMatchingLoading = false; requestedMatchingSource = null;
  stopJobMatchingProgress();
  if (jobMatchingLoading) jobMatchingLoading.hidden = true;
  jobMatchingResults?.setAttribute('aria-busy', 'false');
  if (jobMatchingRetry) jobMatchingRetry.hidden = true;
  jobMatchingRetrySource = 'skills';
  jobMatchingSourceVersion++;
  jobMatchingSourceSequence++;
  savedJobMatchingSource = null;
  jobMatchingSourceState = "idle";
  lastMatchingSource = null;
  jobMatchingResults?.replaceChildren();
  renderMatchingAnalysis(jobMatchingAnalysis, null);
  clearMessage(jobMatchingMessage);
  if (jobMatchingEmpty) jobMatchingEmpty.hidden = true;
  if (jobMatchingResultSource) { jobMatchingResultSource.hidden = true; jobMatchingResultSource.textContent = ""; }
  renderJobMatchingSource();
}

async function refreshJobMatchingSource() {
  const sequence = ++jobMatchingSourceSequence, token = getStudentToken();
  savedJobMatchingSource = null;
  jobMatchingSourceState = "loading";
  renderJobMatchingSource();
  try {
    const result = await getMyJobMatchingSource();
    if (sequence !== jobMatchingSourceSequence || token !== getStudentToken()) return;
    if (!Array.isArray(result?.matching_source?.computer_skills)) throw new Error("Invalid matching source");
    savedJobMatchingSource = result.matching_source;
    jobMatchingSourceState = "ready";
  } catch (error) {
    if (sequence !== jobMatchingSourceSequence || token !== getStudentToken()) return;
    savedJobMatchingSource = null;
    jobMatchingSourceState = "error";
    jobMatchingRetrySource = "skills";
    if (jobMatchingRetry) jobMatchingRetry.hidden = false;
    if (error.status === 401) { clearAuthentication(); redirectToLogin(); return; }
  }
  renderJobMatchingSource();
}

document.addEventListener("student-profile-state", (event) => {
  // Profile editors emit saved/ready only after receiving a persisted snapshot.
  // Ignore edit/draft notifications, and never read their form controls.
  if (!["saved", "ready"].includes(event.detail?.outcome)) return;
  invalidateJobMatchingSource();
  if (document.getElementById("panel-job-matching")?.classList.contains("active")) refreshJobMatchingSource();
});

function createJobMatchingElement(tag, value, className = "") {
  const element = document.createElement(tag);
  element.textContent = value;
  element.className = className;
  return element;
}

function renderJobMatches(matches) {
  const cards = matches.map((match) => createJobCard(match, { recommendation: true, canWrite: canUseCoopFeatures(currentStudent), onCompanyDetails: studentCompanyWorkspace.openCompany }));
  jobMatchingResults.replaceChildren(...cards);
}
async function refreshShownJobCapacity() {
  const token = getStudentToken();
  await Promise.allSettled([...(jobMatchingResults?.querySelectorAll('button[data-job-posting-id]') || [])].map(async button => {
    try {
      const result = await getPublishedJobPostingForCoopRequest(button.dataset.jobPostingId);
      if (token !== getStudentToken() || !button.isConnected) return;
      const job = result.data;
      button.closest('article')?.querySelector('.job-capacity')?.replaceWith(jobCapacityNode(document, job));
      button.disabled = !canUseCoopFeatures(currentStudent) || !job.capacity || job.capacity.remaining === 0;
      button.textContent = job.capacity?.remaining === 0 ? 'จำนวนรับเต็มแล้ว' : 'เขียนคำร้องสหกิจศึกษา';
    } catch { if (token === getStudentToken() && button.isConnected) { button.disabled = true; button.textContent = 'กรุณาค้นหาประกาศใหม่'; } }
  }));
  if (token === getStudentToken() && jobBrowserApplied) await loadJobBrowser(1);
}
const JOB_MATCHING_ERRORS = {
  400: "เลือกแหล่งข้อมูลสำหรับวิเคราะห์ไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง",
  403: "บัญชีนี้ไม่มีสิทธิ์ใช้งานการแนะนำตำแหน่งงาน",
  404: "ไม่พบข้อมูลนักศึกษา",
  409: "Resume เปลี่ยนระหว่างวิเคราะห์ กรุณาโหลดข้อมูล Resume แล้ววิเคราะห์อีกครั้ง",
  422: "ยังไม่มีข้อมูลเพียงพอ กรุณาบันทึกทักษะหรืออัปโหลด Resume ที่อ่านได้ก่อนวิเคราะห์",
  502: "ระบบได้รับผลการวิเคราะห์ที่ไม่สมบูรณ์ กรุณาลองใหม่อีกครั้ง",
  503: "ระบบวิเคราะห์ตำแหน่งงานไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่อีกครั้ง",
  504: "การวิเคราะห์ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง",
};

const JOB_MATCHING_SOURCE_LABELS = {
  skills: "ทักษะ",
  resume: "Resume",
  combined: "ทักษะและ Resume",
};

const JOB_MATCHING_CODE_ERRORS = {
  MATCH_PROFILE_TEXT_REQUIRED: "กรุณาบันทึกทักษะคอมพิวเตอร์หรือทักษะที่เกี่ยวข้องก่อนวิเคราะห์จากทักษะ",
  MATCH_RESUME_TEXT_REQUIRED: "กรุณาอัปโหลด Resume ที่ระบบสามารถอ่านข้อความได้ก่อนวิเคราะห์จาก Resume",
  MATCH_SOURCE_INVALID: "เลือกแหล่งข้อมูลสำหรับวิเคราะห์ไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง",
  MATCH_CANDIDATE_TEXT_REQUIRED: "ยังไม่มีทักษะที่บันทึกหรือ Resume ที่อ่านได้ กรุณาเพิ่มข้อมูลก่อนวิเคราะห์",
};
const RESUME_MATCHING_STATUS = {
  missing: "ยังไม่มี Resume กรุณาอัปโหลดไฟล์ก่อนวิเคราะห์จาก Resume",
  pending: "Resume ยังอยู่ระหว่างอ่านข้อความ กรุณารอแล้วลองวิเคราะห์อีกครั้ง",
  failed: "อ่านข้อความ Resume ไม่สำเร็จ กรุณาอัปโหลด PDF ที่อ่านข้อความได้แล้วลองอีกครั้ง",
  invalid: "ข้อความ Resume ยังไม่ผ่านเกณฑ์พร้อมใช้ กรุณาตรวจสอบไฟล์แล้วอัปโหลดใหม่",
};

async function loadJobMatches(source) {
  if (resumeState.busy || (source === 'resume' && !resumeState.ready)) return;
  jobMatchingAbort?.abort();
  jobMatchingAbort = new AbortController();
  const signal = jobMatchingAbort.signal, requestSequence = ++jobMatchingRequestSequence;
  requestedMatchingSource = source;
  isJobMatchingLoading = true;
  jobMatchingRetrySource = source;
  if (jobMatchingRetry) jobMatchingRetry.hidden = true;
  const sourceVersion = jobMatchingSourceVersion, sessionToken = getStudentToken();
  const sourceChanged = () => sessionToken !== getStudentToken()
    || sourceVersion !== jobMatchingSourceVersion || requestSequence !== jobMatchingRequestSequence;
  lastMatchingSource = null;
  jobMatchingResults.replaceChildren();
  renderMatchingAnalysis(jobMatchingAnalysis, null);
  jobMatchingResultSource.hidden = true;
  jobMatchingResultSource.textContent = "";
  jobMatchingResults.classList.remove("job-matching-content-in");
  jobMatchingEmpty.classList.remove("job-matching-content-in");
  jobMatchingMessage.classList.remove("job-matching-content-in");
  jobMatchingLoading.hidden = false;
  stopJobMatchingProgress();
  let sourceLabel = JOB_MATCHING_SOURCE_LABELS[source];
  const loadingText = `กำลังวิเคราะห์จาก${sourceLabel}...`;
  jobMatchingLoadingTitle.textContent = loadingText;
  jobMatchingLoadingCaption.textContent = source === "combined"
    ? "กำลังใช้ทักษะและข้อความ Resume ที่พร้อมใช้งาน โดยแสดงน้ำหนักจริงเมื่อวิเคราะห์เสร็จ"
    : source === "resume"
    ? "กำลังใช้ข้อความที่อ่านได้จาก Resume เพื่อจับคู่ตำแหน่งงาน"
    : "กำลังใช้ทักษะที่บันทึกไว้ในประวัตินักศึกษา";
  jobMatchingEmpty.hidden = true;
  jobMatchingResults.setAttribute("aria-busy", "true");
  renderJobMatchingSource();
  showMessage(jobMatchingMessage, loadingText, "loading");

  try {
    // Combined is the existing default API context; never send source=combined.
    const result = await getMyJobMatches({ source: source === "combined" ? undefined : source, signal });
    if (sourceChanged()) return;
    if (!Array.isArray(result?.matches)) {
      throw new Error("Invalid matching response");
    }
    if (!["skills", "resume", "combined"].includes(result.matching_analysis?.mode)) throw new Error("Invalid matching mode");
    if (sourceChanged()) return;
    if (result.matching_source) {
      if (!Array.isArray(result.matching_source?.computer_skills)) throw new Error("Invalid matching source");
      // Render the exact persisted projection used for this analysis, including
      // changes committed in another tab since the panel was opened.
      ++jobMatchingSourceSequence;
      savedJobMatchingSource = result.matching_source;
      jobMatchingSourceState = "ready";
      renderJobMatchingSource();
    }
    lastMatchingSource = result.matching_analysis.mode;
    sourceLabel = JOB_MATCHING_SOURCE_LABELS[lastMatchingSource];
    const sourceWeights = Object.entries(result.matching_analysis.weights || {}).map(([key, value]) => `${key === 'profile' ? 'ทักษะ' : 'Resume'} ${Math.round(value * 100)}%`).join(' + ');
    jobMatchingResultSource.textContent = `พบ ${result.matches.length} ตำแหน่ง · ${result.matching_analysis.computed ? 'ใช้' : 'ยังไม่ได้คำนวณ · เตรียมใช้'} ${sourceWeights || sourceLabel}`;
    if (result.matching_analysis.computed && !result.matching_analysis.model?.available) jobMatchingResultSource.textContent += ` · ${semanticStatusLabel(result.matching_analysis.model)}`;
    if (result.matching_analysis.fallback_reason) jobMatchingResultSource.textContent += result.matching_analysis.fallback_reason === 'resume_no_allowed_evidence'
      ? ' · ยังแยกหลักฐาน Resume ที่อนุญาตไม่ได้ จึงใช้ Profile' : ' · ใช้แหล่งข้อมูลที่พร้อมตาม fallback';
    jobMatchingResultSource.hidden = false;
    renderMatchingAnalysis(jobMatchingAnalysis, result.matching_analysis);
    renderJobMatches(result.matches);
    jobMatchingLoading.hidden = true;
    jobMatchingResults.classList.add("job-matching-content-in");
    jobMatchingEmpty.hidden = result.matches.length !== 0;
    if (!result.matches.length) {
      jobMatchingEmpty.classList.add("job-matching-content-in");
    }
    clearMessage(jobMatchingMessage);
    if (result.matches.length) {
      showMessage(jobMatchingMessage, `วิเคราะห์จาก${sourceLabel}เสร็จแล้ว พบตำแหน่งงานตาม Job Compatibility Score ${result.matches.length} ตำแหน่ง`, "success");
    } else {
      const noCandidates = result.matching_analysis?.candidate_job_count === 0 || result.matching_analysis?.computed === false;
      const noEvidence = result.matching_analysis?.candidate_has_evidence === false;
      const message = noEvidence ? 'ยังไม่พบหลักฐานทักษะหรือความสนใจตำแหน่งที่อนุญาตให้ใช้คำนวณ'
        : noCandidates ? "ยังไม่มีประกาศที่พร้อมวิเคราะห์"
        : "วิเคราะห์เสร็จแล้ว แต่ยังไม่มีประกาศที่มี Job Compatibility Score ถึงเกณฑ์แนะนำ";
      jobMatchingEmpty.querySelector("h4").textContent = message;
      jobMatchingEmpty.querySelector("p").textContent = noEvidence
        ? 'ตรวจทักษะ Profile หรือหัวข้อ Skills / About Me / ตำแหน่งที่สนใจใน Resume แล้วลองใหม่ ดูข้อจำกัดในวิธีวิเคราะห์'
        : noCandidates ? "ลองค้นหาประกาศทั้งหมดด้านล่าง หรือลองวิเคราะห์อีกครั้งเมื่อมีประกาศที่พร้อมใช้งาน"
        : "ลองตรวจสอบทักษะที่บันทึกไว้ หรือค้นหาประกาศทั้งหมดด้านล่าง ผลนี้ไม่ใช่การตัดสินคุณสมบัติ";
      showMessage(jobMatchingMessage, message, "info");
    }
    jobMatchingMessage.classList.add("job-matching-content-in");
  } catch (error) {
    if (sourceChanged()) return;
    stopJobMatchingProgress();
    jobMatchingLoading.hidden = true;
    jobMatchingResults.replaceChildren();
    renderMatchingAnalysis(jobMatchingAnalysis, null);
    jobMatchingResultSource.hidden = true;
    if (jobMatchingRetry) jobMatchingRetry.hidden = false;
    if (error.status === 401) {
      clearAuthentication();
      redirectToLogin();
      return;
    }
    showMessage(
      jobMatchingMessage,
      (error.data?.code === "MATCH_RESUME_TEXT_REQUIRED" ? RESUME_MATCHING_STATUS[error.data?.resume_status] : null)
        || JOB_MATCHING_CODE_ERRORS[error.data?.code] || JOB_MATCHING_ERRORS[error.status] || "การวิเคราะห์เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง",
      "error",
    );
    jobMatchingMessage.classList.add("job-matching-content-in");
  } finally {
    if (requestSequence === jobMatchingRequestSequence && sessionToken === getStudentToken()) {
      stopJobMatchingProgress(); jobMatchingLoading.hidden = true;
      isJobMatchingLoading = false; requestedMatchingSource = null; jobMatchingAbort = null;
      jobMatchingResults.setAttribute('aria-busy', 'false'); renderJobMatchingSource();
    }
  }
}

jobMatchingSkillsBtn?.addEventListener("click", () => loadJobMatches("skills"));
jobMatchingResumeBtn?.addEventListener("click", () => loadJobMatches("resume"));
jobMatchingCombinedBtn?.addEventListener("click", () => loadJobMatches("combined"));
jobMatchingRetry?.addEventListener("click", async () => {
  await resumeWorkspace?.load();
  if (jobMatchingRetrySource === "resume" && !resumeState.ready) jobMatchingRetrySource = "skills";
  if (jobMatchingSourceState !== "ready") await refreshJobMatchingSource();
  if (jobMatchingRetrySource !== "skills" || jobMatchingSourceState === "ready") loadJobMatches(jobMatchingRetrySource);
});
document.getElementById("editJobMatchingProfileBtn")?.addEventListener("click", () => {
  document.querySelector('.sidebar-item[data-target="panel-profile"]')?.click();
});

// General browsing is independent from scored recommendations and requires no skills.
let jobBrowserSequence = 0;
let jobBrowserLoading = false;
let jobBrowserApplied = null;
const jobBrowserForm = document.getElementById("jobBrowserForm");
const jobCategoryFilter = jobBrowserForm?.elements.namedItem('category');
if (jobCategoryFilter) populateJobCategorySelect(jobCategoryFilter);
const jobBrowserResults = document.getElementById("jobBrowserResults");
const jobBrowserMessage = document.getElementById("jobBrowserMessage");
const jobBrowserPagination = document.getElementById("jobBrowserPagination");
const jobProvinceNames = addressOptions({}, "province");
const jobProvinceOptions = jobBrowserForm?.elements.namedItem('province');
if (jobProvinceOptions) jobProvinceOptions.replaceChildren(...["", ...jobProvinceNames].map(name => {
  const option = document.createElement("option"); option.value = name; option.textContent = name || 'ทุกจังหวัด'; return option;
}));

function resetJobBrowser() {
  ++jobBrowserSequence;
  jobBrowserLoading = false;
  jobBrowserApplied = null;
  if (jobBrowserResults) studentCompanyWorkspace.renderJobBrowser(jobBrowserResults, null, { state: { title: 'ค้นหาประกาศรับสมัครงาน', description: 'เลือกตัวกรองแล้วกดค้นหา', name: 'search' } });
  jobBrowserResults?.setAttribute("aria-busy", "false");
  jobBrowserPagination?.replaceChildren();
  setButtonLoading(jobBrowserForm?.querySelector('button[type="submit"]'), false, "กำลังค้นหา...", "ค้นหา");
  clearMessage(jobBrowserMessage);
}

async function loadJobBrowser(page = 1) {
  if (!jobBrowserForm) return;
  const sequence = ++jobBrowserSequence, token = getStudentToken();
  const filters = page === 1 || !jobBrowserApplied ? new FormData(jobBrowserForm) : new Map(Object.entries(jobBrowserApplied));
  const enteredProvince = String(filters.get("province") || "").trim().replace(/^(?:จังหวัด\s*|จ\.\s*)/u, "").trim();
  const province = ["กรุงเทพ", "กรุงเทพฯ", "กทม", "กทม."].includes(enteredProvince) ? "กรุงเทพมหานคร" : enteredProvince === "ทุกจังหวัด" ? "" : enteredProvince;
  if (province && !jobProvinceNames.includes(province)) {
    resetJobBrowser();
    showMessage(jobBrowserMessage, "กรุณาเลือกจังหวัดจากรายการ 77 จังหวัด หรือล้างเพื่อค้นหาทุกจังหวัด", "error");
    return;
  }
  jobBrowserLoading = true;
  jobBrowserApplied = { q: String(filters.get('q') || '').trim(), category: filters.get('category') || '', province };
  studentCompanyWorkspace.renderJobBrowser(jobBrowserResults, null, { state: { title: 'กำลังค้นหาประกาศ', description: 'กรุณารอสักครู่', kind: 'loading', name: 'refresh' } });
  jobBrowserResults.setAttribute("aria-busy", "true");
  jobBrowserPagination.replaceChildren();
  const searchButton = jobBrowserForm.querySelector('button[type="submit"]');
  setButtonLoading(searchButton, true, "กำลังค้นหา...", "ค้นหา");
  showMessage(jobBrowserMessage, "กำลังค้นหาประกาศ...", "loading");
  try {
    const result = await getPublishedJobs({ ...jobBrowserApplied, page, company_id: jobBrowserCompanyId });
    if (sequence !== jobBrowserSequence || token !== getStudentToken()) return;
    if (!Array.isArray(result.jobs)) throw new Error("ข้อมูลประกาศไม่สมบูรณ์ กรุณาลองใหม่");
    studentCompanyWorkspace.renderJobBrowser(jobBrowserResults, result, { filtered: !!jobBrowserCompanyId || Object.values(jobBrowserApplied).some(Boolean) });
    studentCompanyWorkspace.renderJobPages(jobBrowserPagination, result, next => { if (!jobBrowserLoading) loadJobBrowser(next); });
    clearMessage(jobBrowserMessage);
  } catch (error) {
    if (sequence !== jobBrowserSequence || token !== getStudentToken()) return;
    if (error.status === 401) { clearAuthentication(); redirectToLogin(); return; }
    studentCompanyWorkspace.renderJobBrowser(jobBrowserResults, null, { state: { title: 'ค้นหาประกาศไม่สำเร็จ', description: 'กรุณากดค้นหาเพื่อลองอีกครั้ง', kind: 'error', name: 'warning' } });
    showMessage(jobBrowserMessage, error.message || "ค้นหาประกาศไม่สำเร็จ กรุณากดค้นหาอีกครั้ง", "error");
  } finally {
    if (sequence === jobBrowserSequence) {
      jobBrowserLoading = false;
      jobBrowserResults.setAttribute("aria-busy", "false");
      setButtonLoading(searchButton, false, "กำลังค้นหา...", "ค้นหา");
    }
  }
}
jobBrowserForm?.addEventListener("submit", (event) => { event.preventDefault(); if (!jobBrowserLoading) loadJobBrowser(1); });
for (const event of ["input", "change", "reset"]) jobBrowserForm?.addEventListener(event, () => {
  resetJobBrowser();
  showMessage(jobBrowserMessage, "ตัวกรองเปลี่ยนแล้ว กดค้นหาเพื่อดูประกาศจากหน้าแรก", "info");
});

// ==============================
// Resume
// ==============================

resumeWorkspace = mountStudentResume({ root: document.getElementById('resumeWorkspace'), getToken: getStudentToken,
  onUnauthorized: placementUnauthorized,
  onOpenBuilder: action => navigateDashboardPanel('panel-resume-builder', { resumeAction: action }),
  onState: state => { resumeState = state; renderJobMatchingSource(); resumeSkillsFallbackIfReady(); },
  onChange: outcome => {
    const change = ++resumeChangeSequence;
    resumeSkillsFallback = outcome === 'deleted';
    invalidateJobMatchingSource();
    if (outcome === 'mutating') return;
    const token = getStudentToken();
    refreshJobMatchingSource().then(() => {
      if (change !== resumeChangeSequence || token !== getStudentToken()) return;
      resumeSkillsFallbackIfReady();
    });
  },
});
document.getElementById('resumeBuilderReturn')?.addEventListener('click', () => navigateDashboardPanel('panel-job-matching'));
function resumeSkillsFallbackIfReady() {
  if (!resumeSkillsFallback || resumeState.busy || jobMatchingSourceState !== 'ready' || !document.getElementById('panel-job-matching')?.classList.contains('active')) return;
  resumeSkillsFallback = false; loadJobMatches('skills');
}
function resetResumeSelection() { ++resumeChangeSequence; resumeSkillsFallback = false; resumeWorkspace?.reset(); }
document.addEventListener('student-resume-source', async event => {
  const token = getStudentToken();
  invalidateJobMatchingSource();
  await resumeWorkspace?.load();
  if (token !== getStudentToken()) return;
  resumeSkillsFallback = event.detail?.outcome === 'deleted';
  await refreshJobMatchingSource(); resumeSkillsFallbackIfReady();
});

document.querySelector('.job-matching-modes')?.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const buttons = [...event.currentTarget.querySelectorAll('button:not(:disabled)')];
  if (!buttons.length) return;
  event.preventDefault();
  const index = buttons.indexOf(document.activeElement);
  buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length].focus();
});

// ==============================
// Cooperative request
// ==============================

const COOP_ACTIVE_STATUSES = new Set([
  "submitted",
  "staff_review",
  "advisor_review",
  "department_head_review",
  "approved",
  "document_issued",
  "in_progress",
]);

const COOP_CANCELLABLE_STATUSES = new Set([
  "submitted",
  "staff_review",
  "advisor_review",
  "department_head_review",
]);

const COOP_STATUS_META = {
  submitted: {
    label: "ยื่นคำร้องแล้ว",
    summary: "ส่งคำร้องเรียบร้อยแล้ว กำลังรออาจารย์ที่ปรึกษาประจำชั้นพิจารณา",
    step: 1,
  },
  staff_review: {
    label: "สถานะเดิม: รอเจ้าหน้าที่",
    summary: "คำร้องจากกระบวนการเดิม กรุณาตรวจสอบสถานะหลังปรับปรุงระบบ",
    step: 2,
  },
  advisor_review: {
    label: "รออาจารย์ที่ปรึกษาพิจารณา",
    summary: "คำร้องอยู่ระหว่างรออาจารย์ที่ปรึกษาพิจารณา",
    step: 2,
  },
  department_head_review: {
    label: "รอหัวหน้าภาควิชาพิจารณา",
    summary: "ผ่านการอนุมัติจากอาจารย์ที่ปรึกษาแล้ว รอหัวหน้าภาควิชาพิจารณา",
    step: 3,
  },
  approved: {
    label: "อนุมัติแล้ว",
    summary: "คำร้องได้รับการอนุมัติแล้ว",
    step: 4,
    approvalComplete: true,
  },
  document_issued: {
    label: "ออกเอกสารแล้ว",
    summary: "ระบบดำเนินการออกเอกสารส่งตัวแล้ว",
    step: 4,
    approvalComplete: true,
  },
  in_progress: {
    label: "กำลังปฏิบัติงานสหกิจศึกษา",
    summary: "คุณอยู่ระหว่างปฏิบัติงานสหกิจศึกษา",
    step: 4,
    approvalComplete: true,
  },
  rejected: {
    label: "ไม่ได้รับการอนุมัติ",
    summary: "คำร้องนี้ไม่ได้รับการอนุมัติ คุณสามารถตรวจสอบรายละเอียดได้จากประวัติคำร้อง",
    step: 0,
    terminal: true,
  },
  cancelled: {
    label: "ยกเลิกคำร้อง",
    summary: "คำร้องนี้ถูกยกเลิกแล้ว คุณสามารถสร้างคำร้องใหม่ได้เมื่อพร้อม",
    step: 0,
    terminal: true,
  },
};

const COOP_DELIVERY_LABELS = {
  self_submit: "นักศึกษานำหนังสือไปยื่นด้วยตนเอง",
  postal: "ให้ภาควิชาฯ จัดส่งให้ทางไปรษณีย์",
  email: "จัดส่งให้ทาง E-mail",
};

const createRequestBtn = document.getElementById("createRequestBtn");
const createAnotherCoopRequestBtn = document.getElementById("createAnotherCoopRequestBtn");
const coopRequestMessage = document.getElementById("coopRequestMessage");
const coopRequestEmpty = document.getElementById("coopRequestEmpty");
const coopRequestCurrent = document.getElementById("coopRequestCurrent");
let currentDocumentTracking, detailDocumentTracking;
const coopRequestHistory = document.getElementById("coopRequestHistory");
const coopRequestHistoryBody = document.getElementById("coopRequestHistoryBody");
const coopRequestHistoryEmpty = document.getElementById("coopRequestHistoryEmpty");
const coopCurrentStatus = document.getElementById("coopCurrentStatus");
const coopCurrentHeading = document.getElementById("coopCurrentHeading");
const coopCurrentSubheading = document.getElementById("coopCurrentSubheading");
const coopCurrentStatusSummary = document.getElementById("coopCurrentStatusSummary");
const coopCurrentCompany = document.getElementById("coopCurrentCompany");
const coopCurrentProvince = document.getElementById("coopCurrentProvince");
const coopCurrentSubmittedAt = document.getElementById("coopCurrentSubmittedAt");
const coopCurrentStartDate = document.getElementById("coopCurrentStartDate");
const coopCurrentEndDate = document.getElementById("coopCurrentEndDate");
const coopCurrentDeliveryMethods = document.getElementById("coopCurrentDeliveryMethods");
const coopCurrentStepper = document.getElementById("coopCurrentStepper");
const viewCurrentCoopRequestBtn = document.getElementById("viewCurrentCoopRequestBtn");
const cancelCoopRequestBtn = document.getElementById("cancelCoopRequestBtn");
const coopRequestModal = document.getElementById("coopRequestModal");
const closeCoopRequestModalBtn = document.getElementById("closeCoopRequestModal");
const cancelCoopRequestModalBtn = document.getElementById("cancelCoopRequestModal");
const coopRequestForm = document.getElementById("coopRequestForm");
const coopRequestFormMessage = document.getElementById("coopRequestFormMessage");
const coopCompanySearch = document.getElementById("coopCompanySearch");
const coopCompanySearchResults = document.getElementById("coopCompanySearchResults");
const coopManualCompanyBtn = document.getElementById("coopManualCompanyBtn");
const coopCompanyDuplicateMessage = document.getElementById("coopCompanyDuplicateMessage");
const coopSelectedJobPosting = document.getElementById("coopSelectedJobPosting");
let selectedCoopCompanyId = null;
let selectedCoopJobPostingId = null;
let selectedCoopJobCapacity = null;
let companySearchTimer = null;
let companySearchSequence = 0;
let companyDuplicateSequence = 0;
const saveCoopRequestBtn = document.getElementById("saveCoopRequestBtn");
const coopRequestDetailModal = document.getElementById("coopRequestDetailModal");
const closeCoopRequestDetailModalBtn = document.getElementById("closeCoopRequestDetailModal");
const coopRequestDetailContent = document.getElementById("coopRequestDetailContent");
const coopRequestDetailMessage = document.getElementById("coopRequestDetailMessage");
const coopRequestDetailData = document.getElementById("coopRequestDetailData");
const coopDetailStudent = document.getElementById("coopDetailStudent");
const coopDetailDocument = document.getElementById("coopDetailDocument");
const coopDetailRequest = document.getElementById("coopDetailRequest");
const coopDetailDeliveryMethods = document.getElementById("coopDetailDeliveryMethods");
const coopDetailSigner = document.getElementById("coopDetailSigner");
const coopDetailStepper = document.getElementById("coopDetailStepper");
const coopDetailStatus = document.getElementById("coopDetailStatus");
const coopAdvisorName = document.getElementById("coopAdvisorName");
const closeCoopRequestDetailFooterBtn = document.getElementById("closeCoopRequestDetailFooterBtn");
const coopCreateFocus = profileModalFocus(coopRequestModal, createRequestBtn);
const coopDetailFocus = profileModalFocus(coopRequestDetailModal, viewCurrentCoopRequestBtn);

let coopRequests = [];
let currentCoopRequest = null;
let coopRequestsLoading = false;
let coopRequestsLoaded = false;
let coopRequestsLoadError = false;
let coopRequestSubmitting = false;
let coopRequestCancelling = false;
let coopRequestDetailLoading = false;
let coopRequestDetailId = null;
let coopRequestDetailSequence = 0;
let coopRequestModalReturnFocus = null;
let coopRequestDetailModalReturnFocus = null;

// Student.major is the saved Profile source; unsaved Profile edits are not used.
const COOP_PREREQUISITE_COURSES = { IT: [], INE: [] };
const COOP_GRADE_OPTIONS = ["A", "B+", "B", "C+", "C", "D+", "D", "F"];
const coopPrerequisiteCourses = document.getElementById("coopPrerequisiteCourses");
const coopPrerequisiteContext = document.getElementById("coopPrerequisiteContext");
let coopPrerequisiteProgram = null;
let coopPrerequisiteState = new Map();
const coopCourseDrafts = new Map();
let coopAcademicDetail;
let coopCatalogLoading = false;
let coopCatalogError = null;
let coopPendingSubmitConfirm = false, closeCoopPendingConfirm;
let coopPreviewFailed = false;
let coopCatalogRevision = null;
let coopCatalogSequence = 0;
let coopCriteriaContext = null, coopPeriodId = '', coopDraftScope = null, coopPreviewSequence = 0, coopPreviewTimer, coopEligibilityResult = null;
let coopCriteriaYear = null;
const coopEligibilityPreview = document.createElement('section');
coopPrerequisiteContext?.after(coopEligibilityPreview);
async function refreshCoopEligibilityPreview() {
  const ticket = ++coopPreviewSequence, token = getStudentToken(), revision = coopCatalogRevision;
  coopEligibilityResult = null; coopPreviewFailed = false; renderCoopClassAdvisor();
  if (!revision || coopCatalogLoading || coopCatalogError) { coopEligibilityPreview.replaceChildren(); return; }
  renderEligibility(coopEligibilityPreview, null, { courses: false, compact: true });
  try {
    const result = await previewCoopEligibility({ academic_period_id: coopPeriodId, academic_year:coopCriteriaYear, prerequisite_catalog_revision: revision,
      prerequisite_courses: getCoopPrerequisiteData().map(({ course_code, status, grade }) => ({ course_code, status: status || 'unselected', grade })) });
    if (ticket !== coopPreviewSequence || token !== getStudentToken() || revision !== coopCatalogRevision) return;
    if (typeof result?.data?.can_submit !== 'boolean') throw Error('ข้อมูลประเมินยังไม่พร้อม กรุณาโหลดใหม่หรือติดต่อเจ้าหน้าที่');
    coopEligibilityResult = result.data;
    if (result.data.gpax && coopCriteriaContext) {
      coopCriteriaContext.gpax = result.data.gpax.actual;
      const display = coopPrerequisiteContext?.querySelector('[data-context-field="gpax"]');
      if (display) display.textContent = result.data.gpax.actual ?? 'ยังไม่ระบุ กรุณาอัปเดตประวัติ';
      const state = coopPrerequisiteContext?.querySelector('[data-context-field="gpax-status"]');
      if (state) { state.textContent = ELIGIBILITY_LABELS[result.data.gpax.status] || 'ยังไม่ระบุ'; state.dataset.status = result.data.gpax.status; }
    }
    renderCoopClassAdvisor();
    if (['incomplete', 'pending_grades'].includes(result.data.status)) coopEligibilityPreview.replaceChildren();
    else renderEligibility(coopEligibilityPreview, result.data, { courses: false, compact: true });
    for (const course of result.data.courses || []) {
      const resultNode = document.getElementById(`coop-criteria-result-${course.course_code}`);
      if (resultNode) { resultNode.textContent = ELIGIBILITY_LABELS[course.status]; resultNode.dataset.status = course.status; }
    }
  } catch (error) {
    if (ticket === coopPreviewSequence && token === getStudentToken()) {
      coopPreviewFailed = true; coopEligibilityPreview.dataset.status = 'error'; renderCoopClassAdvisor();
      coopEligibilityPreview.textContent = error.status >= 400 && error.status < 500
        ? error.message || 'ยังประเมินไม่ได้ กรุณาตรวจสอบข้อมูลอีกครั้ง'
        : 'ไม่สามารถประเมินคุณสมบัติได้ กรุณาลองอีกครั้งหรือติดต่อเจ้าหน้าที่ ข้อมูลที่กรอกยังอยู่';
    }
  }
}
function scheduleCoopEligibilityPreview() {
  ++coopPreviewSequence; clearTimeout(coopPreviewTimer); coopEligibilityResult = null;
  coopPreviewFailed = false;
  coopPrerequisiteCourses?.querySelectorAll('.coop-course-status').forEach(state => { state.textContent = 'กำลังประเมิน...'; delete state.dataset.status; });
  const gpaxState = coopPrerequisiteContext?.querySelector('[data-context-field="gpax-status"]');
  if (gpaxState) { gpaxState.textContent = 'รอประเมิน'; delete gpaxState.dataset.status; }
  if (coopCatalogRevision && !coopCatalogError && !coopCatalogLoading) renderEligibility(coopEligibilityPreview, null, { courses: false, compact: true });
  renderCoopClassAdvisor(); coopPreviewTimer = setTimeout(refreshCoopEligibilityPreview, 300);
}
let coopClassAdvisor = null;
let coopClassAdvisorLoading = false;
let coopClassAdvisorSequence = 0;
let coopHeadContext = null;
let coopHeadLoading = false;
let coopHeadError = null;
let coopHeadSequence = 0;
let coopRequestHasDraft = false;

function renderCoopPreviewHead() {
  renderCoopHeadApproval({ department_head: coopHeadContext }, document.getElementById('coopPreviewHeadApproval'), {
    loading: coopHeadLoading, error: coopHeadError, preview: true,
  });
  renderCoopClassAdvisor();
}

async function loadCoopDepartmentHead() {
  const sequence = ++coopHeadSequence, token = getStudentToken();
  coopHeadLoading = true; coopHeadError = null; coopHeadContext = null;
  renderCoopPreviewHead();
  try {
    const result = await readWithRecovery(getDepartmentHead, () => sequence === coopHeadSequence && token === getStudentToken());
    if (sequence !== coopHeadSequence || token !== getStudentToken()) return;
    if (!result?.data || typeof result.data.resolution !== 'string') throw Error('ข้อมูลหัวหน้าภาควิชาไม่ถูกต้อง กรุณาลองอีกครั้ง');
    coopHeadContext = result.data;
  } catch (error) {
    if (sequence !== coopHeadSequence || token !== getStudentToken()) return;
    coopHeadError = getCoopRequestErrorMessage(error, 'โหลดข้อมูลหัวหน้าภาควิชา');
  } finally {
    if (sequence === coopHeadSequence) { coopHeadLoading = false; renderCoopPreviewHead(); }
  }
}

function coopAdvisorWarning() {
  if (hasAdvisorSelectionChanged) return 'มีการเปลี่ยนอาจารย์ที่ยังไม่ได้บันทึก กรุณาบันทึกในเมนูประวัตินักศึกษาก่อนยื่นคำร้อง ข้อมูลคำร้องที่กรอกยังอยู่';
  if (coopClassAdvisorLoading) return 'กำลังตรวจสอบอาจารย์ที่ปรึกษาประจำชั้นที่บันทึกไว้...';
  return coopClassAdvisor?.ready ? null : coopClassAdvisor?.message || 'กรุณาโหลดข้อมูลอาจารย์ที่ปรึกษาประจำชั้นก่อนยื่นคำร้อง';
}

function renderCoopClassAdvisor() {
  setText(coopAdvisorName, coopClassAdvisor?.advisor ? formatTeacherName(coopClassAdvisor.advisor) : coopClassAdvisorLoading ? 'กำลังตรวจสอบข้อมูลที่บันทึกไว้' : 'ยังไม่มีข้อมูลอาจารย์ที่พร้อมพิจารณา');
  const warning = coopAdvisorWarning();
  const status = document.getElementById('coopClassAdvisorStatus');
  setText(status, warning || '');
  if (status) status.hidden = !warning;
  const counts = document.getElementById('coopSubmissionCounts'), evaluation = coopEligibilityResult;
  if (counts) counts.textContent = evaluation?.counts
    ? `ผ่าน ${evaluation.counts.passed} วิชา · กำลังศึกษา ${evaluation.counts.studying_pending} วิชา · ไม่ผ่าน ${evaluation.counts.failed} วิชา · ยังไม่ระบุ / ไม่ถูกต้อง ${evaluation.counts.missing_invalid} วิชา`
    : coopPreviewFailed ? 'ยังประเมินรายวิชาไม่สำเร็จ' : coopCatalogLoading || coopCatalogRevision && !coopCatalogError ? 'กำลังตรวจสอบรายวิชา...' : 'ยังไม่มีผลประเมินล่าสุด';
  if (saveCoopRequestBtn) saveCoopRequestBtn.disabled = coopRequestSubmitting || coopPendingSubmitConfirm || selectedCoopJobCapacity?.remaining === 0 || Boolean(coopAdvisorWarning()) || coopHeadLoading || Boolean(coopHeadError) || !['resolved', 'ambiguous'].includes(coopHeadContext?.resolution) || coopCatalogLoading || Boolean(coopCatalogError) || !coopCatalogRevision || coopCriteriaContext?.schema_ready === false || coopCriteriaContext?.submission_open!==true || evaluation?.can_submit !== true || Boolean(validateCoopRequestForm(getCoopRequestFormData()));
}

async function loadCoopClassAdvisor() {
  const sequence = ++coopClassAdvisorSequence, token = getStudentToken();
  coopClassAdvisorLoading = true; coopClassAdvisor = null; renderCoopClassAdvisor();
  try {
    const result = await readWithRecovery(getClassAdvisorReadiness, () => sequence === coopClassAdvisorSequence && token === getStudentToken());
    if (sequence !== coopClassAdvisorSequence || token !== getStudentToken()) return;
    if (typeof result?.data?.ready !== 'boolean') throw Error('ข้อมูลอาจารย์ที่ปรึกษาไม่ถูกต้อง กรุณาลองอีกครั้ง');
    coopClassAdvisor = result.data;
  } catch (error) {
    if (sequence !== coopClassAdvisorSequence || token !== getStudentToken()) return;
    coopClassAdvisor = { ready: false, message: error.message || 'ตรวจสอบอาจารย์ที่ปรึกษาไม่สำเร็จ กรุณาลองอีกครั้ง' };
  } finally {
    if (sequence === coopClassAdvisorSequence) { coopClassAdvisorLoading = false; renderCoopClassAdvisor(); }
  }
}

document.addEventListener('coop-advising:changed', () => {
  if (!getStudentToken() || studentLogoutCompleted) return;
  loadCoopClassAdvisor(); loadProjectAdvisorRequest();
});

async function loadCoopPrerequisiteCatalog(academicYear = coopCriteriaYear) {
  ++coopPreviewSequence; clearTimeout(coopPreviewTimer); coopEligibilityResult = null;
  coopPreviewFailed = false;
  const selectedProgram = coopPrerequisiteProgram, sequence = ++coopCatalogSequence, session = getStudentToken();
  coopCriteriaContext = null; coopPeriodId = ''; coopCatalogRevision = null; coopEligibilityPreview.replaceChildren();
  if (!selectedProgram) { coopCatalogLoading = false; coopCatalogRevision = null; coopCatalogError = "กรุณาตรวจสอบสาขา IT / INE ในประวัตินักศึกษา"; renderCoopPrerequisiteCourses(); return; }
  coopCatalogLoading = true; coopCatalogError = null; renderCoopPrerequisiteCourses();
  try {
    const result = await getCoopPrerequisiteCatalog(undefined,Number.isInteger(academicYear) ? academicYear : coopCriteriaYear), catalog = result?.data;
    if (sequence !== coopCatalogSequence || selectedProgram !== coopPrerequisiteProgram || session !== getStudentToken()) return;
    if (catalog?.program !== selectedProgram || !Array.isArray(catalog.courses) || typeof catalog.revision !== "string") throw new Error("ข้อมูลรายวิชาไม่ตรงกับสาขาปัจจุบัน กรุณาโหลดประวัติใหม่");
    COOP_PREREQUISITE_COURSES[selectedProgram] = catalog.courses;
    const scope = catalog.criteria ? `${selectedProgram}:${catalog.criteria.academic_year}:${catalog.criteria.id}` : null;
    if (scope && coopDraftScope && scope !== coopDraftScope) {
      coopCourseDrafts.set(coopDraftScope, coopPrerequisiteState);
      coopPrerequisiteState = coopCourseDrafts.get(scope) || new Map();
      showMessage(coopRequestFormMessage, 'ภาคหรือชุดเกณฑ์เปลี่ยนแล้ว ระบบเก็บร่างรายวิชาเดิมแยกไว้ กรุณาตรวจเกณฑ์ใหม่ก่อนยื่น ข้อมูลส่วนอื่นยังอยู่', 'error');
    }
    if (scope) coopDraftScope = scope;
    for (const course of catalog.courses) {
      const saved = (catalog.saved_results || []).find(row => row.course_code === course.course_code);
      if (saved) {
        if (saved.source !== 'verified_request' || !COOP_GRADE_OPTIONS.includes(saved.grade) || (saved.status === 'failed' ? saved.grade !== 'F' : saved.status !== 'passed' || saved.grade === 'F')) throw Error('ข้อมูลผลการเรียนเดิมไม่พร้อม กรุณาโหลดใหม่');
        coopPrerequisiteState.set(course.course_code, { status: saved.status, grade: saved.grade, source: saved.source });
      } else if (coopPrerequisiteState.get(course.course_code)?.source === 'verified_request') coopPrerequisiteState.delete(course.course_code);
    }
    coopPeriodId = catalog.academic_period_id || '';
    coopCriteriaYear = catalog.criteria_academic_year ?? null;
    coopCatalogRevision = catalog.criteria && catalog.courses.length && catalog.schema_ready ? catalog.revision : null;
    coopCriteriaContext = catalog;
    coopCatalogError = !catalog.schema_ready ? 'ระบบบันทึกเกณฑ์ยังไม่พร้อม กรุณาติดต่อเจ้าหน้าที่'
      : !coopCatalogRevision ? catalog.message || 'ยังไม่มีเกณฑ์ที่พร้อมใช้งานสำหรับปีการศึกษานี้ กรุณาติดต่อเจ้าหน้าที่' : null;
  } catch (error) {
    if (sequence !== coopCatalogSequence || session !== getStudentToken()) return;
    coopCatalogError = error.status >= 400 && error.status < 500
      ? error.message || 'ไม่สามารถโหลดเกณฑ์ได้ กรุณาตรวจสอบข้อมูลอีกครั้ง'
      : 'ไม่สามารถโหลดเกณฑ์ได้ กรุณาลองอีกครั้งหรือติดต่อเจ้าหน้าที่';
  } finally {
    if (sequence === coopCatalogSequence && session === getStudentToken()) { coopCatalogLoading = false; renderCoopPrerequisiteCourses(); scheduleCoopEligibilityPreview(); }
  }
}

function syncCoopPrerequisiteProgram(reset = false) {
  const major = currentStudent?.major;
  const program = major === "IT" || major === "INE" ? major : null;
  if (reset || program !== coopPrerequisiteProgram) {
    coopPrerequisiteProgram = program;
    // Discard old course state rather than reusing positional values across programs.
    coopPrerequisiteState = new Map();
    coopCourseDrafts.clear();
    coopCatalogRevision = null;
    coopCriteriaYear = null;
    coopDraftScope = null;
    renderCoopPrerequisiteCourses();
    loadCoopPrerequisiteCatalog();
  }
}

function getCoopPrerequisiteData() {
  syncCoopPrerequisiteProgram();
  return (COOP_PREREQUISITE_COURSES[coopPrerequisiteProgram] || []).map((course) => {
    const state = coopPrerequisiteState.get(course.course_code);
    const status = ['passed', 'studying', 'failed', 'unselected'].includes(state?.status) ? state.status : null;
    return {
      course_code: course.course_code,
      course_name: course.course_name,
      status,
      grade: ['passed', 'failed'].includes(status) ? String(state?.grade || "").trim() || null : null,
    };
  });
}

function renderCoopPrerequisiteCourses() {
  if (!coopPrerequisiteCourses) return;
  coopPrerequisiteCourses.replaceChildren();
  const courses = COOP_PREREQUISITE_COURSES[coopPrerequisiteProgram] || [];
  renderCoopClassAdvisor();
  coopPrerequisiteCourses.setAttribute("aria-busy", String(coopCatalogLoading));
  const context = coopCriteriaContext, waiting = coopCatalogLoading ? 'กำลังโหลด...' : 'ยังไม่กำหนด';
  coopPrerequisiteContext?.replaceChildren();
  const summary = document.createElement('dl'); summary.className = 'coop-criteria-context';
  for (const [key, label, value] of [
    ['program', 'หลักสูตร', context?.program === 'IT' ? 'วิทยาศาสตรบัณฑิต (IT)' : context?.program === 'INE' ? 'วิศวกรรมศาสตรบัณฑิต (INE)' : waiting],
    ['period', 'ภาคการศึกษาที่เปิดรับคำร้อง', context?.period ? `${context.period.academic_year} / ภาค ${context.period.semester}` : context ? 'ยังไม่เปิดรับคำร้อง' : waiting],
    ['criteria-year','ปีการศึกษาของเกณฑ์',context?.criteria_academic_year ?? waiting],
    ['gpax', 'GPAX จากประวัตินักศึกษา', context && !coopCatalogLoading ? context.gpax ?? 'ยังไม่ระบุ กรุณาอัปเดตประวัติ' : waiting],
    ['threshold', 'GPAX ที่กำหนด', context?.criteria?.operator === 'gt' ? `> ${context.criteria.threshold}` : waiting],
    ['gpax-status', 'ผลตรวจ GPAX', coopEligibilityResult?.gpax ? ELIGIBILITY_LABELS[coopEligibilityResult.gpax.status] || 'ยังไม่ระบุ' : 'รอประเมิน'],
  ]) { const group = document.createElement('div'), term = document.createElement('dt'), detail = document.createElement('dd'); term.textContent = label; detail.textContent = value; detail.dataset.contextField = key;
    if (key === 'gpax-status' && coopEligibilityResult?.gpax) detail.dataset.status = coopEligibilityResult.gpax.status;
    group.append(term, detail); summary.append(group); }
  coopPrerequisiteContext?.append(summary);
  if(context && Array.isArray(context.criteria_years) && context.criteria_years.length) {
    const label=document.createElement('label'), select=document.createElement('select');label.textContent='เลือกปีการศึกษาของเกณฑ์ (พ.ศ.)';select.id='coopCriteriaYearSelect';select.disabled=coopCatalogLoading || coopRequestSubmitting;label.htmlFor=select.id;
    const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='เลือกปีการศึกษาที่ต้องการตรวจ';select.append(placeholder);
    const years=[...new Set([...context.criteria_years,...(context.criteria_academic_year ? [context.criteria_academic_year] : [])])].sort((a,b)=>b-a);
    for(const value of years){const option=document.createElement('option');option.value=String(value);option.textContent=String(value);select.append(option);}
    select.value=context.criteria_academic_year ? String(context.criteria_academic_year) : '';
    select.addEventListener('change',()=>{if(select.value)loadCoopPrerequisiteCatalog(Number(select.value));});label.append(select);coopPrerequisiteContext?.append(label);
  }
  if(context?.submission_message) {const notice=document.createElement('p');notice.textContent=context.submission_message;notice.setAttribute('role','status');coopPrerequisiteContext?.append(notice);}
  if (coopCatalogLoading || coopCatalogError || !courses.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 4;
    cell.setAttribute('role', coopCatalogError ? 'alert' : 'status');
    cell.textContent = coopCatalogLoading ? "กำลังโหลดรายวิชาที่ใช้งาน..." : coopCatalogError || "ไม่มีรายวิชาที่เปิดใช้งานในสาขานี้";
    row.append(cell);
    coopPrerequisiteCourses.append(row);
    return;
  }
  courses.forEach((course) => {
    const code = course.course_code;
    const state = coopPrerequisiteState.get(code) || { status: null, grade: null };
    coopPrerequisiteState.set(code, state);
    const row = document.createElement("tr");
    row.setAttribute('role', 'row');
    row.dataset.courseCode = code;
    const name = document.createElement("th"); name.scope = 'row'; name.dataset.label = 'รายวิชา';
    const courseCode = document.createElement('small'), courseName = document.createElement('strong'); courseCode.textContent = code; courseName.textContent = course.course_name;
    name.append(courseCode, courseName); name.setAttribute('role', 'rowheader');
    if (course.english_name) { const english = document.createElement('small'); english.textContent = course.english_name; name.append(english); }
    const minimum = document.createElement('td'); minimum.dataset.label = 'เกรดขั้นต่ำ'; minimum.textContent = course.minimum_grade || 'ยังไม่กำหนด';
    const gradeCell = document.createElement("td");
    gradeCell.dataset.label = 'ผลการเรียน';
    const grade = document.createElement("select");
    grade.id = `coop-grade-${code}`;
    grade.setAttribute("aria-label", `ผลการเรียน ${code}`);
    grade.setAttribute('aria-describedby', 'coopPrerequisiteNotice');
    for (const value of ["", 'studying', ...COOP_GRADE_OPTIONS]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value === 'studying' ? 'กำลังศึกษา / รอผล' : value || "เลือกผลการเรียน";
      grade.append(option);
    }
    if (state.grade && !COOP_GRADE_OPTIONS.includes(state.grade)) {
      const legacy = document.createElement("option");
      legacy.value = state.grade;
      legacy.textContent = `${state.grade} (ข้อมูลเดิม · กรุณาตรวจสอบ)`;
      legacy.disabled = true;
      grade.append(legacy);
    }
    grade.value = state.status === 'studying' ? 'studying' : state.grade || '';
    const statusCell = document.createElement("td");
    statusCell.dataset.label = 'สถานะคุณสมบัติ';
    grade.addEventListener("change", () => {
      if (coopPrerequisiteState.get(code) !== state || state.source === 'verified_request') return;
      state.status = grade.value === 'studying' ? 'studying' : grade.value === 'F' ? 'failed' : grade.value ? 'passed' : 'unselected';
      state.grade = COOP_GRADE_OPTIONS.includes(grade.value) ? grade.value : null;
      const result = document.getElementById(`coop-criteria-result-${code}`); if (result) { result.textContent = 'กำลังประเมิน...'; delete result.dataset.status; }
      scheduleCoopEligibilityPreview();
    });
    grade.disabled = coopRequestSubmitting;
    if (state.source === 'verified_request') {
      const saved = document.createElement('strong'), source = document.createElement('small'); saved.textContent = state.grade; source.textContent = 'ผลเดิมที่เคยตรวจยืนยัน'; gradeCell.append(saved, source);
    } else gradeCell.append(grade);
    const evaluation = document.createElement('p'), evaluated = coopEligibilityResult?.courses?.find(c => c.course_code === code);
    evaluation.className = 'coop-course-status'; evaluation.id = `coop-criteria-result-${code}`; evaluation.textContent = evaluated ? ELIGIBILITY_LABELS[evaluated.status] : 'ยังไม่ระบุ / รอประเมิน';
    if (evaluated) evaluation.dataset.status = evaluated.status;
    statusCell.append(evaluation);
    for (const cell of [minimum, gradeCell, statusCell]) cell.setAttribute('role', 'cell');
    row.append(name, minimum, gradeCell, statusCell);
    coopPrerequisiteCourses.append(row);
  });
}

function validateCoopPrerequisites(courses) {
  if (coopCriteriaContext?.schema_ready === false) return 'ระบบบันทึกเกณฑ์ยังไม่พร้อม กรุณาติดต่อเจ้าหน้าที่';
  if (coopCatalogLoading || coopCatalogError || !coopCatalogRevision) return coopCatalogError || "กรุณารอให้โหลดรายวิชาสำเร็จก่อนยื่นคำร้อง";
  if(coopCriteriaContext?.submission_open!==true)return coopCriteriaContext?.submission_message || 'ยังไม่เปิดรับคำร้องสำหรับเกณฑ์ปีนี้';
  if (courses.some(course => course.status === 'failed' && course.grade !== 'F')) return 'สถานะไม่ผ่านต้องระบุผลการเรียน F';
  const missingGrade = courses.find((course) => course.status === "passed" && !course.grade?.trim());
  if (missingGrade) return `กรุณาระบุผลการเรียนของรายวิชา ${missingGrade.course_code} ที่ผ่านแล้ว`;
  const invalidGrade = courses.find(course => course.status === "passed" && !COOP_GRADE_OPTIONS.includes(course.grade));
  if (invalidGrade) return `ผลการเรียนของรายวิชา ${invalidGrade.course_code} เป็นข้อมูลเดิมที่ต้องตรวจสอบ กรุณาเลือกผลการเรียนที่รองรับก่อนยื่นคำร้องใหม่`;
  const failedCourse = courses.find(course => course.status === "passed" && course.grade === "F");
  return failedCourse ? `เกรด F ของรายวิชา ${failedCourse.course_code} ไม่สอดคล้องกับสถานะผ่านแล้ว กรุณาตรวจสอบผลการเรียน` : null;
}

function showDuplicateCoopRequestAlert() {
  showActionModal({
    title: "มีคำร้องสหกิจศึกษาที่กำลังดำเนินการอยู่",
    message: "คุณมีคำร้องสหกิจศึกษาที่ยังดำเนินการอยู่ จึงยังไม่สามารถยื่นคำร้องใหม่ได้",
    detail: "กรุณาตรวจสอบสถานะหรือยกเลิกคำร้องเดิมก่อน",
    actionLabel: "ไปยังคำร้องปัจจุบัน",
    closeLabel: "ปิด",
    onAction: async () => {
      await activateDashboardPanel("panel-request");
      const target = coopRequestCurrent || coopRequestHistory;
      target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      target?.focus?.({ preventScroll: true });
    },
  });
}

function resetCoopRequestCreateForm() {
  coopRequestHasDraft = false;
  coopRequestForm?.reset();
  syncCoopPrerequisiteProgram(true);
  selectedCoopCompanyId = null;
  selectedCoopJobPostingId = null;
  selectedCoopJobCapacity = null;
  if (coopCompanySearch) coopCompanySearch.value = "";
  if (coopSelectedJobPosting) {
    coopSelectedJobPosting.hidden = true;
    coopSelectedJobPosting.textContent = "";
  }
  applyCoopCompany(null);
  clearMessage(coopRequestFormMessage);
}

function getCoopRequestStatusMeta(status) {
  return COOP_STATUS_META[status] || {
    label: "ไม่ทราบสถานะ",
    summary: "ไม่สามารถระบุสถานะคำร้องจากข้อมูลที่ได้รับ",
    step: 0,
    terminal: true,
  };
}

function getCoopDeliveryMethodLabels(request) {
  const methods = request?.deliveryMethods || [];
  return methods
    .map((item) => COOP_DELIVERY_LABELS[item?.method])
    .filter(Boolean);
}

function getCoopDeliveryMethods(request) {
  const labels = getCoopDeliveryMethodLabels(request);
  return labels.length ? labels.join(", ") : "ไม่พบข้อมูล";
}

function getCoopStudentFullName(student, profile) {
  return [profile?.prefix, student?.first_name, student?.last_name]
    .filter(Boolean)
    .join(" ") || "ไม่พบข้อมูล";
}

function formatCoopDate(value, includeTime = false) {
  if (!value) return "ไม่พบข้อมูล";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "ไม่พบข้อมูล";
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    ...(includeTime ? { timeStyle: "short" } : {}),
  }).format(date);
}

function createCoopDetailItem(label, value, full = false) {
  const item = document.createElement("div");
  if (full) item.className = "coop-readonly-full";
  const labelElement = document.createElement("span");
  const valueElement = document.createElement("strong");
  labelElement.textContent = label;
  valueElement.textContent = value || "ไม่พบข้อมูล";
  item.append(labelElement, valueElement);
  return item;
}

function renderCoopStepper(container, request) {
  if (!container) return;
  const status = getCoopRequestStatusMeta(request?.status);
  const steps = ["ยื่นคำร้อง", "อาจารย์ที่ปรึกษาพิจารณา", "หัวหน้าภาควิชาพิจารณา", "อนุมัติคำร้อง"];
  // A terminal status has no active step. Locate its actual stopping point from
  // the recorded transition and the existing status map; never guess a reviewer.
  const terminalReview = status.terminal ? [...(request?.reviews || [])].reverse()
    .find(review => review.to_status === request?.status && ["reject", "cancel"].includes(review.decision)) : null;
  const previous = getCoopRequestStatusMeta(terminalReview?.from_status);
  const progress = status.terminal ? (previous.terminal ? null : previous) : status;
  container.replaceChildren();
  container.style.setProperty("--coop-step-count", String(steps.length));
  container.dataset.status = request?.status || "unknown";
  container.setAttribute("aria-label", "ความคืบหน้าคำร้องสหกิจศึกษา");
  steps.forEach((label, index) => {
    const step = document.createElement("div");
    const stepNumber = index + 1;
    const rejected = request?.status === "rejected" && progress && stepNumber === progress.step;
    const complete = !rejected && progress && (stepNumber < progress.step || progress.approvalComplete);
    const current = !status.terminal && !status.approvalComplete && stepNumber === status.step;
    const stopped = status.terminal && progress && !progress.approvalComplete && stepNumber === progress.step;
    step.className = "coop-step";
    if (complete) step.classList.add("is-complete");
    if (rejected) step.classList.add("is-rejected");
    if (current) { step.classList.add("is-current"); step.setAttribute("aria-current", "step"); }
    const marker = document.createElement("span");
    const text = document.createElement("span");
    const state = document.createElement("small");
    marker.textContent = rejected ? "×" : complete ? "✓" : String(stepNumber);
    marker.setAttribute("aria-hidden", "true");
    text.textContent = label;
    state.className = "coop-step-state";
    state.textContent = rejected ? "ไม่อนุมัติ" : complete ? "ผ่านแล้ว" : current || stopped ? status.label
      : status.terminal && !progress ? "ยังไม่ยืนยันขั้นตอน" : "ยังไม่ถึงขั้นตอน";
    text.append(state);
    step.append(marker, text);
    container.append(step);
  });
  if (status.terminal) {
    const terminal = document.createElement("p");
    terminal.className = "coop-terminal-status";
    terminal.textContent = status.label;
    container.append(terminal);
  }
}

function renderCoopRequests() {
  currentDocumentTracking?.dispose(); currentDocumentTracking = null;
  const isBusy = coopRequestsLoading || coopRequestSubmitting || coopRequestCancelling;
  const history = [...coopRequests].sort((a, b) => {
    const submittedDifference = (Date.parse(b.submitted_at) || 0) - (Date.parse(a.submitted_at) || 0);
    if (submittedDifference) return submittedDifference;
    return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
  });
  currentCoopRequest = history.find((request) => COOP_ACTIVE_STATUSES.has(request.status)) || null;

  const unavailable = !coopRequestsLoaded || coopRequestsLoadError;
  if (coopRequestEmpty) coopRequestEmpty.hidden = Boolean(currentCoopRequest) || coopRequestsLoading || unavailable;
  if (coopRequestCurrent) coopRequestCurrent.hidden = !currentCoopRequest;
  if (coopRequestHistory) coopRequestHistory.hidden = !coopRequestsLoaded;
  const historyTable = document.getElementById('coopRequestHistoryTable');
  if (historyTable) historyTable.hidden = history.length === 0;
  const historyCount = document.getElementById('coopRequestHistoryCount');
  if (historyCount) historyCount.textContent = `${history.length} รายการ`;
  if (createRequestBtn) createRequestBtn.disabled = isBusy || unavailable;
  if (createAnotherCoopRequestBtn) createAnotherCoopRequestBtn.disabled = isBusy || unavailable;

  if (currentCoopRequest) {
    const status = getCoopRequestStatusMeta(currentCoopRequest.status);
    coopCurrentStatus.textContent = status.label;
    coopCurrentStatus.className = `coop-status-badge is-${currentCoopRequest.status}`;
    setText(
      coopCurrentHeading,
      currentCoopRequest.company_name || "ไม่พบข้อมูล",
    );
    setText(
      coopCurrentSubheading,
      `คำร้องสหกิจศึกษาปัจจุบัน · จังหวัด ${currentCoopRequest.company_province || "ไม่พบข้อมูล"}`,
    );
    setText(coopCurrentStatusSummary, status.summary);
    setText(coopCurrentCompany, currentCoopRequest.company_name || "ไม่พบข้อมูล");
    setText(coopCurrentProvince, currentCoopRequest.company_province || "ไม่พบข้อมูล");
    setText(coopCurrentSubmittedAt, formatCoopDate(currentCoopRequest.submitted_at, true));
    setText(coopCurrentStartDate, formatCoopDate(currentCoopRequest.work_start_date));
    setText(coopCurrentEndDate, formatCoopDate(currentCoopRequest.work_end_date));
    setText(coopCurrentDeliveryMethods, getCoopDeliveryMethods(currentCoopRequest));
    renderCoopStepper(coopCurrentStepper, currentCoopRequest);
    document.getElementById('coopCurrentAcademic')?.replaceChildren(academicSummaryNode(document, currentCoopRequest.academic));
    const trackingRoot = document.getElementById('coopCurrentDocuments'), trackingToken = getStudentToken();
    if (trackingRoot) currentDocumentTracking = mountCoopDocumentStatus({ root: trackingRoot, request: currentCoopRequest,
      content: getMyCoopDocumentContent, isLive: () => !!trackingToken && getStudentToken() === trackingToken,
      onUnauthorized: handleStudentSessionChange, stepper: false, studentView: true,
      studentMetadataState: coopRequestsLoading ? 'loading' : unavailable ? 'error' : 'ready' });
    if (cancelCoopRequestBtn) {
      cancelCoopRequestBtn.hidden = !COOP_CANCELLABLE_STATUSES.has(currentCoopRequest.status);
      cancelCoopRequestBtn.disabled = isBusy;
    }
    if (viewCurrentCoopRequestBtn) viewCurrentCoopRequestBtn.disabled = isBusy;
  }

  if (coopRequestHistoryBody) {
    coopRequestHistoryBody.replaceChildren();
    history.forEach((request) => {
      const row = document.createElement("tr");
      const values = [
        request.company_name || "ไม่พบข้อมูล",
        request.company_province || "ไม่พบข้อมูล",
        formatCoopDate(request.submitted_at),
        getCoopRequestStatusMeta(request.status).label,
      ];
      values.forEach((value, index) => {
        const cell = document.createElement("td");
        if (index === 3) {
          const badge = document.createElement("span");
          badge.className = `coop-status-badge is-${request.status}`;
          badge.textContent = value;
          cell.append(badge);
        } else {
          cell.textContent = value;
        }
        row.append(cell);
      });
      const action = document.createElement("td");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn-secondary coop-history-detail";
      button.dataset.requestId = request.id;
      button.disabled = isBusy;
      button.textContent = "ดูรายละเอียด";
      action.append(button);
      row.append(action);
      coopRequestHistoryBody.append(row);
    });
  }
  if (coopRequestHistoryEmpty) coopRequestHistoryEmpty.hidden = history.length > 0;
}

function getCoopRequestErrorMessage(error, action) {
  if (error?.status === 401) return "การเข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่";
  if (error?.status === 403) return 'ไม่มีสิทธิ์ดำเนินการกับคำร้องนี้';
  if (error?.data?.code === 'JOB_POSTING_UNAVAILABLE') return 'ตำแหน่งงานนี้ปิดรับหรือไม่พร้อมแล้ว กรุณาเลือกตำแหน่งงานใหม่ ข้อมูลร่างยังอยู่';
  if (error?.data?.code === 'COMPANY_UNAVAILABLE') return 'ไม่พบสถานประกอบการที่พร้อมใช้งาน กรุณาตรวจสอบหรือเลือกใหม่ ข้อมูลร่างยังอยู่';
  if (error?.data?.code === 'JOB_COMPANY_MISMATCH') return 'ตำแหน่งงานไม่ตรงกับสถานประกอบการที่เลือก กรุณาตรวจสอบอีกครั้ง';
  if (error?.data?.code === 'COOP_REFERENCE_INVALID') return 'ข้อมูลอ้างอิงไม่ถูกต้อง กรุณาโหลดข้อมูลล่าสุดแล้วตรวจสอบก่อนยื่นอีกครั้ง';
  if (!error?.status || error.status >= 500) return `ไม่สามารถ${action}คำร้องสหกิจศึกษาได้ กรุณาลองอีกครั้งหรือติดต่อเจ้าหน้าที่`;
  if (error?.status === 409) return "คุณมีคำร้องสหกิจศึกษาที่ยังดำเนินการอยู่แล้ว";
  if (error?.status === 404) return "ไม่พบคำร้องสหกิจศึกษา";
  return error?.message || `ไม่สามารถ${action}คำร้องสหกิจศึกษาได้ กรุณาลองใหม่อีกครั้ง`;
}

async function loadCoopRequests() {
  if (!canUseCoopFeatures(currentStudent)) return false;
  if (coopRequestsLoading || coopRequestSubmitting || coopRequestCancelling) return false;
  const token = getStudentToken();
  coopRequestsLoading = true;
  renderCoopRequests();
  showMessage(coopRequestMessage, "กำลังโหลดคำร้องสหกิจศึกษา...", "loading");
  try {
    const result = await getMyCoopRequests();
    if (!token || token !== getStudentToken()) return false;
    if (!Array.isArray(result?.data)) throw new Error("ข้อมูลคำร้องไม่ถูกต้อง");
    coopRequests = result.data;
    coopRequestsLoaded = true;
    coopRequestsLoadError = false;
    studentOverview.accept(coopRequests, token);
    clearMessage(coopRequestMessage);
    return true;
  } catch (error) {
    if (token !== getStudentToken()) return false;
    studentOverview.fail(token);
    coopRequestsLoadError = true;
    showMessage(coopRequestMessage, `${getCoopRequestErrorMessage(error, "โหลด")} ${coopRequestsLoaded ? 'ยังแสดงข้อมูลครั้งล่าสุด กรุณาลองโหลดคำร้องอีกครั้ง' : 'กรุณาลองโหลดคำร้องอีกครั้งก่อนยื่นคำร้องใหม่'}`, "error");
    return false;
  } finally {
    coopRequestsLoading = false;
    renderCoopRequests();
  }
}

function renderReadonlyStudentData() {
  const profile = currentStudentProfile || currentStudent?.profile || {};
  const fullName = getCoopStudentFullName(currentStudent, profile);
  setText(document.getElementById("coopStudentName"), fullName);
  setText(document.getElementById("coopStudentId"), currentStudent?.student_id || "ไม่พบข้อมูล");
  setText(document.getElementById("coopStudentYear"), currentStudent?.year_level ? `ชั้นปี ${currentStudent.year_level}` : "ไม่พบข้อมูล");
  setText(document.getElementById("coopStudentGpa"), currentStudent?.gpa ?? "ไม่พบข้อมูล");
  setText(document.getElementById("coopStudentPhone"), profile.current_phone || "ไม่พบข้อมูล");
  setText(document.getElementById("coopStudentEmail"), currentStudent?.email || "ไม่พบข้อมูล");
  setText(document.getElementById("coopSignerName"), fullName);
  setText(document.getElementById("coopSignerFullName"), fullName);
  setText(coopAdvisorName, getCoopAdvisorName(currentStudent));
}

function getCoopAdvisorName(student) {
  return student?.advisorTeacher
    ? formatTeacherName(student.advisorTeacher)
    : "ยังไม่ได้กำหนดอาจารย์ที่ปรึกษาประจำชั้น";
}

function setCoopRequestFormSubmitting(isSubmitting) {
  coopRequestForm?.setAttribute("aria-busy", String(isSubmitting));
  coopRequestForm?.querySelectorAll("input, select, textarea, button").forEach((element) => {
    element.disabled = isSubmitting;
  });
  syncCoopCompanyFieldOwnership(isSubmitting);
  renderCoopPrerequisiteCourses();
  setButtonLoading(
    saveCoopRequestBtn,
    isSubmitting,
    "กำลังยื่นคำร้อง...",
    "ยื่นคำร้อง",
  );
  renderCoopClassAdvisor();
}

function syncCoopCompanyFieldOwnership(isSubmitting = coopRequestSubmitting) {
  const canonicalCompany = Boolean(selectedCoopCompanyId);
  const name = document.getElementById("coopCompanyName");
  const province = document.getElementById("coopCompanyProvince");
  const address = document.getElementById("coopCompanyAddress");
  if (name) name.readOnly = canonicalCompany;
  if (address) address.readOnly = canonicalCompany;
  if (province) province.disabled = isSubmitting || canonicalCompany;
}

function applyCoopCompany(company, { preserveJob = false } = {}) {
  companySearchSequence++;
  companyDuplicateSequence++;
  if (!preserveJob) {
    selectedCoopJobPostingId = null;
    selectedCoopJobCapacity = null;
    if (coopSelectedJobPosting) { coopSelectedJobPosting.hidden = true; coopSelectedJobPosting.textContent = ''; }
  }
  selectedCoopCompanyId = company?.id || null;
  const name = document.getElementById("coopCompanyName");
  const province = document.getElementById("coopCompanyProvince");
  const address = document.getElementById("coopCompanyAddress");
  name.value = company?.name || "";
  province.value = company?.province || "";
  if (company?.province && province.value !== company.province) {
    const option = document.createElement("option"); option.value = company.province; option.textContent = company.province; province.append(option); province.value = company.province;
  }
  const companyAddress = company ? [company.address_no, company.moo, company.subdistrict, company.district, company.province].filter(Boolean).join(" ") : "";
  address.value = company?.request_address || (company?.development_data ? `ข้อมูลจำลองสำหรับ Development: ${companyAddress}` : companyAddress);
  syncCoopCompanyFieldOwnership();
  renderCoopClassAdvisor();
  if (coopCompanySearchResults) coopCompanySearchResults.replaceChildren();
  if (coopCompanyDuplicateMessage) coopCompanyDuplicateMessage.textContent = "";
}

function openCoopRequestModal() {
  if (!canUseCoopFeatures(currentStudent)) return;
  if (!coopRequestsLoaded || coopRequestsLoadError) {
    showToast('กรุณาโหลดคำร้องให้สำเร็จก่อนยื่นคำร้องใหม่', 'error');
    return false;
  }
  if (currentCoopRequest) {
    showDuplicateCoopRequestAlert();
    return false;
  }
  if (coopRequestSubmitting) return false;
  coopRequestModalReturnFocus = document.activeElement;
  renderReadonlyStudentData();
  if (!coopRequestHasDraft) {
    coopRequestForm?.reset();
    syncCoopPrerequisiteProgram(true);
    selectedCoopCompanyId = null;
    selectedCoopJobPostingId = null;
    if (coopCompanySearch) coopCompanySearch.value = "";
    if (coopSelectedJobPosting) { coopSelectedJobPosting.hidden = true; coopSelectedJobPosting.textContent = ""; }
    applyCoopCompany(null);
  } else {
    syncCoopPrerequisiteProgram();
    loadCoopPrerequisiteCatalog();
  }
  coopRequestHasDraft = true;
  // Display-only date for the draft form; persisted submission/review dates
  // continue to come from the request API and are never replaced with today.
  setText(document.getElementById('coopRequestFormDate'), new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok', calendar: 'buddhist', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date()));
  loadCoopClassAdvisor();
  loadCoopDepartmentHead();
  clearMessage(coopRequestFormMessage);
  setCoopRequestFormSubmitting(false);
  coopCreateFocus.open();
  coopRequestModal?.classList.add("open");
  coopRequestModal?.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  window.requestAnimationFrame(() => document.getElementById("coopCompanyName")?.focus());
  return true;
}

function restoreCoopModalScroll() {
  const sharedOpen = document.querySelector('.app-confirm-overlay:not(.is-leaving), .app-modal-overlay:not([hidden])');
  document.body.classList.toggle('has-app-modal', Boolean(sharedOpen));
  document.body.style.overflow = sharedOpen || document.querySelector('.modal-overlay.open') ? 'hidden' : '';
}

function closeCoopRequestModal() {
  if (coopRequestSubmitting || coopPendingSubmitConfirm) return;
  coopHeadSequence++;
  coopHeadLoading = false;
  companySearchSequence++;
  companyDuplicateSequence++;
  coopRequestModal?.classList.remove("open");
  coopRequestModal?.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  coopCreateFocus.close();
  restoreCoopModalScroll();
  coopRequestModalReturnFocus?.focus?.();
  coopRequestModalReturnFocus = null;
}

function getCoopRequestFormData() {
  return {
    prerequisite_courses: getCoopPrerequisiteData(),
    prerequisite_catalog_revision: coopCatalogRevision,
    academic_period_id: coopPeriodId,
    company_id: selectedCoopCompanyId,
    job_posting_id: selectedCoopJobPostingId,
    company_name: document.getElementById("coopCompanyName").value.trim(),
    company_province: document.getElementById("coopCompanyProvince").value.trim(),
    letter_recipient_name: document.getElementById("coopLetterRecipientName").value.trim(),
    letter_recipient_position_department: document.getElementById("coopRecipientPosition").value.trim(),
    company_address: document.getElementById("coopCompanyAddress").value.trim(),
    work_start_date: document.getElementById("coopWorkStartDate").value,
    work_end_date: document.getElementById("coopWorkEndDate").value,
    delivery_methods: Array.from(document.querySelectorAll('input[name="delivery_methods"]:checked')).map((input) => input.value),
  };
}

function validateCoopRequestForm(data) {
  if (data.job_posting_id && selectedCoopJobCapacity?.remaining === 0) return 'จำนวนรับเต็มแล้ว กรุณาเลือกตำแหน่งงานใหม่';
  const requiredFields = ["company_name", "company_province", "letter_recipient_name", "company_address", "work_start_date", "work_end_date"];
  if (requiredFields.some((field) => !data[field])) return "กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน";
  if (!data.delivery_methods.length) return "กรุณาเลือกวิธีจัดส่งหนังสืออย่างน้อย 1 วิธี";
  if (data.work_end_date < data.work_start_date) return "วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มปฏิบัติงาน";
  return validateCoopPrerequisites(data.prerequisite_courses);
}

async function submitCoopRequestForm(event) {
  event.preventDefault();
  if (coopRequestSubmitting || coopPendingSubmitConfirm) return;
  const advisorWarning = coopAdvisorWarning();
  if (advisorWarning) { renderCoopClassAdvisor(); showMessage(coopRequestFormMessage, advisorWarning, 'error'); return; }
  if (coopHeadLoading || coopHeadError || !['resolved', 'ambiguous'].includes(coopHeadContext?.resolution)) {
    showMessage(coopRequestFormMessage, coopHeadError || 'ยังไม่มีข้อมูลหัวหน้าภาควิชาที่พร้อมรับพิจารณา กรุณาติดต่อเจ้าหน้าที่', 'error'); return;
  }
  if (coopEligibilityResult?.can_submit !== true) {
    showMessage(coopRequestFormMessage, 'ยังส่งคำร้องไม่ได้ กรุณาตรวจสอบ GPAX และระบุผลการเรียนหรือสถานะรายวิชาให้ครบ ข้อมูลในฟอร์มยังอยู่', 'error'); return;
  }
  const data = getCoopRequestFormData();
  const validationError = validateCoopRequestForm(data);
  if (validationError) {
    showMessage(coopRequestFormMessage, validationError, "error");
    return;
  }
  if (coopEligibilityResult.status === 'pending_grades') {
    const sequence = coopPreviewSequence, session = getStudentToken(), fingerprint = JSON.stringify(data); let accepted = false;
    coopPendingSubmitConfirm = true; renderCoopClassAdvisor();
    const box = coopRequestModal.querySelector('[role="dialog"]');
    closeCoopPendingConfirm = showConfirmModal({ title: 'ยืนยันการยื่นคำร้องสหกิจศึกษา', variant: 'warning',
      message: `คุณยังมีรายวิชาที่กำลังศึกษาหรือรอผลการเรียนจำนวน ${coopEligibilityResult.counts.studying_pending} วิชา สามารถยื่นคำร้องได้ แต่ต้องอัปเดตผลการเรียนเมื่อเกรดออก`,
      confirmLabel: 'ยืนยันยื่นคำร้อง', cancelLabel: 'กลับไปตรวจสอบ', returnFocus: saveCoopRequestBtn, fallbackFocus: coopRequestModal,
      parentModal: { get isOpen() { return coopRequestModal.classList.contains('open'); },
        suspend() { coopRequestModal.inert = true; box.setAttribute('aria-hidden', 'true'); box.removeAttribute('aria-modal'); },
        resume() { coopRequestModal.inert = false; box.removeAttribute('aria-hidden'); box.setAttribute('aria-modal', 'true'); } },
      onConfirm: async () => {
        if (studentLogoutCompleted || session !== getStudentToken() || sequence !== coopPreviewSequence || coopEligibilityResult?.can_submit !== true || fingerprint !== JSON.stringify(getCoopRequestFormData()) || coopAdvisorWarning()
          || coopHeadLoading || coopHeadError || !['resolved', 'ambiguous'].includes(coopHeadContext?.resolution)) throw Error('ข้อมูลหรือเกณฑ์เปลี่ยนแล้ว กรุณากลับไปตรวจสอบก่อนยื่นคำร้อง');
        accepted = true;
      },
      onClose: () => { coopPendingSubmitConfirm = false; closeCoopPendingConfirm = undefined; renderCoopClassAdvisor();
        if (accepted) queueMicrotask(() => { if (!studentLogoutCompleted && session === getStudentToken() && sequence === coopPreviewSequence) void sendCoopRequest(data); }); },
    });
    return;
  }
  await sendCoopRequest(data);
}

async function sendCoopRequest(data) {
  if (coopRequestSubmitting) return;
  coopRequestSubmitting = true;
  setCoopRequestFormSubmitting(true);
  renderCoopRequests();
  try {
    const { prerequisite_courses, ...requestPayload } = data;
    requestPayload.prerequisite_courses = prerequisite_courses.map(({course_code, status, grade}) => ({course_code, status: status || 'unselected', grade}));
    await createCoopRequest(requestPayload);
    void refreshShownJobCapacity();
    coopRequestSubmitting = false;
    closeCoopRequestModal();
    resetCoopRequestCreateForm();
    const loaded = await activateDashboardPanel("panel-request");
    showToast("ยื่นคำร้องสหกิจศึกษาเรียบร้อยแล้ว", "success");
    if (loaded) {
      showMessage(coopRequestMessage, "ยื่นคำร้องสหกิจศึกษาเรียบร้อยแล้ว", "success");
      const currentCard = document.getElementById("coopRequestCurrent");
      currentCard?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      currentCard?.focus?.({ preventScroll: true });
    }
  } catch (error) {
    if (error.data?.code === 'COOP_DEPARTMENT_HEAD_NOT_READY') {
      showMessage(coopRequestFormMessage, error.message, 'error'); await loadCoopDepartmentHead(); return;
    }
    if (error.data?.code === 'JOB_CAPACITY_CONFLICT') {
      showMessage(coopRequestFormMessage,error.message,'error');
      selectedCoopJobCapacity = error.data.capacity;
      if(selectedCoopJobPostingId){
        try{const latest=await getPublishedJobPostingForCoopRequest(selectedCoopJobPostingId);if(latest?.data){selectedCoopJobCapacity=latest.data.capacity;if(coopSelectedJobPosting)coopSelectedJobPosting.replaceChildren(document.createTextNode(`ตำแหน่งงาน: ${latest.data.title} · `),jobCapacityNode(document,latest.data));}}catch{/* Keep the draft and original capacity conflict visible. */}
      }
      void refreshShownJobCapacity();
      return;
    }
    if (error.data?.code === 'C04_ELIGIBILITY_REQUIRED' || error.data?.code === 'C04_SCHEMA_REQUIRED') {
      coopEligibilityResult = null;
      showMessage(coopRequestFormMessage, error.message, 'error');
      await loadCoopPrerequisiteCatalog();
      return;
    }
    if (error.data?.code?.startsWith('CLASS_ADVISOR_')) {
      coopClassAdvisor = { ready: false, code: error.data.code, message: error.message };
      renderCoopClassAdvisor();
      showMessage(coopRequestFormMessage, error.message, 'error');
      showToast(error.message, 'error');
      return;
    }
    if (['COOP_PREREQUISITE_CATALOG_CHANGED', 'COOP_ACADEMIC_PERIOD_CHANGED', 'COOP_ACADEMIC_RESULTS_CHANGED'].includes(error.data?.code)) {
      coopRequestSubmitting = false;
      await loadCoopPrerequisiteCatalog();
      showMessage(coopRequestFormMessage, 'ข้อมูลเกณฑ์หรือผลการเรียนเปลี่ยนแปลงแล้ว กรุณาตรวจสอบข้อมูลล่าสุดก่อนยื่นอีกครั้ง', 'error');
      return;
    }
    if (error.data?.code === "COOP_PREREQUISITE_CATALOG_SCHEMA_REQUIRED") {
      showMessage(coopRequestFormMessage, error.message || "เกณฑ์รายวิชายังไม่พร้อม กรุณาติดต่อเจ้าหน้าที่", "error");
      return;
    }
    if (error?.status === 409) {
      coopRequestSubmitting = false;
      setCoopRequestFormSubmitting(false);
      closeCoopRequestModal();
      resetCoopRequestCreateForm();
      await loadCoopRequests();
      showDuplicateCoopRequestAlert();
      return;
    }
    showMessage(coopRequestFormMessage, getCoopRequestErrorMessage(error, "ยื่น"), "error");
  } finally {
    coopRequestSubmitting = false;
    setCoopRequestFormSubmitting(false);
    renderCoopRequests();
  }
}

function closeCoopRequestDetailModal() {
  if (coopRequestDetailLoading || coopAcademicDetail?.busy) return;
  coopRequestDetailId = null;
  coopRequestDetailSequence++;
  coopAcademicDetail?.dispose(); coopAcademicDetail = null;
  detailDocumentTracking?.dispose(); detailDocumentTracking = null;
  coopRequestDetailModal?.classList.remove("open");
  coopRequestDetailModal?.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  coopDetailFocus.close();
  restoreCoopModalScroll();
  coopRequestDetailModalReturnFocus?.focus?.();
  coopRequestDetailModalReturnFocus = null;
}

function renderCoopRequestDetail(request) {
  renderCoopPrerequisiteSnapshot(request.prerequisite_courses);
  renderCoopHeadApproval(request);
  renderCoopAdvisorApproval(request);
  renderCoopReviewHistory(request);
  coopAcademicDetail?.dispose();
  const academicRoot = document.getElementById('coopAcademicDetail'), academicToken = getStudentToken();
  document.getElementById('coopDetailPrerequisites')?.closest('.coop-course-section')?.toggleAttribute('hidden', Boolean(request.academic?.latest_courses?.length));
  if (academicRoot) coopAcademicDetail = mountAcademicCourses({ document, root: academicRoot, request, editable: true, table: true,
    isLive: () => getStudentToken() === academicToken && Boolean(academicToken),
    onSaved: academic => { const row = coopRequests.find(row => row.id === request.id); if (row) row.academic = academic; renderCoopRequests(); } });
  const status = getCoopRequestStatusMeta(request.status);
  const student = request.student || {};
  const profile = student.profile || {};
  const fullName = getCoopStudentFullName(student, profile);
  coopDetailDocument.replaceChildren(
    createCoopDetailItem("เรื่อง", "ขอจัดทำหนังสือขอความอนุเคราะห์รับนักศึกษาสหกิจศึกษา", true),
    createCoopDetailItem("เรียน", "หัวหน้าภาควิชาเทคโนโลยีสารสนเทศ", true),
  );
  coopDetailStudent.replaceChildren(
    createCoopDetailItem("ชื่อ-นามสกุล", fullName),
    createCoopDetailItem("รหัสนักศึกษา", student.student_id),
    createCoopDetailItem("ชั้นปี", student.year_level ? `ชั้นปี ${student.year_level}` : "ไม่พบข้อมูล"),
    createCoopDetailItem("GPA", student.gpa),
    createCoopDetailItem("เบอร์โทร", profile.current_phone),
    createCoopDetailItem("Email", student.email),
  );
  coopDetailRequest.replaceChildren(
    createCoopDetailItem('ปีการศึกษา / ภาคเรียน', request.academicPeriod ? `${request.academicPeriod.academic_year} / ภาค ${request.academicPeriod.semester}` : 'ไม่มีข้อมูลปี/ภาคเรียนของคำร้องเดิม'),
    createCoopDetailItem("ชื่อบริษัท / หน่วยงาน", request.company_name, true),
    createCoopDetailItem("เรียนถึง", request.letter_recipient_name),
    createCoopDetailItem("ตำแหน่ง / หน่วยงานผู้รับหนังสือ", request.letter_recipient_position_department),
    createCoopDetailItem("จังหวัด", request.company_province),
    createCoopDetailItem("ที่อยู่", request.company_address, true),
    createCoopDetailItem("เริ่มปฏิบัติงาน", formatCoopDate(request.work_start_date)),
    createCoopDetailItem("สิ้นสุดปฏิบัติงาน", formatCoopDate(request.work_end_date)),
  );
  const rejection = [...(request.reviews || [])].reverse().find(review => review.decision === "reject");
  if (request.status === "rejected" && rejection?.reason) {
    coopDetailRequest.append(createCoopDetailItem("เหตุผลที่ไม่ได้รับการอนุมัติ", rejection.reason, true));
  }
  const cancellation = [...(request.reviews || [])].reverse().find(review => review.decision === "cancel");
  if (request.status === "cancelled" && cancellation) {
    coopDetailRequest.append(
      createCoopDetailItem("เหตุผลการยกเลิก", cancellation.reason, true),
      createCoopDetailItem("ผู้ยกเลิก", cancellation.actor_role === "department_staff" ? "เจ้าหน้าที่ภาควิชา" : "นักศึกษา"),
      createCoopDetailItem("ยกเลิกเมื่อ", formatCoopDate(request.cancelled_at)),
    );
  }
  coopDetailDeliveryMethods.replaceChildren();
  const deliveryLabels = getCoopDeliveryMethodLabels(request);
  if (deliveryLabels.length) {
    deliveryLabels.forEach((label) => {
      const item = document.createElement("span");
      item.className = "coop-detail-chip";
      item.textContent = label;
      coopDetailDeliveryMethods.append(item);
    });
  } else {
    const unavailable = document.createElement("p");
    unavailable.className = "coop-unavailable";
    unavailable.textContent = "ไม่พบข้อมูลวิธีจัดส่งหนังสือ";
    coopDetailDeliveryMethods.append(unavailable);
  }
  coopDetailSigner.replaceChildren(
    createCoopDetailItem("ลงชื่อ", fullName),
    createCoopDetailItem("ชื่อ-สกุล", fullName),
  );
  if (coopDetailStatus) {
    coopDetailStatus.className = `coop-status-badge is-${request.status}`;
    coopDetailStatus.textContent = status.label;
  }
  renderCoopStepper(coopDetailStepper, request);
  detailDocumentTracking?.dispose();
  const trackingRoot = document.getElementById('coopDetailDocuments'), trackingToken = getStudentToken();
  if (trackingRoot) detailDocumentTracking = mountCoopDocumentStatus({ root: trackingRoot, request,
    revisions: request.document_revisions || [], content: getMyCoopDocumentContent,
    isLive: () => !!trackingToken && getStudentToken() === trackingToken, onUnauthorized: handleStudentSessionChange, stepper: false, studentView: true });
}

function renderCoopAdvisorApproval(request) {
  const target = document.getElementById('coopDetailAdvisorApproval');
  if (!target) return;
  const review = [...(request.reviews || [])].reverse().find(row => row.actor_role === 'teacher' && ['approve', 'reject'].includes(row.decision));
  target.replaceChildren(
    createCoopDetailItem('อาจารย์ที่ปรึกษาประจำชั้นปัจจุบัน', getCoopAdvisorName(request.student)),
    createCoopDetailItem('ผลการพิจารณา', review ? review.decision === 'approve' ? 'อนุมัติ' : 'ไม่อนุมัติ' : 'ยังไม่มีประวัติการพิจารณา'),
    createCoopDetailItem('ผู้พิจารณา', review?.teacher ? formatTeacherName(review.teacher) : 'ยังไม่มีข้อมูล'),
    createCoopDetailItem('วันที่พิจารณา', review ? formatCoopDate(review.created_at || review.createdAt, true) : 'ยังไม่มีข้อมูล'),
    createCoopDetailItem('เหตุผล / ความเห็น', review?.reason || 'ไม่ได้ระบุความเห็น', true),
  );
}

function renderCoopReviewHistory(request) {
  const target = document.getElementById('coopDetailReviewHistory');
  if (!target) return;
  const roles = { student: 'นักศึกษา', teacher: 'อาจารย์ที่ปรึกษาประจำชั้น', department_head: 'หัวหน้าภาควิชา', department_staff: 'เจ้าหน้าที่', super_admin: 'ผู้ดูแลระบบ' };
  const decisions = {
    submit: { label: 'ยื่นคำร้อง', icon: 'fa-paper-plane', tone: 'primary' },
    approve: { label: 'อนุมัติ', icon: 'fa-circle-check', tone: 'success' },
    reject: { label: 'ไม่อนุมัติ', icon: 'fa-circle-xmark', tone: 'danger' },
    cancel: { label: 'ยกเลิกคำร้อง', icon: 'fa-ban', tone: 'neutral' },
  };
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const actorName = review => {
    const actor = review.actual_actor;
    if (actor?.reference_status === 'unresolved') return 'ไม่มีข้อมูลชื่อผู้ดำเนินการที่ยืนยันได้';
    if (actor?.reference_status === 'consistent' && typeof actor.display_name === 'string' && actor.display_name.trim()) return actor.display_name;
    // Use the historical actor's reference, never the currently responsible Head.
    let person = null;
    if (['teacher', 'department_head'].includes(review.actor_role) && review.teacher_id && review.teacher?.id === review.teacher_id) person = review.teacher;
    else if (review.actor_role === 'student' && review.student_id) {
      if (review.student?.id === review.student_id) person = review.student;
      else if (request.student && (request.student.id === review.student_id || request.student_id === review.student_id)) person = request.student;
    } else if (review.actor_role === 'department_staff' && review.department_staff_id && review.staff?.id === review.department_staff_id) person = review.staff;
    return person && [person.first_name, person.last_name].some(value => typeof value === 'string' && value.trim())
      ? formatTeacherName(person) : 'ไม่มีข้อมูลชื่อผู้ดำเนินการ';
  };
  target.replaceChildren();
  target.classList.add('coop-review-timeline');
  target.setAttribute('role', 'list');
  target.setAttribute('aria-label', 'ประวัติการดำเนินการคำร้อง');
  for (const review of Array.isArray(request.reviews) ? request.reviews : []) {
    const action = Object.hasOwn(decisions, review.decision) ? decisions[review.decision] : { label: typeof review.decision === 'string' && review.decision.trim() ? review.decision : 'ข้อมูลการดำเนินการ', icon: 'fa-circle-info', tone: 'neutral' };
    const row = node('li', undefined, 'coop-review-item'); row.dataset.tone = action.tone;
    const marker = node('span', undefined, 'coop-review-marker'); marker.setAttribute('aria-hidden', 'true');
    marker.append(node('i', undefined, `fa-solid ${action.icon}`));
    const content = node('div', undefined, 'coop-review-content'), heading = node('header', undefined, 'coop-review-heading');
    const timestamp = review.created_at || review.createdAt, time = node('time', formatCoopDate(timestamp, true));
    const date = timestamp ? new Date(timestamp) : null;
    if (date && !Number.isNaN(date.getTime())) time.dateTime = date.toISOString();
    heading.append(node('strong', action.label), time);
    const actor = node('p', undefined, 'coop-review-actor');
    actor.append(node('strong', actorName(review)), node('span', `บทบาท: ${Object.hasOwn(roles, review.actor_role) ? roles[review.actor_role] : 'ไม่พบข้อมูลบทบาท'}`));
    const transition = node('p', undefined, 'coop-review-transition');
    transition.append(node('span', 'สถานะ:'), node('span', review.from_status === 'new' ? 'เริ่มคำร้อง' : getCoopRequestStatusMeta(review.from_status).label),
      node('span', '→'), node('span', getCoopRequestStatusMeta(review.to_status).label));
    content.append(heading, actor, transition);
    if (typeof review.reason === 'string' && review.reason.trim()) {
      const note = node('p', undefined, 'coop-review-note');
      note.append(node('strong', 'เหตุผล / หมายเหตุ'), node('span', review.reason)); content.append(note);
    }
    row.append(marker, content);
    target.append(row);
  }
  if (!target.children.length) {
    const empty = node('li', undefined, 'coop-review-empty'), icon = node('i', undefined, 'fa-solid fa-clock-rotate-left');
    icon.setAttribute('aria-hidden', 'true'); empty.append(icon, node('p', 'ยังไม่มีประวัติการดำเนินการ')); target.append(empty);
  }
}

function renderCoopHeadApproval(request, target = document.getElementById("coopDetailHeadApproval"), { loading = false, error = null, preview = false } = {}) {
  if (!target) return;
  target.setAttribute('aria-busy', String(loading));
  if (loading || error) {
    target.replaceChildren(createCoopDetailItem('ข้อมูลหัวหน้าภาควิชา', loading ? 'กำลังโหลดข้อมูลหัวหน้าภาควิชา...' : error, true));
    return;
  }
  const context = request.department_head;
  const head = context?.current_responsible_head;
  const missingHead = context?.resolution === 'ambiguous'
    ? 'ไม่มีข้อมูลผู้รับผิดชอบที่ระบุได้แน่ชัด พบหัวหน้าภาควิชาหลายคน กรุณาติดต่อเจ้าหน้าที่'
    : 'ยังไม่มีหัวหน้าภาควิชาที่พร้อมรับพิจารณา กรุณาติดต่อเจ้าหน้าที่';
  target.replaceChildren(
    createCoopDetailItem('หัวหน้าภาควิชาผู้รับผิดชอบปัจจุบัน', head ? formatTeacherName(head) : missingHead, true),
    ...(preview ? [createCoopDetailItem('ตำแหน่งผู้รับผิดชอบปัจจุบัน', head?.position || 'ไม่มีข้อมูลตำแหน่ง')] : []),
    createCoopDetailItem('ภาควิชาที่รับผิดชอบ', context?.department || 'ไม่มีข้อมูลภาควิชา', !preview),
  );
  if (preview) return;
  const reviews = Array.isArray(request.reviews) ? request.reviews : [];
  // API orders the persisted history by created_at then id; never infer a vote.
  const review = [...reviews].reverse().find(row => row.actor_role === "department_head" && ["approve", "reject"].includes(row.decision));
  if (review) {
    const name = review.teacher ? formatTeacherName(review.teacher) : "ไม่พบข้อมูลชื่อผู้พิจารณา";
    target.append(
      createCoopDetailItem("สถานะการพิจารณา", "พิจารณาแล้ว"),
      createCoopDetailItem("ผลการพิจารณา", review.decision === "approve" ? "อนุมัติ" : "ไม่อนุมัติ"),
      createCoopDetailItem("หัวหน้าภาควิชาผู้พิจารณา", name),
      createCoopDetailItem("ตำแหน่งผู้พิจารณา (ข้อมูลปัจจุบัน)", review.teacher?.position || 'ไม่มีข้อมูลตำแหน่ง'),
      createCoopDetailItem("วันที่พิจารณา", formatCoopDate(review.created_at || review.createdAt, true)),
      createCoopDetailItem("เหตุผล / ความเห็น", typeof review.reason === "string" && review.reason.trim() ? review.reason : "ไม่ได้ระบุความเห็น", true),
    );
    return;
  }
  const rejection = [...reviews].reverse().find(row => row.decision === 'reject' && row.to_status === 'rejected');
  const rejectedStage = COOP_STATUS_META[rejection?.from_status];
  const rejectedEarlier = request.status === 'rejected' && rejectedStage && !rejectedStage.terminal
    && rejectedStage.step < COOP_STATUS_META.department_head_review.step;
  const message = rejectedEarlier ? "ยังไม่ได้พิจารณา เนื่องจากคำร้องไม่ผ่านการอนุมัติในขั้นตอนก่อนหน้า"
    : request.status === "department_head_review" ? "รอการพิจารณาจากหัวหน้าภาควิชา"
    : !request.status || ["submitted", "staff_review", "advisor_review"].includes(request.status) ? "ยังไม่ถึงขั้นตอนพิจารณาของหัวหน้าภาควิชา"
    : request.status === "cancelled" ? "คำร้องถูกยกเลิกแล้ว ไม่พบประวัติการพิจารณาของหัวหน้าภาควิชา"
    : request.status === "rejected" ? "ไม่พบประวัติการพิจารณาของหัวหน้าภาควิชา กรุณาตรวจสอบประวัติการดำเนินการ"
    : "ไม่พบประวัติการพิจารณาของหัวหน้าภาควิชาในข้อมูลคำร้องนี้";
  target.append(createCoopDetailItem("สถานะการพิจารณา", message, true));
}

function renderCoopPrerequisiteSnapshot(snapshot) {
  const body = document.getElementById('coopDetailPrerequisites');
  if (!body) return;
  body.replaceChildren();
  // Request-owned snapshots, never regenerated from the current Student.major.
  const courses = Array.isArray(snapshot) ? snapshot : [];
  if (!courses.length) {
    const row = document.createElement('tr'); const cell = document.createElement('td');
    cell.colSpan = 3; cell.textContent = 'คำร้องเดิมไม่มีข้อมูลรายวิชาที่บันทึกไว้'; row.append(cell); body.append(row);
    setText(document.getElementById('coopDetailPrerequisiteProgram'), '');
    return;
  }
  setText(document.getElementById('coopDetailPrerequisiteProgram'), `หลักสูตรที่ยื่นคำร้อง: ${courses[0].program || '-'}`);
  const labels = {passed: 'ผ่านแล้ว', studying: 'กำลังศึกษา', failed: 'ไม่ผ่าน', unselected: 'ยังไม่ระบุ'};
  [...courses].sort((a,b) => String(a.course_code).localeCompare(String(b.course_code))).forEach(course => {
    const row = document.createElement('tr'); row.dataset.courseCode = course.course_code;
    for (const value of [`${course.course_code} ${course.course_name}${course.english_name ? ` (${course.english_name})` : ''}`, course.grade || '-', labels[course.status] || 'สถานะเดิมที่ต้องตรวจสอบ']) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    body.append(row);
  });
}

async function openCoopRequestDetail(id) {
  if (!id || coopRequestDetailLoading || coopAcademicDetail?.busy) return;
  detailDocumentTracking?.dispose(); detailDocumentTracking = null;
  if (!coopRequestDetailModal?.classList.contains('open')) coopRequestDetailModalReturnFocus = document.activeElement;
  coopDetailFocus.open();
  coopRequestDetailModal?.classList.add("open");
  coopRequestDetailModal?.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  window.requestAnimationFrame(() => closeCoopRequestDetailModalBtn?.focus());
  coopRequestDetailLoading = true;
  coopRequestDetailId = id;
  const sequence = ++coopRequestDetailSequence, token = getStudentToken();
  coopRequestDetailContent?.setAttribute("aria-busy", "true");
  coopRequestDetailData.hidden = true;
  showMessage(coopRequestDetailMessage, "กำลังโหลดรายละเอียดคำร้อง...", "loading");
  try {
    const result = await readWithRecovery(() => getCoopRequestById(id), () => sequence === coopRequestDetailSequence && token === getStudentToken());
    if (sequence !== coopRequestDetailSequence || token !== getStudentToken()) return;
    if (result?.success !== true || result.data?.id !== id) throw new Error('ตรวจสอบรายละเอียดคำร้องที่ได้รับไม่ได้');
    renderCoopRequestDetail(result.data);
    clearMessage(coopRequestDetailMessage);
    coopRequestDetailData.hidden = false;
  } catch (error) {
    if (sequence !== coopRequestDetailSequence || token !== getStudentToken()) return;
    showMessage(coopRequestDetailMessage, getCoopRequestErrorMessage(error, "โหลดรายละเอียด"), "error");
  } finally {
    if (sequence === coopRequestDetailSequence) {
      coopRequestDetailLoading = false;
      coopRequestDetailContent?.setAttribute("aria-busy", "false");
    }
  }
}

async function cancelCoopRequestAfterConfirmation() {
  if (!currentCoopRequest || !COOP_CANCELLABLE_STATUSES.has(currentCoopRequest.status) || coopRequestCancelling) return;
  const cancelledRequestId = currentCoopRequest.id, cancellationToken = getStudentToken();
  coopRequestCancelling = true;
  renderCoopRequests();
  showMessage(coopRequestMessage, "กำลังยกเลิกคำร้องสหกิจศึกษา...", "loading");
  try {
    await cancelCoopRequest(cancelledRequestId);
    if (cancellationToken !== getStudentToken()) return;
    placementWorkspaces['panel-work-location'].invalidateCancelledRequest(cancelledRequestId);
    void refreshShownJobCapacity();
    coopRequestCancelling = false;
    const loaded = await loadCoopRequests();
    if (loaded) {
      showMessage(coopRequestMessage, "ยกเลิกคำร้องสหกิจศึกษาเรียบร้อยแล้ว", "success");
      showToast("ยกเลิกคำร้องสหกิจศึกษาเรียบร้อยแล้ว", "success");
    }
  } catch (error) {
    showMessage(coopRequestMessage, getCoopRequestErrorMessage(error, "ยกเลิก"), "error");
  } finally {
    coopRequestCancelling = false;
    renderCoopRequests();
  }
}

function confirmCancelCoopRequest() {
  if (!currentCoopRequest || !COOP_CANCELLABLE_STATUSES.has(currentCoopRequest.status)) return;
  showConfirmModal({
    title: "ยกเลิกคำร้องสหกิจศึกษา",
    message: "คุณต้องการยกเลิกคำร้องนี้ใช่หรือไม่? หลังยกเลิกแล้วสามารถยื่นคำร้องใหม่ได้",
    confirmLabel: "ยืนยันการยกเลิก",
    loadingLabel: "กำลังยกเลิก...",
    onConfirm: cancelCoopRequestAfterConfirmation,
  });
}

createRequestBtn?.addEventListener("click", openCoopRequestModal);
createAnotherCoopRequestBtn?.addEventListener("click", openCoopRequestModal);
coopCompanySearch?.addEventListener("input", () => {
  window.clearTimeout(companySearchTimer);
  const sequence = ++companySearchSequence;
  const query = coopCompanySearch.value.trim();
  coopCompanySearchResults.replaceChildren();
  companySearchTimer = window.setTimeout(async () => {
    if (query.length < 2) { coopCompanySearchResults.replaceChildren(); return; }
    try {
      const result = await searchCompanies(query);
      if (sequence !== companySearchSequence || coopCompanySearch.value.trim() !== query || !coopRequestModal?.classList.contains('open')) return;
      const rows = (result?.data || []).map((company) => {
        const row = document.createElement("div"); row.className = "coop-company-result";
        const details = document.createElement("span"); details.textContent = `${company.name} — ${company.province}${company.development_data ? " — ข้อมูลจำลองสำหรับ Development" : ""}`;
        const select = document.createElement("button"); select.type = "button"; select.className = "btn-secondary"; select.textContent = "เลือก";
        select.addEventListener("click", () => applyCoopCompany(company)); row.append(details, select); return row;
      });
      if (!rows.length) { const empty = document.createElement("p"); empty.textContent = "ไม่พบข้อมูลบริษัท คุณสามารถกรอกข้อมูลเองได้"; rows.push(empty); }
      coopCompanySearchResults.replaceChildren(...rows);
    } catch (error) { if (sequence === companySearchSequence) showToast(error.message || "ค้นหาบริษัทไม่สำเร็จ", "error"); }
  }, 250);
});
coopManualCompanyBtn?.addEventListener("click", () => { selectedCoopCompanyId = null; applyCoopCompany(null); document.getElementById("coopCompanyName")?.focus(); });
document.getElementById("coopCompanyName")?.addEventListener("blur", async (event) => {
  if (selectedCoopCompanyId || !event.target.value.trim()) return;
  const query = event.target.value.trim(), sequence = ++companyDuplicateSequence;
  try {
    const result = await checkCompanyDuplicate(query);
    if (sequence !== companyDuplicateSequence || selectedCoopCompanyId || event.target.value.trim() !== query || !coopRequestModal?.classList.contains('open')) return;
    const duplicates = result?.data || [];
    if (!duplicates.length) { coopCompanyDuplicateMessage.textContent = "ไม่พบชื่อบริษัทซ้ำ สามารถดำเนินการต่อได้"; return; }
    coopCompanyDuplicateMessage.replaceChildren(document.createTextNode("พบชื่อบริษัทที่อาจซ้ำ: "));
    duplicates.forEach((company) => {
      const button = document.createElement("button"); button.type = "button"; button.className = "btn-secondary";
      button.textContent = `ใช้ ${company.name} (${company.province})${company.development_data ? " — ข้อมูลจำลองสำหรับ Development" : ""}`;
      button.addEventListener("click", () => applyCoopCompany(company));
      coopCompanyDuplicateMessage.append(button);
    });
  } catch (error) { if (sequence === companyDuplicateSequence) showToast(error.message || "ตรวจสอบชื่อบริษัทไม่สำเร็จ", "error"); }
});
let jobContextConfirmationOpen = false;
function handleJobRequestClick(event, { fallbackFocus = jobMatchingSkillsBtn } = {}) {
  const button = event.target.closest("button[data-job-posting-id]");
  if (!button || button.disabled || jobContextConfirmationOpen) return;
  const token = getStudentToken();
  let preparedJob = null;
  jobContextConfirmationOpen = true;
  showConfirmModal({
    title: "ยืนยันการเขียนคำร้องสหกิจศึกษา",
    message: `กรุณาติดต่อสถานประกอบการเพื่อสอบถามการรับนักศึกษาสหกิจศึกษาก่อนเขียนคำร้อง\n\nสถานประกอบการ: ${button.dataset.companyName}\nตำแหน่ง: ${button.dataset.jobTitle}`,
    confirmLabel: "ยืนยันและดำเนินการต่อ", cancelLabel: "ยกเลิก", loadingLabel: "กำลังเตรียมแบบฟอร์ม...",
    returnFocus: () => preparedJob && coopRequestModal?.classList.contains("open") ? document.getElementById("coopCompanyName") : button,
    fallbackFocus,
    onConfirm: async () => {
      if (token !== getStudentToken() || !canUseCoopFeatures(currentStudent)) throw new Error("สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเปิดรายการใหม่");
      if ((!coopRequestsLoaded || coopRequestsLoadError) && !await loadCoopRequests()) throw new Error("โหลดคำร้องไม่สำเร็จ กรุณาลองใหม่");
      if (currentCoopRequest) throw new Error("มีคำร้องสหกิจศึกษาที่กำลังดำเนินการอยู่ กรุณาตรวจสอบในเมนูคำร้อง");
      const result = await getPublishedJobPostingForCoopRequest(button.dataset.jobPostingId);
      if (token !== getStudentToken()) throw new Error("สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเปิดรายการใหม่");
      if (!result?.data?.company) throw new Error("ไม่พบข้อมูลตำแหน่งงานที่พร้อมใช้ กรุณาค้นหาใหม่");
      preparedJob = result.data;
      if(!preparedJob.capacity||preparedJob.capacity.remaining===0){preparedJob=null;throw new Error('จำนวนรับเต็มแล้ว กรุณาค้นหาตำแหน่งงานใหม่');}
    },
    onClose: () => {
      jobContextConfirmationOpen = false;
      // Cancel leaves the draft and current screen untouched. Confirm only
      // prepares the original form; creation still occurs on its Submit event.
      if (!preparedJob || token !== getStudentToken()) return;
      if (button.isConnected) button.focus();
      if (!openCoopRequestModal()) return;
      selectedCoopJobPostingId = preparedJob.id;
      selectedCoopJobCapacity = preparedJob.capacity;
      applyCoopCompany(preparedJob.company, { preserveJob: true });
      renderCoopClassAdvisor();
      if (coopSelectedJobPosting) {
        coopSelectedJobPosting.replaceChildren(document.createTextNode(`ตำแหน่งงาน: ${preparedJob.title} · `),jobCapacityNode(document,preparedJob));
        coopSelectedJobPosting.hidden = false;
      }
    },
  });
}
jobMatchingResults?.addEventListener("click", handleJobRequestClick);
jobBrowserResults?.addEventListener("click", handleJobRequestClick);
coopRequestForm?.addEventListener("submit", submitCoopRequestForm);
for (const event of ['input', 'change']) coopRequestForm?.addEventListener(event, () => { if (!coopRequestSubmitting) renderCoopClassAdvisor(); });
closeCoopRequestModalBtn?.addEventListener("click", closeCoopRequestModal);
cancelCoopRequestModalBtn?.addEventListener("click", closeCoopRequestModal);
coopRequestModal?.addEventListener("click", (event) => {
  if (event.target === coopRequestModal) closeCoopRequestModal();
});
viewCurrentCoopRequestBtn?.addEventListener("click", () => openCoopRequestDetail(currentCoopRequest?.id));
cancelCoopRequestBtn?.addEventListener("click", confirmCancelCoopRequest);
coopRequestHistoryBody?.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-request-id]");
  if (button) openCoopRequestDetail(button.dataset.requestId);
});
closeCoopRequestDetailModalBtn?.addEventListener("click", closeCoopRequestDetailModal);
closeCoopRequestDetailFooterBtn?.addEventListener("click", closeCoopRequestDetailModal);
coopRequestDetailModal?.addEventListener("click", (event) => {
  if (event.target === coopRequestDetailModal) closeCoopRequestDetailModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || document.querySelector('.app-confirm-overlay:not(.is-leaving)')) return;
  if (coopRequestDetailModal?.classList.contains("open")) {
    closeCoopRequestDetailModal();
  } else if (coopRequestModal?.classList.contains("open")) {
    closeCoopRequestModal();
  }
});

// ==============================
// Daily Log Modal is replaced by the persistent inline daily editor.
// ==============================
function formatDate(dateValue) {
  if (dateValue === null || dateValue === undefined || dateValue === "") return "-";
  const date = new Date(typeof dateValue === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? `${dateValue}T00:00:00` : dateValue);
  if (!Number.isFinite(date.getTime())) return "-";

  return new Intl.DateTimeFormat(
    "th-TH",
    {
      day: "numeric",
      month: "short",
      year: "numeric",
    }
  ).format(date);
}

// ==============================
// Project and project files
// ==============================
const projectTitle = document.getElementById("projectTitle");
const projectAdvisor = document.getElementById("projectAdvisor");
const projectAdvisorHelp = document.getElementById("projectAdvisorHelp");
const projectAdvisorUnsent = document.getElementById("projectAdvisorUnsent");
const projectAdvisorStatus = document.getElementById("projectAdvisorStatus");
const projectAdvisorMessage = document.getElementById("projectAdvisorMessage");
const saveProjectBtn = document.getElementById("saveProjectBtn");
const projectMessage = document.getElementById("projectMessage");
const projectBookFile = document.getElementById("projectBookFile");
const posterFile = document.getElementById("posterFile");
const uploadProjectBtn = document.getElementById("uploadProjectBtn");
const projectUploadMessage = document.getElementById("projectUploadMessage");
const projectBookCurrent = document.getElementById("projectBookCurrent");
const posterCurrent = document.getElementById("posterCurrent");
const resendProjectAdvisorBtn = document.getElementById("resendProjectAdvisorBtn");
const confirmProjectAdvisorBtn = document.getElementById("confirmProjectAdvisorBtn");
let isProjectSaving = false;
let isProjectUploading = false;
let isProjectLoaded = false;
let canEditProjectTopic = false;
let priorSoloTopicDraft = '';
let isAdvisorLoaded = false;
let isAdvisorDirectoryLoaded = false;
let isAdvisorRequestSaving = false;
let projectAdvisorTeachers = [];
let projectAdvisorRequest = { status: "none", teacher: null };
let confirmedProjectAdvisor = null;
let unsentProjectAdvisorId = null;
let unsentProjectAdvisorName = "";
let supersededAdvisorDraftName = "";
let advisorSelectionNeedsReload = false;
let projectAdvisorLifecycle = null;
let closeAdvisorConfirmation = null;
const projectPreviewUrls = new Map();
const projectPreviewTabs = new Set();
let projectSessionToken = null;
let projectSessionRevoked = false;
let projectSessionEpoch = 0;
let projectLoadSequence = 0;
let projectLoadPromise = null;
let advisorLoadPromise = null;
let projectFilesLoadPromise = null;
let savedProjectTopic = null;
let latestProjectTopic = null;
let projectNeedsReconcile = false;
let advisorMutationUncertain = false;
let projectFileWriteUncertain = false;
let advisorLoadState = "loading";
let hasAdvisorSnapshot = false;
const projectLinks = mountStudentProjectLinks({ document, getContext: projectContext, isLive: projectSessionLive, onSessionError: projectSessionError });

function startStudentProjectSession(token) {
  if (projectSessionRevoked || !token || token !== getStudentToken()) return false;
  if (projectSessionToken && projectSessionToken !== token) { revokeStudentProjectSession(); return false; }
  projectSessionToken = token;
  syncProjectControls();
  return true;
}

function projectSessionLive(context = { token: projectSessionToken, epoch: projectSessionEpoch }) {
  return !projectSessionRevoked && Boolean(context?.token) && context.token === projectSessionToken
    && context.epoch === projectSessionEpoch && context.token === getStudentToken();
}

function projectContext() {
  if (!projectSessionLive()) {
    if (projectSessionToken) revokeStudentProjectSession();
    return null;
  }
  return { token: projectSessionToken, epoch: projectSessionEpoch };
}

function acceptProjectResponse(context) {
  if (projectSessionLive(context)) return true;
  revokeStudentProjectSession();
  return false;
}

function clearProjectPreviews() {
  for (const [url, preview] of projectPreviewUrls) { clearInterval(preview.timer); URL.revokeObjectURL(url); }
  projectPreviewUrls.clear();
  for (const tab of projectPreviewTabs) { try { tab.close(); } catch { /* Already closed. */ } }
  projectPreviewTabs.clear();
}

function revokeStudentProjectSession() {
  projectSessionRevoked = true;
  projectSessionToken = null;
  ++projectSessionEpoch;
  ++projectLoadSequence;
  projectLoadPromise = advisorLoadPromise = projectFilesLoadPromise = null;
  isProjectSaving = isProjectUploading = isAdvisorRequestSaving = false;
  isProjectLoaded = isAdvisorLoaded = isAdvisorDirectoryLoaded = false;
  canEditProjectTopic = false;
  priorSoloTopicDraft = '';
  savedProjectTopic = latestProjectTopic = null;
  projectNeedsReconcile = advisorMutationUncertain = projectFileWriteUncertain = false;
  projectAdvisorTeachers = [];
  projectAdvisorRequest = { status: "unknown", teacher: null };
  confirmedProjectAdvisor = null;
  unsentProjectAdvisorId = null;
  unsentProjectAdvisorName = "";
  supersededAdvisorDraftName = "";
  advisorSelectionNeedsReload = false;
  projectAdvisorLifecycle = null;
  closeAdvisorConfirmation?.();
  closeAdvisorConfirmation = null;
  hasAdvisorSnapshot = false;
  advisorLoadState = "error";
  for (const input of [projectTitle, projectBookFile, posterFile]) if (input) input.value = "";
  for (const container of [projectBookCurrent, posterCurrent]) { container?.replaceChildren(); if (container) delete container.dataset.hasFile; }
  clearProjectPreviews();
  projectLinks.revoke();
  topicExams?.revoke();
  finalExam?.clear();
  for (const control of document.querySelectorAll('#co09Student button, #co09Student input, #co09Student select, #co09Student textarea')) control.disabled = true;
  for (const node of [projectMessage, projectAdvisorMessage, projectUploadMessage]) showMessage(node, "สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่", "error");
  projectMessage?.setAttribute("aria-busy", "false");
  if (projectAdvisorHelp) projectAdvisorHelp.textContent = "กรุณาเข้าสู่ระบบใหม่เพื่อโหลดสถานะอาจารย์";
  for (const node of [saveProjectBtn, uploadProjectBtn]) setButtonLoading(node, false);
  document.getElementById('panel-coop')?.setAttribute('aria-busy', 'false');
  renderProjectAdvisor();
  syncProjectControls();
}

function hasUnsavedProjectTopic() {
  return !projectSessionRevoked && Boolean(projectTitle) && projectTitle.value !== (savedProjectTopic ?? "");
}
function hasUnsavedProjectWork() {
  return hasUnsavedProjectTopic() || projectLinks.hasChanges() || topicExams?.hasChanges();
}

function syncProjectControls() {
  const live = projectSessionLive();
  if (projectTitle) projectTitle.disabled = !live || !canEditProjectTopic || isProjectSaving;
  if (saveProjectBtn) saveProjectBtn.disabled = !live || !isProjectLoaded || !canEditProjectTopic || isProjectSaving || Boolean(projectLoadPromise) || projectNeedsReconcile;
  const notice = document.getElementById('projectSoloDraftNotice');
  if (notice) {
    notice.hidden = !priorSoloTopicDraft;
    notice.textContent = priorSoloTopicDraft ? `ร่างเดิมก่อนเข้าร่วมโครงการ (ยังไม่บันทึก): ${priorSoloTopicDraft}` : '';
  }
  if (uploadProjectBtn) uploadProjectBtn.disabled = !live || isProjectUploading || Boolean(projectFilesLoadPromise) || projectFileWriteUncertain;
  for (const input of [projectBookFile, posterFile]) if (input) input.disabled = !live || isProjectUploading;
}

function projectSessionError(error, context) {
  if (!acceptProjectResponse(context)) return true;
  if (error.status === 401 || ['ACCOUNT_UNAUTHORIZED', 'STUDENT_SESSION_CHANGED', 'CO09_SESSION_CHANGED'].includes(error.data?.code)) {
    revokeStudentProjectSession();
    return true;
  }
  return false;
}

function projectErrorMessage(error) {
  const codes = {
    TOPIC_CONFLICT: "หัวข้อโครงการเปลี่ยนแล้ว ร่างของคุณยังอยู่ กรุณาโหลดข้อมูลล่าสุดก่อนบันทึก",
    TOPIC_BASELINE_REQUIRED: "กรุณาโหลดหัวข้อโครงการก่อนบันทึก",
    PROJECT_COMMIT_UNCERTAIN: "ยังยืนยันผลบันทึกไม่ได้ ร่างยังอยู่ กรุณาโหลดหัวข้อล่าสุดก่อนลองใหม่",
    ADVISOR_TARGET_UNAVAILABLE: "อาจารย์ที่เลือกไม่พร้อมรับคำขอ กรุณาโหลดรายชื่อใหม่",
    ADVISOR_CONFLICT: "สถานะคำขออาจารย์เปลี่ยนจากที่แสดงอยู่",
    ADVISOR_CONFIRMED: "อาจารย์ที่ปรึกษาได้รับการยืนยันแล้ว จึงเปลี่ยนผู้รับคำขอไม่ได้",
    ADVISOR_COMMIT_UNCERTAIN: "ยังยืนยันผลส่งคำขอไม่ได้ กรุณาโหลดสถานะล่าสุดก่อนลองใหม่",
    ADVISOR_SCHEMA_NOT_READY: "ระบบคำขออาจารย์ยังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแลระบบ",
    ADVISOR_POLICY_SCHEMA_REQUIRED: "ระบบจัดสรรอาจารย์ยังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแลระบบ",
    WEEK5_ACTIVATION_REQUIRED: "บริการยืนยันอาจารย์ยังไม่พร้อม กรุณาติดต่อผู้ดูแลระบบ",
  };
  const statuses = { 400: "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่", 401: "การเข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่", 403: "ไม่สามารถดำเนินการนี้ได้ กรุณาโหลดข้อมูลล่าสุด", 404: "ไม่พบข้อมูลที่ต้องการ กรุณาโหลดข้อมูลล่าสุด", 409: "ข้อมูลเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุด", 500: "ระบบไม่สามารถดำเนินการได้ กรุณาลองใหม่", 503: "บริการยังไม่พร้อม กรุณาลองใหม่ภายหลัง" };
  return codes[error.data?.code] || statuses[error.status] || "การเชื่อมต่อขัดข้องหรือใช้เวลานานเกินไป กรุณาลองใหม่";
}

function advisorCanConfirm() {
  return advisorLoadState === "loaded" && projectAdvisorLifecycle?.actions?.["student-confirm"] === true && !projectAdvisorLifecycle.student_confirmed_at;
}

function renderProjectAdvisor() {
  renderProfileAdvisors(document, currentStudent, { loaded: isAdvisorLoaded, request: projectAdvisorRequest, confirmed: confirmedProjectAdvisor });
  if (!projectAdvisor) return;
  const advisor = confirmedProjectAdvisor || projectAdvisorRequest.teacher;
  const replacement = confirmedProjectAdvisor && projectAdvisorRequest.status === "pending" && projectAdvisorRequest.teacher?.id !== confirmedProjectAdvisor.id
    ? projectAdvisorRequest.teacher : null;
  const teachers = projectAdvisorTeachers;
  projectAdvisor.replaceChildren();
  const empty = document.createElement("option");
  empty.value = "";
  empty.textContent = "-- เลือกอาจารย์ --";
  projectAdvisor.appendChild(empty);
  for (const teacher of teachers) {
    const option = document.createElement("option");
    option.value = teacher.id;
    option.textContent = formatTeacherName(teacher);
    projectAdvisor.appendChild(option);
  }
  if (advisor && !teachers.some(teacher => teacher.id === advisor.id)) {
    const current = document.createElement("option");
    current.value = advisor.id;
    current.textContent = advisor.name;
    current.disabled = true; // Retain historical context without offering an unavailable target.
    projectAdvisor.appendChild(current);
  }
  projectAdvisor.value = advisor?.id || "";
  const confirmed = Boolean(confirmedProjectAdvisor) || projectAdvisorRequest.status === "confirmed";
  projectAdvisor.disabled = !projectSessionLive() || confirmed || !isAdvisorLoaded || !isAdvisorDirectoryLoaded || !teachers.length || isAdvisorRequestSaving || advisorLoadState !== "loaded" || advisorMutationUncertain
    || advisorSelectionNeedsReload || projectAdvisorExpectedPending(projectAdvisorRequest) === undefined;
  if (resendProjectAdvisorBtn) {
    const unsentTeacher = teachers.find(teacher => teacher.id === unsentProjectAdvisorId);
    resendProjectAdvisorBtn.hidden = !unsentProjectAdvisorId || confirmed;
    resendProjectAdvisorBtn.disabled = projectAdvisor.disabled || !unsentTeacher;
    if (projectAdvisorUnsent) {
      const currentDraft = resendProjectAdvisorBtn.hidden || isAdvisorRequestSaving ? "" : `ตัวเลือกที่เก็บไว้: ${unsentProjectAdvisorName}${unsentTeacher ? "" : " (ไม่อยู่ในรายชื่อปัจจุบัน)"}`;
      const oldDraft = supersededAdvisorDraftName ? `ตัวเลือกของคำขอเดิม: ${supersededAdvisorDraftName} (อ่านอย่างเดียว ไม่ถูกนำไปใช้กับคำขอปัจจุบัน)` : "";
      projectAdvisorUnsent.textContent = [currentDraft, oldDraft].filter(Boolean).join(" · ");
      projectAdvisorUnsent.hidden = !projectAdvisorUnsent.textContent;
    }
  }
  if (confirmProjectAdvisorBtn) {
    confirmProjectAdvisorBtn.hidden = !advisorCanConfirm();
    confirmProjectAdvisorBtn.disabled = confirmProjectAdvisorBtn.hidden || !projectSessionLive() || isAdvisorRequestSaving || Boolean(closeAdvisorConfirmation);
  }
  const actions = projectAdvisor.closest(".project-advisor-field")?.querySelector(".project-advisor-actions");
  if (actions) actions.hidden = ![confirmProjectAdvisorBtn, resendProjectAdvisorBtn].some(control => control && !control.hidden);
  if (projectAdvisorStatus) {
    const labels = { loading: "กำลังโหลดสถานะอาจารย์...", none: "ยังไม่ได้เลือกอาจารย์", pending: "รออาจารย์ตอบรับ", replacement_pending: "รออาจารย์คนใหม่ตอบรับ · ที่ปรึกษาปัจจุบันยังไม่เปลี่ยน", confirmed: "อาจารย์ตอบรับแล้ว", recorded_acceptance: "ผู้ดูแลบันทึกการตอบรับ", student_confirmed: "นักศึกษายืนยันแล้ว", recorded_confirmation: "ผู้ดูแลบันทึกการยืนยัน", legacy: "มีข้อมูลอาจารย์เดิม · ไม่พบคำขอสำหรับยืนยัน", rejected: "อาจารย์ปฏิเสธคำขอ", error: "โหลดสถานะอาจารย์ไม่สำเร็จ", unavailable: "บริการสถานะอาจารย์ยังไม่พร้อม", stale: "ข้อมูลอาจารย์ครั้งก่อน · ยังยืนยันสถานะล่าสุดไม่ได้", unknown: "ตรวจสอบข้อมูลตอบกลับไม่ได้" };
    let status = advisorLoadState === "loaded" ? projectAdvisorRequest.status : advisorLoadState;
    if (advisorLoadState === "loaded" && confirmedProjectAdvisor && status !== "confirmed") status = replacement ? "replacement_pending" : "legacy";
    if (status === "confirmed") {
      if (projectAdvisorLifecycle?.student_confirmed_at) status = projectAdvisorLifecycle.student_confirmed_by_admin_id ? "recorded_confirmation" : "student_confirmed";
      else if (projectAdvisorLifecycle?.confirmed_by_admin_id) status = "recorded_acceptance";
      else if (!projectAdvisorRequest.id) status = "legacy";
    }
    const colors = { pending: "is-advisor_review", replacement_pending: "is-advisor_review", confirmed: "is-approved", student_confirmed: "is-approved", rejected: "is-rejected" };
    const badge = document.createElement("span");
    badge.className = `coop-status-badge project-advisor-badge ${colors[status] || ""}`;
    badge.textContent = labels[status] || labels.unknown;
    projectAdvisorStatus.dataset.status = status;
    projectAdvisorStatus.setAttribute("aria-busy", String(status === "loading"));
    projectAdvisorStatus.setAttribute("aria-live", "polite");
    projectAdvisorStatus.replaceChildren(badge);
    if (advisor && (advisorLoadState === "loaded" || advisorLoadState === "stale")) {
      const selected = document.createElement("span");
      selected.className = "project-advisor-selected";
      selected.textContent = `${advisorLoadState === "stale" ? "ข้อมูลครั้งก่อน · " : ""}${replacement && status === "replacement_pending" ? "ที่ปรึกษาปัจจุบัน" : "อาจารย์"}: ${advisor.name || formatTeacherName(advisor)}`;
      projectAdvisorStatus.appendChild(selected);
    }
    if (status === "replacement_pending") {
      const pending = document.createElement("span");
      pending.className = "project-advisor-selected";
      pending.textContent = `ผู้รับคำขอใหม่: ${replacement.name || formatTeacherName(replacement)}`;
      projectAdvisorStatus.appendChild(pending);
    }
    if (status === "rejected" && projectAdvisorRequest.rejection_reason) {
      const reason = document.createElement("span");
      reason.className = "project-advisor-reason";
      reason.textContent = `เหตุผล: ${projectAdvisorRequest.rejection_reason}`;
      projectAdvisorStatus.appendChild(reason);
    }
  }
}

async function loadStudentCoopProjectSections() {
  const context = projectContext();
  if (!context) return;
  await Promise.all([
    loadStudentSection('หัวข้อโครงการ', context.token, loadCoopProject, projectMessage),
    loadStudentSection('ไฟล์โครงการ', context.token, loadCoopProjectFiles, projectUploadMessage),
    loadStudentSection('สถานะอาจารย์ที่ปรึกษา', context.token, loadProjectAdvisorRequest, projectAdvisorMessage),
    loadStudentSection('ลิงก์เอกสารโครงการ', context.token, () => projectLinks.load()),
    loadStudentSection('ข้อมูลสอบหัวข้อ', context.token, () => topicExams?.refresh()),
    loadStudentSection('ข้อมูลสอบจบ', context.token, () => finalExam?.load()),
  ]);
}

function loadCoopProject() {
  if (projectLoadPromise) return projectLoadPromise;
  const context = projectContext();
  if (!context || isProjectSaving) return Promise.resolve(false);
  const sequence = ++projectLoadSequence;
  const titleBeforeRead = projectTitle?.value || "";
  const dirtyBeforeRead = hasUnsavedProjectTopic() || projectNeedsReconcile;
  showMessage(projectMessage, "กำลังโหลดหัวข้อโครงการ...", "loading");
  projectMessage?.setAttribute("aria-busy", "true");
  projectLoadPromise = (async () => {
    try {
      const project = await readWithRecovery(() => getMyCoopProject({ sessionToken: context.token }), () => acceptProjectResponse(context) && sequence === projectLoadSequence);
      if (!acceptProjectResponse(context) || sequence !== projectLoadSequence) return false;
      if (typeof project?.topic !== "string") throw new Error("Invalid project response");
      latestProjectTopic = project.topic;
      canEditProjectTopic = project.can_edit_topic !== false;
      const keepDraft = dirtyBeforeRead || projectTitle?.value !== titleBeforeRead;
      if (!canEditProjectTopic) {
        if (hasUnsavedProjectTopic()) priorSoloTopicDraft = projectTitle?.value || '';
        if (projectTitle) projectTitle.value = project.topic;
        savedProjectTopic = project.topic;
        projectNeedsReconcile = false;
        isProjectLoaded = true;
        showMessage(projectMessage, 'แสดงหัวข้อร่วมที่บันทึกไว้ การแก้หัวข้อในโครงการคู่ยังไม่เปิดใช้งาน', 'info');
        return true;
      }
      if (!keepDraft) {
        if (projectTitle) projectTitle.value = project.topic;
        savedProjectTopic = project.topic;
        projectNeedsReconcile = false;
        clearMessage(projectMessage);
      } else {
        // A refresh must not silently rebase an existing draft onto a newer
        // server value; the old baseline is still needed to detect a stale save.
        if (savedProjectTopic === null) savedProjectTopic = project.topic;
        projectNeedsReconcile = project.topic !== savedProjectTopic;
        showMessage(projectMessage, projectNeedsReconcile ? "หัวข้อที่บันทึกไว้เปลี่ยนแล้ว ร่างเดิมยังอยู่" : "ตรวจสอบหัวข้อแล้ว ร่างของคุณยังอยู่", "info");
        if (projectNeedsReconcile) reloadProjectTopicAfterConflict(context, project.topic);
      }
      isProjectLoaded = true;
      return true;
    } catch (error) {
      if (projectSessionError(error, context) || sequence !== projectLoadSequence) return false;
      showMessage(projectMessage, `${projectErrorMessage(error)} ร่างหัวข้อยังคงอยู่`, "error");
      return false;
    } finally {
      if (projectSessionLive(context) && sequence === projectLoadSequence) {
        projectLoadPromise = null;
        projectMessage?.setAttribute("aria-busy", "false");
        syncProjectControls();
      }
    }
  })();
  syncProjectControls();
  return projectLoadPromise;
}


function applyProjectAdvisorSnapshot(result) {
  if (!["none", "pending", "confirmed", "rejected"].includes(result?.advisor_request?.status)) return false;
  projectAdvisorRequest = result.advisor_request;
  confirmedProjectAdvisor = result.confirmed_advisor || null;
  projectAdvisorLifecycle = null;
  if (confirmedProjectAdvisor || projectAdvisorRequest.status === "confirmed" ||
    (projectAdvisorRequest.status === "pending" && projectAdvisorRequest.teacher?.id === unsentProjectAdvisorId)) {
    unsentProjectAdvisorId = null;
    unsentProjectAdvisorName = "";
  }
  hasAdvisorSnapshot = true;
  isAdvisorLoaded = true;
  advisorLoadState = "loaded";
  advisorMutationUncertain = false;
  return true;
}

function loadProjectAdvisorRequest({ afterMutation = false } = {}) {
  if (advisorLoadPromise) return advisorLoadPromise;
  const context = projectContext();
  if (!context || (isAdvisorRequestSaving && !afterMutation)) return Promise.resolve(false);
  isAdvisorLoaded = false;
  isAdvisorDirectoryLoaded = false;
  advisorLoadState = "loading";
  if (projectAdvisorHelp) projectAdvisorHelp.textContent = "กำลังตรวจสอบคำขอและรายชื่ออาจารย์";
  renderProjectAdvisor();
  advisorLoadPromise = (async () => {
    try {
      const options = { sessionToken: context.token };
      const read = fn => readWithRecovery(() => fn(options), () => acceptProjectResponse(context));
      const [request, directory] = await Promise.allSettled([read(getMyProjectAdvisorRequest), read(getProjectAdvisorTeachers)]);
      if (!acceptProjectResponse(context)) return false;
      for (const result of [request, directory]) if (result.status === "rejected" && projectSessionError(result.reason, context)) return false;
      const errors = [];
      let selectionWasForAnotherRequest = false;
      if (request.status === "fulfilled") {
        const previous = projectAdvisorRequest;
        const previousDraft = unsentProjectAdvisorName;
        if (!applyProjectAdvisorSnapshot(request.value)) { advisorLoadState = "unknown"; errors.push("ข้อมูลสถานะคำขอไม่ตรงกับรูปแบบที่ระบบรองรับ"); }
        else if (previousDraft && (previous.id !== projectAdvisorRequest.id
          || (previous.status === "pending" && projectAdvisorRequest.status !== "pending"))) {
          selectionWasForAnotherRequest = true;
          supersededAdvisorDraftName = previousDraft;
          unsentProjectAdvisorId = null;
          unsentProjectAdvisorName = "";
        }
      } else {
        advisorLoadState = hasAdvisorSnapshot ? "stale" : request.reason?.status === 503 ? "unavailable" : "error";
        errors.push(`สถานะคำขอ: ${projectErrorMessage(request.reason)}`);
      }
      if (directory.status === "fulfilled" && directory.value?.success === true && Array.isArray(directory.value.teachers)) {
        projectAdvisorTeachers = directory.value.teachers;
        isAdvisorDirectoryLoaded = true;
      } else {
        projectAdvisorTeachers = [];
        errors.push(directory.status === "rejected" ? `รายชื่ออาจารย์: ${projectErrorMessage(directory.reason)}` : "รูปแบบข้อมูลรายชื่ออาจารย์ไม่ถูกต้อง");
      }
      if (isAdvisorLoaded && projectAdvisorRequest.status === "confirmed" && projectAdvisorRequest.id) {
        try {
          if (!confirmedProjectAdvisor || projectAdvisorRequest.teacher?.id !== confirmedProjectAdvisor.id) {
            throw Object.assign(new Error("Advisor state changed"), { status: 409 });
          }
          const requestId = projectAdvisorRequest.id;
          const row = await read(opts => getMyProjectAdvisorLifecycle(requestId, opts));
          if (!acceptProjectResponse(context)) return false;
          if (row.id !== projectAdvisorRequest.id || row.assignment_type !== "project_advisor" || row.status !== "confirmed" ||
            row.requested_advisor_teacher_id !== confirmedProjectAdvisor?.id || !Number.isSafeInteger(row.version) || row.version < 1) {
            throw Object.assign(new Error("Advisor state changed"), { status: 409 });
          }
          projectAdvisorLifecycle = row;
        } catch (error) {
          if (projectSessionError(error, context)) return false;
          if (error.status === 409 || error.status === 404) advisorLoadState = "stale";
          errors.push(`การยืนยันที่ปรึกษา: ${projectErrorMessage(error)}`);
        }
      }
      if (isAdvisorLoaded && !confirmedProjectAdvisor && projectAdvisorRequest.status !== "confirmed" && projectAdvisorExpectedPending(projectAdvisorRequest) === undefined) {
        errors.push("ยังตรวจสอบรุ่นคำขออาจารย์ไม่ได้ กรุณาโหลดข้อมูลล่าสุดก่อนส่ง");
      }
      if (!errors.length && isAdvisorLoaded && isAdvisorDirectoryLoaded && advisorSelectionNeedsReload) {
        advisorSelectionNeedsReload = false;
        if (!selectionWasForAnotherRequest) showMessage(projectAdvisorMessage, "โหลดสถานะล่าสุดแล้ว กรุณาตรวจสอบก่อนเลือกหรือส่งคำขออีกครั้ง", "info");
      }
      if (selectionWasForAnotherRequest) showMessage(projectAdvisorMessage, "รายการคำขอเปลี่ยนแล้ว จึงไม่ย้ายตัวเลือกเดิมไปใช้ กรุณาตรวจสอบข้อมูลล่าสุดและเลือกใหม่เมื่อพร้อม", "info");
      if (projectAdvisorHelp) projectAdvisorHelp.textContent = errors.length ? errors.join(" • ") : advisorCanConfirm()
        ? "ตรวจสอบชื่ออาจารย์ก่อนกดยืนยัน การยืนยันไม่เปลี่ยนตัวอาจารย์ที่ปรึกษา"
        : !confirmedProjectAdvisor && !projectAdvisorTeachers.length ? "ไม่พบอาจารย์ที่พร้อมรับคำขอในขณะนี้"
          : "การยืนยันที่ปรึกษาแยกจากการบันทึกหัวข้อโครงการ ผลตรวจเอกสาร และสถานะสอบ";
      return !errors.length && isAdvisorLoaded && isAdvisorDirectoryLoaded;
    } finally {
      if (projectSessionLive(context)) {
        advisorLoadPromise = null;
        renderProjectAdvisor();
        syncProjectControls();
      }
    }
  })();
  syncProjectControls();
  return advisorLoadPromise;
}

async function requestProjectAdvisor(teacherId) {
  const context = projectContext();
  if (!context || advisorLoadPromise || advisorMutationUncertain || advisorSelectionNeedsReload || isAdvisorRequestSaving || !isAdvisorLoaded || !isAdvisorDirectoryLoaded || confirmedProjectAdvisor || projectAdvisorRequest.status === "confirmed") return;
  const selectedTeacher = projectAdvisorTeachers.find(teacher => teacher.id === teacherId);
  if (!selectedTeacher) { renderProjectAdvisor(); return; }
  const displayedRequest = projectAdvisorRequest;
  unsentProjectAdvisorId = teacherId;
  unsentProjectAdvisorName = formatTeacherName(selectedTeacher);
  isAdvisorRequestSaving = true;
  renderProjectAdvisor();
  showMessage(projectAdvisorMessage, `กำลังส่งคำขอถึง ${unsentProjectAdvisorName}…`, "info");
  try {
    const saved = await requestMyProjectAdvisor(teacherId, displayedRequest, { sessionToken: context.token });
    if (!acceptProjectResponse(context)) return;
    const row = saved?.advisor_request;
    if (!row || row.teacher?.id !== teacherId || !["pending", "confirmed"].includes(row.status)
      || !row.id || !Number.isSafeInteger(row.version) || row.version < 1 || !applyProjectAdvisorSnapshot(saved)) {
      throw Object.assign(new Error("Unknown advisor response"), { status: 503 });
    }
    supersededAdvisorDraftName = "";
    renderProjectAdvisor();
    showMessage(projectAdvisorMessage, "ส่งคำขออาจารย์ที่ปรึกษาแล้ว", "success");
    showToast("ส่งคำขออาจารย์ที่ปรึกษาแล้ว", "success");
    const refreshed = await loadProjectAdvisorRequest({ afterMutation: true });
    if (acceptProjectResponse(context) && !refreshed) showMessage(projectAdvisorMessage, "ส่งคำขอสำเร็จ แต่ยังตรวจสอบสถานะล่าสุดไม่ได้ ระบบจะตรวจอีกครั้งเมื่อกลับมาเปิดหน้าโครงการ", "info");
  } catch (error) {
    if (projectSessionError(error, context)) return;
    if (['ADVISOR_SCHEMA_NOT_READY', 'ADVISOR_POLICY_SCHEMA_REQUIRED', 'WEEK5_ACTIVATION_REQUIRED'].includes(error.data?.code)) {
      showMessage(projectAdvisorMessage, projectErrorMessage(error), 'error');
      return;
    }
    if (error.status === 400 || error.status === 409) {
      advisorSelectionNeedsReload = true;
      if (error.status === 409) { advisorLoadState = "stale"; isAdvisorLoaded = false; }
      const message = error.status === 400 ? "ข้อมูลคำขออาจารย์ไม่ถูกต้อง" : error.data?.code === "ADVISOR_CONFIRMED"
        ? projectErrorMessage(error) : "สถานะคำขออาจารย์เปลี่ยนจากที่แสดงอยู่";
      showMessage(projectAdvisorMessage, `${message} เก็บตัวเลือกไว้สำหรับคำขอเดิมและกำลังตรวจสอบสถานะล่าสุด`, "error");
      const refreshed = await loadProjectAdvisorRequest({ afterMutation: true });
      if (acceptProjectResponse(context) && !refreshed) showMessage(projectAdvisorMessage, `${message} ยังตรวจสอบสถานะล่าสุดไม่ได้ ระบบจะตรวจอีกครั้งเมื่อกลับมาเปิดหน้าโครงการ`, "error");
      return;
    }
    advisorMutationUncertain = error.data?.code === "ADVISOR_COMMIT_UNCERTAIN" || !error.status || error.status >= 500;
    showMessage(projectAdvisorMessage, advisorMutationUncertain ? "ยังยืนยันผลส่งคำขอไม่ได้ กำลังโหลดสถานะล่าสุด กรุณาตรวจสอบก่อนส่งอีกครั้ง" : projectErrorMessage(error), "error");
    // Read to reconcile; never retry the mutation automatically.
    await loadProjectAdvisorRequest({ afterMutation: true });
  } finally {
    if (projectSessionLive(context)) {
      isAdvisorRequestSaving = false;
      renderProjectAdvisor();
      syncProjectControls();
    }
  }
}
projectAdvisor?.addEventListener("change", () => requestProjectAdvisor(projectAdvisor.value));
resendProjectAdvisorBtn?.addEventListener("click", () => requestProjectAdvisor(unsentProjectAdvisorId));

confirmProjectAdvisorBtn?.addEventListener("click", () => {
  const context = projectContext(), row = projectAdvisorLifecycle;
  if (!context || !advisorCanConfirm() || advisorLoadPromise || isAdvisorRequestSaving || closeAdvisorConfirmation) return;
  const advisor = confirmedProjectAdvisor;
  closeAdvisorConfirmation = showConfirmModal({
    title: "ยืนยันอาจารย์ที่ปรึกษาโครงการ?",
    message: `ยืนยันว่า ${advisor.name || formatTeacherName(advisor)} เป็นอาจารย์ที่ปรึกษาโครงการของคุณ`,
    confirmLabel: "ยืนยันที่ปรึกษา",
    loadingLabel: "กำลังยืนยัน…",
    variant: "primary",
    returnFocus: confirmProjectAdvisorBtn,
    fallbackFocus: projectAdvisorStatus,
    onClose: () => { closeAdvisorConfirmation = null; if (projectSessionLive(context)) renderProjectAdvisor(); },
    onConfirm: async () => {
      if (!acceptProjectResponse(context)) return;
      if (advisorLoadPromise || isAdvisorRequestSaving || row !== projectAdvisorLifecycle || !advisorCanConfirm()) {
        showMessage(projectAdvisorMessage, "สถานะเปลี่ยนแล้ว กรุณาตรวจสอบข้อมูลล่าสุดก่อนยืนยันอีกครั้ง", "info");
        return;
      }
      isAdvisorRequestSaving = true;
      renderProjectAdvisor();
      syncProjectControls();
      showMessage(projectAdvisorMessage, "กำลังบันทึกการยืนยันที่ปรึกษา…", "info");
      try {
        const saved = await confirmMyProjectAdvisor(row.id, row.version, { sessionToken: context.token });
        if (!acceptProjectResponse(context)) return;
        if (saved.id !== row.id || saved.assignment_type !== "project_advisor" || saved.status !== "confirmed" ||
          saved.requested_advisor_teacher_id !== row.requested_advisor_teacher_id || saved.version !== row.version + 1 ||
          !saved.student_confirmed_at || saved.student_confirmed_by_admin_id) throw Object.assign(new Error("Unknown confirmation response"), { status: 503 });
        projectAdvisorLifecycle = saved;
        if (projectAdvisorHelp) projectAdvisorHelp.textContent = "บันทึกการยืนยันแล้ว โดยไม่เปลี่ยนตัวอาจารย์ที่ปรึกษา";
        showMessage(projectAdvisorMessage, "ยืนยันอาจารย์ที่ปรึกษาโครงการแล้ว", "success");
      } catch (error) {
        if (projectSessionError(error, context)) return;
        const message = error.status === 409
          ? "สถานะคำขอเปลี่ยนจากที่แสดงอยู่ กรุณาตรวจสอบสถานะล่าสุดก่อนยืนยันอีกครั้ง"
          : projectErrorMessage(error);
        showMessage(projectAdvisorMessage, `${message} ระบบกำลังตรวจสอบสถานะล่าสุด`, "error");
        await loadProjectAdvisorRequest({ afterMutation: true });
        if (!acceptProjectResponse(context)) return;
        if (projectAdvisorLifecycle?.id === row.id && projectAdvisorLifecycle.student_confirmed_at) {
          showMessage(projectAdvisorMessage, "ตรวจสอบสถานะล่าสุดแล้ว พบว่ามีการบันทึกการยืนยันในระบบ", "info");
        } else {
          showMessage(projectAdvisorMessage, message, "error");
        }
      } finally {
        if (projectSessionLive(context)) {
          isAdvisorRequestSaving = false;
          renderProjectAdvisor();
          syncProjectControls();
        }
      }
    },
  });
  confirmProjectAdvisorBtn.disabled = true;
});

async function saveCoopProjectTopic() {
  const context = projectContext();
  if (!context || isProjectSaving || projectLoadPromise || !isProjectLoaded || !canEditProjectTopic || projectNeedsReconcile || savedProjectTopic === null) return;
  const topic = projectTitle?.value.trim() || "";
  if (!topic || [...topic].length > 500) {
    showMessage(projectMessage, "กรุณากรอกหัวข้อโครงการไม่เกิน 500 ตัวอักษร", "error");
    return;
  }
  isProjectSaving = true;
  if (projectTitle) projectTitle.disabled = true;
  setButtonLoading(saveProjectBtn, true, "กำลังบันทึก...");
  try {
    const saved = await saveMyCoopProject(topic, savedProjectTopic, { sessionToken: context.token });
    if (!acceptProjectResponse(context)) return;
    if (typeof saved?.topic !== "string") throw Object.assign(new Error("Unknown project response"), { status: 503 });
    if (projectTitle) projectTitle.value = saved.topic;
    if (saved.topic !== savedProjectTopic) { topicExams?.invalidateResult(); void finalExam?.load(); }
    savedProjectTopic = latestProjectTopic = saved.topic;
    projectNeedsReconcile = false;
    showMessage(projectMessage, "บันทึกหัวข้อโครงการสำเร็จ", "success");
    showToast("บันทึกหัวข้อโครงการสำเร็จ", "success");
    document.dispatchEvent(new CustomEvent('student-project:changed'));
  } catch (error) {
    if (projectSessionError(error, context)) return;
    projectNeedsReconcile = error.status === 409 || !error.status || error.status >= 500;
    if (projectNeedsReconcile) { topicExams?.invalidateResult(); void finalExam?.load(); }
    showMessage(projectMessage, projectNeedsReconcile ? `${projectErrorMessage(error)} ระบบจะตรวจสถานะให้โดยไม่บันทึกซ้ำ` : projectErrorMessage(error), "error");
  } finally {
    if (projectSessionLive(context)) {
      isProjectSaving = false;
      setButtonLoading(saveProjectBtn, false);
      syncProjectControls();
      if (projectNeedsReconcile && acceptProjectResponse(context)) void loadCoopProject();
    }
  }
}
function reloadProjectTopicAfterConflict(context, displayedTopic) {
  if (!document.getElementById('panel-coop')?.classList.contains('active') || !projectTitle) return;
  const draft = projectTitle.value;
  showConfirmModal({ title: "หัวข้อโครงการเปลี่ยนแล้ว", message: `หัวข้อที่บันทึกไว้: ${displayedTopic || 'ยังไม่ได้ระบุ'} · ยกเลิกเพื่อเก็บร่างไว้`, confirmLabel: "ใช้หัวข้อที่บันทึกไว้", onConfirm: () => {
    if (!acceptProjectResponse(context) || latestProjectTopic !== displayedTopic || projectTitle.value !== draft) return;
    projectTitle.value = savedProjectTopic = displayedTopic;
    projectNeedsReconcile = false;
    clearMessage(projectMessage);
    syncProjectControls();
  } });
}
projectTitle?.addEventListener("input", () => { if (!projectNeedsReconcile) clearMessage(projectMessage); syncProjectControls(); });
saveProjectBtn?.addEventListener("click", saveCoopProjectTopic);
document.addEventListener('student-project:membership-changed', () => {
  canEditProjectTopic = false;
  ++projectLoadSequence;
  projectLoadPromise = null;
  syncProjectControls();
  void loadCoopProject();
});

function renderCurrentProjectFile(container, file) {
  if (!container) return;
  container.replaceChildren();
  container.dataset.hasFile = String(Boolean(file));
  if (!file) { container.textContent = "ยังไม่มีไฟล์ที่อัปโหลด"; return; }
  const label = document.createElement("div");
  label.className = "project-file-meta";
  const name = document.createElement("span");
  name.className = "project-file-name";
  name.textContent = file.original_name;
  const date = document.createElement("span");
  date.className = "project-file-date";
  const formattedDate = formatDate(file.updated_at);
  date.textContent = formattedDate === "-" ? "ไม่ระบุวันที่" : `อัปเดต ${formattedDate}`;
  label.appendChild(name);
  label.appendChild(date);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn-secondary project-file-preview";
  button.textContent = "เปิดดู";
  button.setAttribute("aria-label", `เปิดดู ${file.original_name}`);
  button.addEventListener("click", () => openProjectFilePreview(file, button));
  container.appendChild(label);
  container.appendChild(button);
}

function loadCoopProjectFiles({ afterMutation = false } = {}) {
  if (projectFilesLoadPromise) return projectFilesLoadPromise;
  const context = projectContext();
  if (!context || (isProjectUploading && !afterMutation)) return Promise.resolve(false);
  projectFilesLoadPromise = (async () => {
    try {
      const result = await readWithRecovery(() => getMyCoopProjectFiles({ sessionToken: context.token }), () => acceptProjectResponse(context));
      if (!acceptProjectResponse(context)) return false;
      if (!Array.isArray(result?.files)) throw new Error("Invalid project file response");
      renderCurrentProjectFile(projectBookCurrent, result.files.find(file => file.file_type === "coop_project_book"));
      renderCurrentProjectFile(posterCurrent, result.files.find(file => file.file_type === "coop_poster"));
      projectFileWriteUncertain = false;
      clearMessage(projectUploadMessage);
      return true;
    } catch (error) {
      if (projectSessionError(error, context)) return false;
      showMessage(projectUploadMessage, `${projectErrorMessage(error)} กรุณาลองโหลดรายการไฟล์อีกครั้ง`, "error");
      for (const container of [projectBookCurrent, posterCurrent]) {
        if (container && container.dataset.hasFile !== "true") container.textContent = "โหลดรายการไฟล์ไม่สำเร็จ";
      }
      return false;
    } finally {
      if (projectSessionLive(context)) { projectFilesLoadPromise = null; syncProjectControls(); }
    }
  })();
  syncProjectControls();
  return projectFilesLoadPromise;
}


function validateProjectUpload(file, category) {
  const types = category === "project-book" ? { "application/pdf": ["pdf"] } : { "application/pdf": ["pdf"], "image/png": ["png"], "image/jpeg": ["jpg", "jpeg"] };
  const extension = file.name.split(".").pop().toLowerCase();
  if (!types[file.type]?.includes(extension) || file.size < 1 || file.size > 10 * 1024 * 1024 || /[\\/\u0000-\u001f]/.test(file.name) || file.name.includes("..")) {
    throw new Error(category === "project-book" ? "เล่มโครงการต้องเป็น PDF ขนาดไม่เกิน 10MB" : "โปสเตอร์ต้องเป็น PDF, PNG หรือ JPEG ขนาดไม่เกิน 10MB");
  }
}

async function uploadCoopProjectFiles() {
  const context = projectContext();
  if (!context || isProjectUploading || projectFileWriteUncertain || projectFilesLoadPromise) return;
  const selected = [["project-book", projectBookFile], ["poster", posterFile]].filter(([, input]) => input?.files?.[0]);
  try {
    if (!selected.length) throw new Error("กรุณาเลือกไฟล์ที่ต้องการอัปโหลด");
    for (const [category, input] of selected) validateProjectUpload(input.files[0], category);
  } catch (error) { showMessage(projectUploadMessage, error.message, "error"); return; }
  isProjectUploading = true;
  setButtonLoading(uploadProjectBtn, true, "กำลังอัปโหลด...");
  for (const [, input] of selected) input.disabled = true;
  clearMessage(projectUploadMessage);
  let acknowledged = 0;
  try {
    // Independent categories: a successful Book is retained if Poster fails.
    for (const [category, input] of selected) {
      if (!acceptProjectResponse(context)) return;
      await uploadMyCoopProjectFile(category, input.files[0], { sessionToken: context.token });
      if (!acceptProjectResponse(context)) return;
      acknowledged++;
      input.value = "";
    }
    showMessage(projectUploadMessage, "อัปโหลดไฟล์โครงการสำเร็จ", "success");
    showToast("อัปโหลดไฟล์โครงการสำเร็จ", "success");
    const loaded = await loadCoopProjectFiles({ afterMutation: true });
    if (acceptProjectResponse(context)) showMessage(projectUploadMessage, loaded ? "อัปโหลดไฟล์โครงการสำเร็จ" : "อัปโหลดสำเร็จ แต่โหลดรายการล่าสุดไม่สำเร็จ กรุณาลองโหลดอีกครั้ง", loaded ? "success" : "info");
  } catch (error) {
    if (projectSessionError(error, context)) return;
    projectFileWriteUncertain = !error.status || error.status >= 500;
    await loadCoopProjectFiles({ afterMutation: true });
    if (acceptProjectResponse(context)) showMessage(projectUploadMessage, `${acknowledged ? "อัปโหลดสำเร็จบางไฟล์แล้ว · " : ""}${projectErrorMessage(error)}${!error.status || error.status >= 500 ? " ยังยืนยันผลไฟล์ที่เกิดปัญหาไม่ได้ โปรดตรวจรายการล่าสุดก่อนอัปโหลดซ้ำ" : ""}`, "error");
  } finally {
    if (projectSessionLive(context)) {
      isProjectUploading = false;
      setButtonLoading(uploadProjectBtn, false);
      syncProjectControls();
    }
  }
}
uploadProjectBtn?.addEventListener("click", uploadCoopProjectFiles);

async function openProjectFilePreview(file, button) {
  const context = projectContext();
  if (!context || button.disabled) return;
  // Reserve the tab inside the click gesture before awaiting authenticated Blob fetch.
  const tab = window.open("", "_blank");
  if (!tab) { showMessage(projectUploadMessage, "กรุณาอนุญาตเปิดแท็บใหม่เพื่อดูไฟล์", "error"); return; }
  projectPreviewTabs.add(tab);
  tab.opener = null;
  setButtonLoading(button, true, "กำลังเปิด...");
  let objectUrl;
  try {
    const blob = await previewMyCoopProjectFile(file.id, { sessionToken: context.token });
    if (!acceptProjectResponse(context)) { tab.close(); return; }
    if (!["application/pdf", "image/png", "image/jpeg"].includes(blob.type)) throw new Error("ประเภทไฟล์ไม่รองรับการเปิดดู");
    if (tab.closed) { projectPreviewTabs.delete(tab); return; }
    objectUrl = URL.createObjectURL(blob);
    tab.location.replace(objectUrl);
    const timer = setInterval(() => {
      if (tab.closed) { URL.revokeObjectURL(objectUrl); clearInterval(timer); projectPreviewUrls.delete(objectUrl); projectPreviewTabs.delete(tab); }
    }, 1000);
    projectPreviewUrls.set(objectUrl, { timer, tab });
  } catch (error) {
    tab.close();
    projectPreviewTabs.delete(tab);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    if (!projectSessionError(error, context)) showMessage(projectUploadMessage, projectErrorMessage(error), "error");
  } finally { if (projectSessionLive(context)) setButtonLoading(button, false); }
}
window.addEventListener("pagehide", clearProjectPreviews);

// ==============================
// Mentor
// ==============================

const mentorEmail = document.getElementById("mentorEmail");
const mentorFirstName = document.getElementById("mentorFirstName");
const mentorLastName = document.getElementById("mentorLastName");
const mentorPosition = document.getElementById("mentorPosition");
const mentorVerificationStatusItem = document.getElementById("mentorVerificationStatusItem");
const mentorVerificationStatus = document.getElementById("mentorVerificationStatus");
const mentorVerificationStatusLabel = document.getElementById("mentorVerificationStatusLabel");
const mentorVerificationHint = document.getElementById("mentorVerificationHint");
const btnResendMentorVerification = document.getElementById("btnResendMentorVerification");
const mentorResendButtonLabel = document.getElementById("mentorResendButtonLabel");
const mentorMessage = document.getElementById("mentorMessage");
const btnAddMentor = document.getElementById("btnAddMentor");
const btnEditMentor = document.getElementById("btnEditMentor");
const btnDeleteMentor = document.getElementById("btnDeleteMentor");
const mentorModal = document.getElementById("mentorModal");
const mentorModalTitle = document.getElementById("mentorModalTitle");
const mentorModalDescription = document.getElementById("mentorModalDescription");
const closeMentorModalBtn = document.getElementById("closeMentorModal");
const cancelMentorModalBtn = document.getElementById("cancelMentorModal");
const mentorForm = document.getElementById("mentorForm");
const mentorFormMessage = document.getElementById("mentorFormMessage");
const saveMentorBtn = document.getElementById("saveMentorBtn");
const mentorFormEmail = document.getElementById("mentorFormEmail");
const mentorFormFirstName = document.getElementById("mentorFormFirstName");
const mentorFormLastName = document.getElementById("mentorFormLastName");
const mentorFormPosition = document.getElementById("mentorFormPosition");
const mentorFormReadback = document.getElementById("mentorFormReadback");
const mentorFormRetry = document.getElementById("mentorFormRetry");
const mentorHeading = document.getElementById("studentWorkMentorHeading");
const mentorSaveOutcome = document.getElementById("mentorSaveOutcome");
const mentorVerificationAnnouncement = document.getElementById("mentorVerificationAnnouncement");
const mentorPanel = mentorModal.querySelector(".mentor-modal");

let currentMentor = null;
let mentorLoading = false;
let mentorSubmitting = false;
let mentorDeleting = false;
let mentorResending = false;
let mentorEditor = null;
let closeMentorDiscardConfirmation = null;
let mentorSaveResult = null;
let mentorLoadController = null;
let mentorLoadError = false;
let mentorSnapshot = null;
let closeMentorResendConfirmation = null;
let mentorResendNeedsReload = false;
const mentorStatusSync = createMentorStatusSync({
  refresh: () => loadMentor({ quiet: true }),
  isPending: () => currentMentor?.status === "pending",
  isBusy: () => mentorLoading || mentorSubmitting || mentorDeleting || mentorResending || Boolean(closeMentorResendConfirmation) || mentorModal?.classList.contains("open"),
  window, document,
});

function mentorSessionLive(token) {
  return Boolean(token) && token === getStudentToken() && !studentLogoutInProgress && !studentLogoutCompleted;
}

function hasMentorRevision(mentor) {
  return typeof mentor?.id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(mentor.id)
    && typeof mentor.profile_version === "string" && /^[a-f0-9]{64}$/.test(mentor.profile_version);
}

function getDisplayedMentorForResend() {
  const snapshot = mentorSnapshot;
  const mentor = snapshot?.record;
  if (!mentorSessionLive(snapshot?.token) || !mentor || mentor !== currentMentor || mentorLoadError
    || mentor.status !== "pending" || mentor.verified_at !== null
    || typeof mentor.id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(mentor.id)
    || typeof mentor.profile_version !== "string" || !/^[a-f0-9]{64}$/.test(mentor.profile_version)
    || typeof mentor.email !== "string" || !mentor.email.trim()) return null;
  return { token: snapshot.token, id: mentor.id, profile_version: mentor.profile_version, email: mentor.email };
}

function renderMentor() {
  const hasLatest = mentorSessionLive(mentorSnapshot?.token) && !mentorLoadError;
  const hasMentor = hasLatest && Boolean(currentMentor);
  document.getElementById("mentorDetails").hidden = !hasMentor;
  document.getElementById("mentorEmpty").hidden = !hasLatest || hasMentor || mentorLoading;
  const resendSnapshot = getDisplayedMentorForResend();
  const reloadRequired = mentorResendNeedsReload || (currentMentor?.status === "pending" && !resendSnapshot);
  document.getElementById("mentorSyncNote").hidden = !hasMentor || currentMentor.status !== "pending";
  setText(mentorEmail, currentMentor?.email || "-");
  setText(mentorFirstName, currentMentor?.first_name || "-");
  setText(mentorLastName, currentMentor?.last_name || "-");
  setText(mentorPosition, currentMentor?.position || "-");

  const isPending = currentMentor?.status === "pending";
  const isVerified = currentMentor?.status === "verified";
  const shouldShowPendingActions = hasMentor && isPending;
  const isBusy = mentorLoading || mentorSubmitting || mentorDeleting || mentorResending || Boolean(closeMentorResendConfirmation);

  if (mentorVerificationStatusItem) {
    mentorVerificationStatusItem.hidden = !currentMentor;
  }

  if (mentorVerificationStatus && mentorVerificationStatusLabel) {
    const statusClass = isPending
      ? "is-pending"
      : isVerified
        ? "is-verified"
        : "is-unknown";
    const statusIcon = isPending
      ? "fa-clock"
      : isVerified
        ? "fa-circle-check"
        : "fa-circle-question";
    const statusLabel = isPending
      ? "รอยืนยัน"
      : isVerified
        ? "ยืนยันแล้ว"
        : "ไม่ทราบสถานะ";

    mentorVerificationStatus.className = `mentor-status-badge ${statusClass}`;
    const statusIconElement = mentorVerificationStatus.querySelector("i");
    if (statusIconElement) {
      statusIconElement.className = `fa-solid ${statusIcon}`;
    }
    mentorVerificationStatusLabel.textContent = statusLabel;
  }

  if (mentorVerificationHint) {
    mentorVerificationHint.hidden = !shouldShowPendingActions;
    mentorVerificationHint.textContent = shouldShowPendingActions
      ? reloadRequired ? "กรุณาโหลดข้อมูลพี่เลี้ยงล่าสุดก่อนส่งลิงก์ใหม่" : "รอพี่เลี้ยงยืนยันผ่านอีเมล ระบบจะตรวจสอบสถานะให้อัตโนมัติ"
      : "";
  }

  if (btnResendMentorVerification) {
    btnResendMentorVerification.hidden = !shouldShowPendingActions;
    btnResendMentorVerification.disabled = isBusy || reloadRequired || Boolean(mentorModal?.classList.contains("open"));
  }

  if (mentorResendButtonLabel) {
    mentorResendButtonLabel.textContent = mentorResending
      ? "กำลังส่ง..."
      : "ส่งอีเมลยืนยันอีกครั้ง";
  }

  if (btnAddMentor) {
    btnAddMentor.hidden = !hasLatest || hasMentor;
    btnAddMentor.disabled = isBusy || !hasLatest || hasMentor;
  }

  if (btnEditMentor) {
    btnEditMentor.hidden = !hasMentor;
    btnEditMentor.disabled = isBusy || !hasMentor;
  }

  if (btnDeleteMentor) {
    btnDeleteMentor.hidden = !hasMentor;
    btnDeleteMentor.disabled = isBusy || !hasMentor;
  }
  mentorStatusSync.update();
}

function getMentorErrorMessage(error, action) {
  const codes = {
    STUDENT_SESSION_CHANGED: "สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่",
    MENTOR_REVIEW_REQUIRED: "กรุณาโหลดและตรวจสอบข้อมูลพี่เลี้ยงล่าสุดก่อนดำเนินการอีกครั้ง",
    MENTOR_HISTORY_EXISTS: "ลบข้อมูลพี่เลี้ยงไม่ได้ เนื่องจากมีประวัติการฝึกงานหรือนัดนิเทศ",
    MENTOR_CHANGED: "ข้อมูลพี่เลี้ยงเปลี่ยนจากที่แสดงอยู่ กรุณาโหลดและตรวจสอบข้อมูลล่าสุดก่อนดำเนินการอีกครั้ง",
    MENTOR_NOT_PENDING: "พี่เลี้ยงไม่ได้อยู่ในสถานะรอยืนยันแล้ว กรุณาโหลดและตรวจสอบสถานะล่าสุด",
  };
  if (codes[error?.data?.code]) return codes[error.data.code];
  if (!error?.status) {
    return "ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง";
  }

  const messages = {
    400: "ข้อมูลพี่เลี้ยงไม่ถูกต้อง กรุณาตรวจสอบและลองใหม่อีกครั้ง",
    401: "การเข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่",
    404: "ไม่พบข้อมูลพี่เลี้ยง กรุณารีเฟรชข้อมูลแล้วลองใหม่อีกครั้ง",
    409: "ข้อมูลพี่เลี้ยงอาจเปลี่ยนจากที่แสดงอยู่หรือขัดกับข้อมูลในระบบ กรุณาโหลดและตรวจสอบข้อมูลล่าสุดก่อนดำเนินการอีกครั้ง",
    422: "ข้อมูลพี่เลี้ยงไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง",
    500: `ไม่สามารถ${action}ข้อมูลพี่เลี้ยงได้ กรุณาลองใหม่อีกครั้ง`,
  };

  return messages[error.status] || `ไม่สามารถ${action}ข้อมูลพี่เลี้ยงได้ กรุณาลองใหม่อีกครั้ง`;
}

function renderMentorSaveOutcome() {
  const result = mentorSaveResult;
  setText(mentorSaveOutcome, !result ? "" : [result.message,
    result.deliveryFailed ? "แต่ส่งอีเมลยืนยันไม่สำเร็จ" : "",
    result.refreshFailed ? "โหลดข้อมูลล่าสุดไม่สำเร็จ กรุณาลองโหลดข้อมูลอีกครั้ง ไม่ต้องบันทึกซ้ำ" : "",
  ].filter(Boolean).join(" · "));
}

async function loadMentor({ quiet = false, sessionToken = getStudentToken(), afterResend = false, editor = null } = {}) {
  if (!mentorSessionLive(sessionToken) || mentorLoading || mentorSubmitting || mentorDeleting
    || mentorEditor !== editor
    || (!afterResend && (mentorResending || closeMentorResendConfirmation))) {
    return false;
  }

  mentorLoading = true;
  const controller = new AbortController();
  mentorLoadController = controller;
  const isCurrentLoad = () => mentorLoadController === controller && !controller.signal.aborted && mentorSessionLive(sessionToken);
  renderMentor();
  if (!quiet) showMessage(mentorMessage, "กำลังโหลดข้อมูลพี่เลี้ยง...", "loading");

  try {
    const result = await getStudentMentorSnapshot({ signal: controller.signal, sessionToken });
    if (!isCurrentLoad()) return false;
    if (result?.success !== true || (result.data !== null && !hasMentorRevision(result.data))) throw Object.assign(new Error("Invalid mentor snapshot"), { status: 503 });
    const previous = mentorSnapshot?.token === sessionToken ? mentorSnapshot.record : null;
    currentMentor = result.data;
    mentorSnapshot = { token: sessionToken, record: currentMentor };
    mentorLoadError = false;
    if (!quiet || afterResend) mentorResendNeedsReload = false;
    renderMentor();

    if (previous?.id !== currentMentor?.id || currentMentor?.status !== "verified") setText(mentorVerificationAnnouncement, "");
    else if (previous?.status === "pending") setText(mentorVerificationAnnouncement, "พี่เลี้ยงยืนยันข้อมูลแล้ว");
    if (mentorSaveResult?.refreshFailed) {
      mentorSaveResult.refreshFailed = false;
      renderMentorSaveOutcome();
    }
    if (!quiet && currentMentor) clearMessage(mentorMessage);
    else if (!quiet && !currentMentor) {
      showMessage(mentorMessage, "ยังไม่มีข้อมูลพี่เลี้ยง กรุณาเพิ่มข้อมูลเพื่อดำเนินการต่อ", "info");
    }

    return true;
  } catch (error) {
    if (!isCurrentLoad()) return false;
    if (error.status === 401 && clearAuthentication({ expectedToken: sessionToken })) { redirectToLogin(); return false; }
    mentorLoadError = true;
    renderMentor();
    if (!afterResend) showMessage(mentorMessage, "โหลดข้อมูลพี่เลี้ยงล่าสุดไม่สำเร็จ กรุณาลองโหลดอีกครั้ง", "error");
    return false;
  } finally {
    if (mentorLoadController === controller) {
      mentorLoadController = null;
      mentorLoading = false;
      if (mentorSessionLive(sessionToken)) renderMentor();
    }
  }
}

function syncMentorForm() {
  const busy = mentorSubmitting || mentorLoading;
  for (const control of mentorForm.querySelectorAll("input, button")) control.disabled = busy;
  closeMentorModalBtn.disabled = busy;
  saveMentorBtn.disabled = busy || Boolean(mentorEditor?.needsReload);
  mentorFormRetry.hidden = !mentorEditor?.needsReload || mentorEditor.replaced;
  setText(saveMentorBtn.querySelector("span"), mentorSubmitting ? "กำลังบันทึก..." : "บันทึกข้อมูล");
}

function canFocusMentorControl(element) {
  return element?.isConnected && !element.disabled && !element.closest("[hidden]") && element.getClientRects().length > 0;
}

const mentorDialog = mountContentModal({
  overlay: mentorModal, panel: mentorPanel, initialFocus: mentorFormEmail,
  returnFocus: () => {
    if (!mentorSessionLive(mentorEditor?.token)) return null;
    return [mentorEditor.opener, btnEditMentor, btnAddMentor, mentorHeading].find(canFocusMentorControl);
  },
  canClose: () => {
    const editor = mentorEditor;
    if (!editor || editor.forceClose) return true;
    if (mentorSubmitting || mentorLoading || closeMentorDiscardConfirmation) return false;
    if (editor.initialDraft === JSON.stringify(getMentorFormData())) return true;
    const previousFocus = document.activeElement;
    let discard = false;
    closeMentorDiscardConfirmation = showConfirmModal({
      className: "mentor-discard-confirm",
      title: "ทิ้งข้อมูลที่ยังไม่ได้บันทึก?",
      message: "การแก้ไขในฟอร์มนี้จะหายไปหากปิดโดยไม่บันทึก",
      cancelLabel: "กลับไปแก้ไข", confirmLabel: "ทิ้งร่าง", variant: "warning",
      parentModal: mentorDialog, returnFocus: () => null,
      onConfirm: () => { discard = true; },
      onClose: () => {
        closeMentorDiscardConfirmation = null;
        // The shared helper resumes the parent after this callback returns.
        queueMicrotask(() => {
          if (mentorEditor !== editor || !mentorSessionLive(editor.token)) return;
          if (discard) { editor.forceClose = true; mentorDialog.close(); }
          else (mentorPanel.contains(previousFocus) && canFocusMentorControl(previousFocus) ? previousFocus : mentorFormEmail).focus();
        });
      },
    });
    document.querySelector(".mentor-discard-confirm:not(.is-leaving) .app-confirm-modal__cancel")?.focus();
    return false;
  },
  onClose: () => {
    mentorModal.classList.remove("open");
    mentorEditor = null;
    mentorForm.reset();
    clearMentorFieldError();
    clearMessage(mentorFormMessage);
    setText(mentorFormReadback, "");
    syncMentorForm();
    renderMentor();
  },
});

function clearMentorWorkspace() {
  mentorStatusSync.setActive(false);
  mentorLoadController?.abort();
  mentorLoadController = null;
  mentorLoading = mentorLoadError = mentorSubmitting = mentorDeleting = mentorResending = false;
  mentorSnapshot = currentMentor = mentorSaveResult = null;
  mentorResendNeedsReload = false;
  closeMentorDiscardConfirmation?.();
  if (mentorEditor) { mentorEditor.forceClose = true; mentorDialog.close(); }
  closeMentorResendConfirmation?.();
  clearMessage(mentorMessage);
  setText(mentorVerificationAnnouncement, "");
  renderMentorSaveOutcome();
  renderMentor();
}

function openMentorModal(mode, opener) {
  const token = mentorSnapshot?.token;
  if (!mentorSessionLive(token) || mentorLoadError || mentorLoading || mentorSubmitting || mentorDeleting || mentorResending
    || closeMentorResendConfirmation || mentorEditor || ((mode === "edit") !== Boolean(currentMentor))) return;
  const isEdit = mode === "edit";
  const mentor = currentMentor || {};

  mentorModalTitle.textContent = isEdit ? "แก้ไขข้อมูลพี่เลี้ยง" : "เพิ่มข้อมูลพี่เลี้ยง";
  mentorModalDescription.textContent = isEdit
    ? "แก้ไขข้อมูลติดต่อพี่เลี้ยงและบันทึกเพื่อส่งยืนยันข้อมูลใหม่"
    : "กรอกข้อมูลสำหรับติดต่อพี่เลี้ยงสหกิจศึกษา";
  mentorFormEmail.value = isEdit ? mentor.email || "" : "";
  mentorFormFirstName.value = isEdit ? mentor.first_name || "" : "";
  mentorFormLastName.value = isEdit ? mentor.last_name || "" : "";
  mentorFormPosition.value = isEdit ? mentor.position || "" : "";
  mentorEditor = { token, opener, mode, id: currentMentor?.id ?? null, profile_version: mentor.profile_version, initialDraft: JSON.stringify(getMentorFormData()) };
  syncMentorForm();
  mentorModal.classList.add("open");
  mentorDialog.open();
  renderMentor();
}

function getMentorFormData() {
  return {
    email: mentorFormEmail.value.trim(),
    first_name: mentorFormFirstName.value.trim(),
    last_name: mentorFormLastName.value.trim(),
    position: mentorFormPosition.value.trim(),
  };
}

function validateMentorForm(data) {
  if (!data.email) return [mentorFormEmail, "กรุณากรอกอีเมลพี่เลี้ยง"];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
    return [mentorFormEmail, "กรุณากรอกอีเมลให้ถูกต้อง"];
  }
  if (!data.first_name) return [mentorFormFirstName, "กรุณากรอกชื่อพี่เลี้ยง"];
  if (!data.last_name) return [mentorFormLastName, "กรุณากรอกนามสกุลพี่เลี้ยง"];
  if (!data.position) return [mentorFormPosition, "กรุณากรอกตำแหน่งพี่เลี้ยง"];
  return null;
}

function clearMentorFieldError() {
  const invalid = mentorForm.querySelector('[aria-invalid="true"]');
  if (!invalid) return;
  invalid.removeAttribute("aria-invalid");
  if (invalid === mentorFormEmail) invalid.setAttribute("aria-describedby", "mentorFormEmailHelp");
  else invalid.removeAttribute("aria-describedby");
}

async function reloadMentorEditor() {
  const editor = mentorEditor;
  if (!editor?.needsReload || editor.replaced || !mentorSessionLive(editor.token) || mentorLoading || mentorSubmitting) return;
  clearMessage(mentorFormMessage);
  setText(mentorFormReadback, "กำลังโหลดข้อมูลพี่เลี้ยงล่าสุด…");
  mentorFormReadback.focus();
  const read = loadMentor({ sessionToken: editor.token, editor });
  syncMentorForm();
  const loaded = await read;
  if (mentorEditor !== editor || !mentorSessionLive(editor.token)) return;
  if (!loaded) {
    setText(mentorFormReadback, "โหลดข้อมูลล่าสุดไม่สำเร็จ ร่างยังอยู่ กรุณาลองโหลดอีกครั้ง");
  } else if ((currentMentor?.id ?? null) !== editor.id) {
    editor.replaced = true;
    setText(mentorFormReadback, "รายการพี่เลี้ยงเปลี่ยนไปแล้ว ไม่สามารถส่งร่างนี้กับรายการอื่นได้ กรุณาปิดฟอร์มเพื่อตรวจสอบรายการล่าสุด ร่างจะไม่ถูกย้ายไปฟอร์มใหม่");
  } else {
    editor.needsReload = false;
    // Only the explicit same-record readback may advance the reviewed revision.
    // Keep the user's draft in the form and show persisted values separately.
    editor.profile_version = currentMentor?.profile_version;
    const latest = currentMentor
      ? `ข้อมูลที่บันทึกไว้ล่าสุด: ชื่อ ${currentMentor.first_name} ${currentMentor.last_name} · ตำแหน่ง ${currentMentor.position} · อีเมล ${currentMentor.email} · สถานะ ${currentMentor.status === "verified" ? "ยืนยันแล้ว" : "รอยืนยัน"}`
      : "ยังไม่มีรายการพี่เลี้ยงที่บันทึกไว้";
    setText(mentorFormReadback, `${latest} กรุณาเปรียบเทียบกับร่างก่อนกดบันทึกอีกครั้ง`);
  }
  syncMentorForm();
}

async function submitMentorForm(event) {
  event.preventDefault();
  const editor = mentorEditor;
  if (!mentorSessionLive(editor?.token) || editor.needsReload || closeMentorDiscardConfirmation
    || mentorLoadError || mentorLoading || mentorSubmitting || mentorDeleting || mentorResending
    || mentorSnapshot?.token !== editor.token || (currentMentor?.id ?? null) !== editor.id) return;

  const data = getMentorFormData();
  const validationError = validateMentorForm(data);
  clearMentorFieldError();
  if (validationError) {
    const [field, message] = validationError;
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", field === mentorFormEmail ? "mentorFormEmailHelp mentorFormMessage" : "mentorFormMessage");
    showMessage(mentorFormMessage, message, "error");
    field.focus();
    return;
  }

  mentorSubmitting = true;
  mentorSaveResult = null;
  renderMentorSaveOutcome();
  mentorPanel.focus();
  syncMentorForm();
  renderMentor();
  showMessage(mentorFormMessage, "กำลังบันทึกข้อมูลพี่เลี้ยง...", "loading");

  const isEdit = editor.mode === "edit";
  let saved;
  try {
    const options = { sessionToken: editor.token };
    saved = await (isEdit ? updateStudentMentor(data, editor, options) : createStudentMentor(data, options));
    if (saved?.success !== true) throw Object.assign(new Error("Unknown mentor save outcome"), { status: 503 });
  } catch (error) {
    if (mentorEditor !== editor || !mentorSessionLive(editor.token)) return;
    mentorSubmitting = false;
    if (error.status === 401 && clearAuthentication({ expectedToken: editor.token })) { redirectToLogin(); return; }
    const uncertain = !error.status || error.status >= 500;
    editor.needsReload = uncertain || [404, 409].includes(error.status) || error.data?.code === "MENTOR_REVIEW_REQUIRED";
    if (editor.needsReload) {
      mentorLoadError = true;
      setText(mentorFormReadback, "ร่างยังอยู่ในฟอร์มนี้ กรุณาโหลดแล้วตรวจสอบข้อมูลล่าสุดก่อนบันทึกอีกครั้ง");
    }
    showMessage(mentorFormMessage, uncertain ? "ยังยืนยันผลบันทึกไม่ได้" : getMentorErrorMessage(error, isEdit ? "แก้ไข" : "บันทึก"), "error");
    syncMentorForm();
    renderMentor();
    (editor.needsReload ? mentorFormRetry : saveMentorBtn).focus();
    return;
  }

  if (mentorEditor !== editor || !mentorSessionLive(editor.token)) return;
  mentorSubmitting = false;
  mentorSaveResult = {
    message: saved.data?.unchanged === true ? "ข้อมูลพี่เลี้ยงไม่เปลี่ยนแปลง"
      : isEdit ? "บันทึกการแก้ไขข้อมูลพี่เลี้ยงแล้ว" : "บันทึกข้อมูลพี่เลี้ยงแล้ว",
    deliveryFailed: saved.data?.verification_email_sent === false,
  };
  // A committed response is not the latest GET snapshot.
  currentMentor = mentorSnapshot = null;
  mentorLoadError = true;
  setText(mentorVerificationAnnouncement, "");
  renderMentor();
  editor.forceClose = true;
  mentorDialog.close();
  renderMentorSaveOutcome();
  const outcome = mentorSaveResult;
  const loaded = await loadMentor({ sessionToken: editor.token });
  if (mentorSessionLive(editor.token) && mentorSaveResult === outcome && !loaded) {
    outcome.refreshFailed = true;
    renderMentorSaveOutcome();
  }
}

async function deleteMentorAfterConfirmation(displayed) {
  const { token } = displayed;
  if (!mentorSessionLive(token) || mentorEditor || mentorDeleting || mentorSubmitting || mentorResending) return;
  if (mentorLoading || mentorLoadError || mentorSnapshot?.record?.id !== displayed.record.id
    || mentorSnapshot?.record?.profile_version !== displayed.record.profile_version) {
    showMessage(mentorMessage, "ข้อมูลพี่เลี้ยงเปลี่ยนจากที่แสดงอยู่ กรุณาตรวจสอบข้อมูลล่าสุดก่อนลบอีกครั้ง", "error");
    return;
  }

  mentorDeleting = true;
  renderMentor();
  showMessage(mentorMessage, "กำลังลบข้อมูลพี่เลี้ยง...", "loading");

  try {
    await deleteStudentMentor(displayed.record, { sessionToken: token });
    if (!mentorSessionLive(token)) return;
    currentMentor = null;
    mentorSnapshot = { token, record: null };
    mentorSaveResult = null;
    renderMentorSaveOutcome();
    setText(mentorVerificationAnnouncement, "");
    renderMentor();
    showMessage(mentorMessage, "ลบข้อมูลพี่เลี้ยงสำเร็จ", "success");
    showToast("ลบข้อมูลพี่เลี้ยงสำเร็จ", "success");
  } catch (error) {
    if (!mentorSessionLive(token)) return;
    if (error.status === 401 && clearAuthentication({ expectedToken: token })) { redirectToLogin(); return; }
    if ((!error.status || error.status >= 500 || [404, 409].includes(error.status) || error.data?.code === "MENTOR_REVIEW_REQUIRED")
      && error.data?.code !== "MENTOR_HISTORY_EXISTS") mentorLoadError = true;
    showMessage(mentorMessage, getMentorErrorMessage(error, "ลบ"), "error");
  } finally {
    if (mentorSessionLive(token)) {
      mentorDeleting = false;
      renderMentor();
    }
  }
}

function removeMentor() {
  const displayed = mentorSnapshot;
  if (!displayed?.record || !mentorSessionLive(displayed.token) || mentorLoadError || mentorEditor
    || mentorLoading || mentorDeleting || mentorSubmitting || mentorResending || closeMentorResendConfirmation) return;

  showConfirmModal({
    title: "ลบข้อมูลพี่เลี้ยง",
    message: "คุณต้องการลบข้อมูลพี่เลี้ยงใช่หรือไม่? การดำเนินการนี้ไม่สามารถย้อนกลับได้",
    confirmLabel: "ลบข้อมูล",
    loadingLabel: "กำลังลบ...",
    returnFocus: () => mentorSessionLive(displayed.token) ? btnDeleteMentor : null,
    fallbackFocus: () => mentorSessionLive(displayed.token) ? mentorHeading : null,
    onConfirm: () => deleteMentorAfterConfirmation(displayed),
  });
}

async function resendMentorVerificationAfterConfirmation(displayed) {
  const { token } = displayed;
  if (!mentorSessionLive(token) || mentorResending || mentorSubmitting || mentorDeleting || mentorModal?.classList.contains("open")) return;
  const current = getDisplayedMentorForResend();
  if (mentorLoading || mentorResendNeedsReload || !current || current.token !== token || current.id !== displayed.id
    || current.profile_version !== displayed.profile_version || current.email !== displayed.email) {
    mentorResendNeedsReload = true;
    showMessage(mentorMessage, "ข้อมูลหรือสถานะพี่เลี้ยงเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนส่งลิงก์ใหม่", "error");
    renderMentor();
    return;
  }

  mentorResending = true;
  renderMentor();
  showMessage(mentorMessage, "กำลังส่งอีเมลยืนยัน...", "loading");

  try {
    const result = await resendStudentMentorVerification(displayed, { sessionToken: token });
    if (!mentorSessionLive(token)) return;
    const data = result?.data;
    if (result?.success !== true || typeof data?.verification_email_sent !== "boolean"
      || data.mentor?.id !== displayed.id || data.mentor.profile_version !== displayed.profile_version
      || data.mentor.email !== displayed.email || data.mentor.status !== "pending" || data.mentor.verified_at !== null) {
      throw Object.assign(new Error("Unknown mentor delivery response"), { status: 503 });
    }
    // This response describes the delivery attempt, not the latest persisted profile.
    const wasLoaded = await loadMentor({ quiet: true, sessionToken: token, afterResend: true });
    if (!mentorSessionLive(token)) return;
    mentorResendNeedsReload = !wasLoaded;
    const delivery = data.verification_email_sent ? "ส่งอีเมลยืนยันอีกครั้งแล้ว"
      : "ส่งอีเมลยืนยันไม่สำเร็จ ข้อมูลพี่เลี้ยงไม่ได้ถูกแก้ไข";
    const message = wasLoaded ? delivery : `${delivery} แต่โหลดสถานะล่าสุดไม่สำเร็จ กรุณาลองโหลดข้อมูลอีกครั้ง`;
    const type = !data.verification_email_sent ? "error" : wasLoaded ? "success" : "warning";
    showMessage(mentorMessage, message, type === "warning" ? "info" : type);
    showToast(message, type);
  } catch (error) {
    if (!mentorSessionLive(token) || error.data?.code === "STUDENT_SESSION_CHANGED") return;
    mentorResendNeedsReload = true;
    const code = error.data?.code;
    if (error.status === 409) mentorLoadError = true;
    const message = code === "MENTOR_NOT_PENDING" || code === "MENTOR_CHANGED" || error.status === 409 ? getMentorErrorMessage(error, "ส่งลิงก์ให้")
      : error.status === 400 || error.status === 404 ? "ข้อมูลพี่เลี้ยงไม่พร้อมสำหรับส่งลิงก์ กรุณาโหลดข้อมูลล่าสุด"
      : error.status === 401 ? "การเข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่"
      : "ยังยืนยันผลการส่งอีเมลไม่ได้ กรุณาโหลดข้อมูลล่าสุดและตรวจสอบก่อนลองอีกครั้ง";
    showMessage(mentorMessage, message, "error");
  } finally {
    mentorResending = false;
    if (mentorSessionLive(token)) renderMentor();
  }
}

function resendMentorVerification() {
  const displayed = getDisplayedMentorForResend();
  if (!displayed || mentorResendNeedsReload || closeMentorResendConfirmation || mentorLoading || mentorResending
    || mentorSubmitting || mentorDeleting || mentorModal?.classList.contains("open")) return;
  closeMentorResendConfirmation = showConfirmModal({
    title: "ส่งอีเมลยืนยันอีกครั้ง",
    message: `ส่งลิงก์ยืนยันไปยังอีเมลที่บันทึกไว้ ${displayed.email} โดยไม่แก้ไขข้อมูลพี่เลี้ยง?`,
    confirmLabel: "ส่งอีเมล",
    loadingLabel: "กำลังส่ง...",
    returnFocus: () => {
      if (!mentorSessionLive(displayed.token)) return null;
      const isVisible = element => canFocusMentorControl(element) && !element.closest('[inert], [aria-hidden="true"]')
        && window.getComputedStyle(element).visibility === "visible";
      // The shared helper calls this after removing the confirmation. Do not steal focus from another modal.
      if ([...document.querySelectorAll('[aria-modal="true"]')].some(dialog => !dialog.closest(".is-leaving") && isVisible(dialog))) return null;
      return [btnResendMentorVerification, mentorHeading].find(isVisible);
    },
    onClose: () => { closeMentorResendConfirmation = null; if (mentorSessionLive(displayed.token)) renderMentor(); },
    onConfirm: () => resendMentorVerificationAfterConfirmation(displayed),
  });
  renderMentor();
}

btnAddMentor?.addEventListener("click", event => openMentorModal("create", event.currentTarget));
btnEditMentor?.addEventListener("click", event => openMentorModal("edit", event.currentTarget));
btnDeleteMentor?.addEventListener("click", removeMentor);
btnResendMentorVerification?.addEventListener("click", resendMentorVerification);
mentorForm?.addEventListener("submit", submitMentorForm);
mentorFormRetry.addEventListener("click", reloadMentorEditor);
closeMentorModalBtn?.addEventListener("click", mentorDialog.close);
cancelMentorModalBtn?.addEventListener("click", mentorDialog.close);
mentorForm.addEventListener("input", event => {
  if (event.target.getAttribute("aria-invalid") === "true") {
    clearMentorFieldError();
    clearMessage(mentorFormMessage);
  }
});

// ==============================
// Transfer
// ==============================

const transferReason =
  document.getElementById(
    "transferReason"
  );

const submitTransferBtn =
  document.getElementById(
    "submitTransferBtn"
  );

const transferMessage =
  document.getElementById(
    "transferMessage"
  );

submitTransferBtn?.addEventListener(
  "click",
  () => {
    clearMessage(
      transferMessage
    );

    const reason =
      transferReason?.value.trim() ||
      "";

    if (!reason) {
      showMessage(
        transferMessage,
        "กรุณากรอกเหตุผลในการขอย้ายสถานประกอบการ",
        "error"
      );

      return;
    }

    showMessage(
      transferMessage,
      "ระบบขอย้ายสถานประกอบการยังไม่ได้เชื่อมต่อ Backend",
      "success"
    );
  }
);

// ==============================
// Message Helper
// ==============================

function showMessage(
  element,
  message,
  type
) {
  if (!element) {
    return;
  }

  if (profilePanel?.contains(element) || profileEditModal?.contains(element)) { profileMessage(element, message, type); return; }
  element.textContent =
    message;

  element.className =
    `message ${type}`;
}

function clearMessage(
  element
) {
  if (!element) {
    return;
  }

  if (profilePanel?.contains(element) || profileEditModal?.contains(element)) { profileMessage(element, ""); return; }
  element.textContent = "";

  element.className =
    "message";
}

// ==============================
// Initial
// ==============================

function openRequestedJobSearch(authenticated) {
  // Opening the panel waits for the existing live account/session checks.
  if (authenticated !== true || studentLogoutCompleted || !getStudentToken()) return;
  const requested = window.location.hash.slice(1);
  if (document.getElementById(placementTabs.resolve(requested))?.classList.contains('content-panel'))
    activateDashboardPanel(requested, { recordHistory: false });
}

document.addEventListener(
  "DOMContentLoaded",
  () => {
    subscribeStudentSession(handleStudentSessionChange);
    checkAuthentication().then(openRequestedJobSearch);
    void loadStudentSection('ข้อมูลพี่เลี้ยง', getStudentToken(), renderMentor, mentorMessage);
  }
);

// Browser history may restore the existing document without DOMContentLoaded.
window.addEventListener('pagehide', clearPlacementWorkspaces);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && studentAuthenticationReadFailed) {
    void checkAuthentication().then(openRequestedJobSearch);
    return;
  }
  if (document.visibilityState === 'visible' && !closeAdvisorConfirmation && document.getElementById('panel-coop')?.classList.contains('active')) loadProjectAdvisorRequest();
});
window.addEventListener("pageshow", event => { if (event.persisted) checkAuthentication().then(result => {
  openRequestedJobSearch(result);
  if (result === true) {
    studentCompanyWorkspace.setActive(document.getElementById('panel-job-matching')?.classList.contains('active'));
    finalExam?.load();
    for (const [id, workspace] of Object.entries(placementWorkspaces)) if (placementTabs.isActive(id)) workspace.load();
  }
}); });
