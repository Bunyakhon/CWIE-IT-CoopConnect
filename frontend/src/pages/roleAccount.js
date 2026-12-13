import { apiRequest } from "../api/client.js";
import { getRoleToken, roleClaims } from "../auth/roleAuthStorage.js";
import { showToast } from "../ui/feedback.js";
import "../styles/account_overview.css";
import { mountTeacherAccountEditor } from './teacherAccountEditor.js';
import { mountStaffAccountEditor } from './staffAccountEditor.js';

export function mountRoleAccount({document,target=window,request=apiRequest,getToken=getRoleToken,toast=showToast}={}) {
  const role=document.body.dataset.workflowRole;
  if(!["teacher","department_head","department_staff"].includes(role))return;
  const type=role==="department_staff"?"department_staff":"teacher";
  const nav=document.querySelector(".sidebar-menu"),main=document.querySelector(".dashboard-content");
  if(!nav||!main||document.getElementById("own-account"))return;
  if (type === 'department_staff' && !roleClaims(getToken(type), 'department_staff')) {
    const link = nav.querySelector('a[href="#own-account"]');
    if (link) { link.href = '/src/super_admin/super_admin.html#self'; link.removeAttribute('data-staff-view'); }
    if (target.location.hash === '#own-account') target.location.replace('/src/super_admin/super_admin.html#self');
    return; // Keep the Admin's own identity/security screens; never edit a Staff profile.
  }
  function el(tag,text,cls){const node=document.createElement(tag);if(text)node.textContent=text;if(cls)node.className=cls;return node;}
  const headWorkspace=role==="department_head";
  const existingLink=nav.querySelector('a[href="#own-account"]');
  const link=existingLink||el("a",role==="teacher"?"ข้อมูลส่วนตัว":"จัดการบัญชี","sidebar-item");link.href="#own-account";if(!existingLink)nav.append(link);
  const root=el("section",null,"account-overview");root.id="own-account";root.setAttribute("aria-labelledby","own-account-heading");
  const teacherWorkspace=role==="teacher";
  const heading=el("div",null,teacherWorkspace?"teacher-heading":"account-overview-heading"),title=el("h1","ข้อมูลส่วนตัว");title.id="own-account-heading";
  const retry=el("button",teacherWorkspace?"ลองโหลดอีกครั้ง":"โหลดข้อมูลอีกครั้ง","teacher-button");retry.type="button";retry.hidden=true;
  const message=el("p"),content=el("div");message.setAttribute("aria-live","polite");
  if(teacherWorkspace){
    root.hidden=true;
    root.classList.add("teacher-account-workspace");
    const text=el("div");text.append(el("p","บัญชีผู้ใช้ / ข้อมูลส่วนตัว","teacher-eyebrow"),title,el("p","จัดการข้อมูลส่วนตัวและการเชื่อมต่อบัญชีของคุณ"));heading.append(text);
    root.append(heading,message,content,retry);
  }else if(headWorkspace){
    root.hidden=true;root.classList.add("head-account-workspace");title.tabIndex=-1;
    const back=el("a","← กลับไปภาพรวมหัวหน้าภาค","teacher-button");back.href="#headOverview";back.dataset.headView="";
    heading.append(title,back);
    root.append(heading,message,content,retry);
  }else{heading.append(title,retry);root.append(heading,message,content);}
  main.append(root);
  if(role==='department_staff'&&document.body.hasAttribute('data-staff-workspace')){
    root.dataset.staffPanel='';title.tabIndex=-1;
    document.dispatchEvent(new CustomEvent('staff:accountmounted'));
  }
  if(type==='teacher'){root.classList.add('teacher-account-settings');return mountTeacherAccountEditor({document,target,root,content,message,retry,request,getToken:()=>getToken(type),toast});}
  return mountStaffAccountEditor({document,target,root,content,message,retry,request,getToken:()=>getToken(type),toast});
}
if(typeof document!=="undefined")mountRoleAccount({document});
