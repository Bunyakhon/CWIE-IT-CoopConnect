import {dateText} from './coopWorkspaceUi.js';
import {companyDirectoryUi} from './companyDirectoryUi.js';
import {showConfirmModal,showToast} from '../ui/feedback.js';
const labels={private:'ส่วนตัว',pending_review:'รอตรวจข้อความ',approved:'อนุมัติการเผยแพร่',rejected:'ไม่อนุมัติการเผยแพร่'};
export function mountRecommendationModeration({root,request,dialog,actions,actionMenuId,live,onError}) {
  const ui=companyDirectoryUi(root.ownerDocument),{node,button,field,table,pager,grid,state,decorate,stack,moreButton}=ui,form=node('form',undefined,'coop-workspace-filters f05-toolbar'),message=node('p'),info=node('p',undefined,'f05-result-info'),list=node('div'),pages=node('div',undefined,'coop-workspace-pager');
  const q=field(form,'q','ค้นหาบริษัท / เหตุผล'),status=field(form,'status','สถานะ',[['pending_review','รอตรวจข้อความ'],['approved','อนุมัติ'],['rejected','ไม่อนุมัติ'],['all','ทุกสถานะที่ยินยอมเผยแพร่']]);
  const search=decorate(node('button','ค้นหา','teacher-button teacher-button--primary'),'search');search.type='submit';
  const clear=decorate(button('ล้างตัวกรอง',()=>{form.reset();load(1);}),'refresh');form.append(search,clear);message.setAttribute('role','status');message.setAttribute('aria-live','polite');
  const header=node('header',undefined,'f05-section-header'),text=node('div');text.append(node('h2','ตรวจสอบความคิดเห็นนักศึกษา'),node('p','พิจารณาความคิดเห็นเกี่ยวกับสถานประกอบการก่อนเผยแพร่'));header.append(text);
  root.append(header,node('p','ตรวจข้อความด้านความเป็นส่วนตัว ความปลอดภัย และการเผยแพร่ ไม่เปลี่ยนความคิดเห็นหรือเหตุผลแทนนักศึกษา และไม่ปฏิเสธเพียงเพราะเป็นความคิดเห็นเชิงลบ','coop-workspace-note'),form,info,message,list,pages);
  let serial=0,detailSerial=0,disposed=false,busy=false,page=1,confirmation=null;
  const alive=()=>!disposed&&live()&&root.isConnected;
  async function load(next=page){if(!alive()||busy)return;busy=true;const ticket=++serial;actions.close();message.textContent='';message.setAttribute('role','status');info.textContent='';root.setAttribute('aria-busy','true');state(list,{title:'กำลังโหลดความคิดเห็น...',description:'กรุณารอสักครู่',kind:'loading',name:'refresh'});pages.replaceChildren();for(const c of form.elements)c.disabled=true;
    try{const result=await request(`/recommendations?${new URLSearchParams({q:q.value.trim(),status:status.value,page:next})}`);if(!alive()||ticket!==serial)return;page=result.pagination.page;
      list.replaceChildren();info.textContent=`พบความคิดเห็น ${result.pagination.totalItems.toLocaleString('th-TH')} รายการ · ${result.pagination.pageSize} รายการต่อหน้า`;
      if(!result.items.length) {
        const filtered=q.value.trim()||status.value!=='pending_review';
        state(list,{title:filtered?'ไม่พบข้อมูลที่ตรงกับการค้นหา':'ยังไม่มีความคิดเห็นที่ต้องตรวจสอบ',description:filtered?'ลองเปลี่ยนคำค้นหาหรือล้างตัวกรองเพื่อค้นหาอีกครั้ง':'ความคิดเห็นที่นักศึกษายินยอมส่งตรวจจะแสดงในส่วนนี้',name:filtered?'search':'documents',actions:filtered?[button('ล้างตัวกรอง',()=>clear.click())]:[]});
      } else table(list,['ลำดับ','สถานประกอบการ','ความคิดเห็น','เหตุผล / ข้อมูลสรุป','แก้ไขล่าสุด','สถานะ','จัดการ'],result.items.map((item,index)=>{
        const detail=button(item.company_name,()=>open(item.id,detail));detail.classList.add('f05-company-name');
        const more=moreButton(`ตรวจข้อความ / ดูประวัติ ${item.company_name}`,()=>actions.open(more,async()=>[{label:'ตรวจข้อความ / ดูประวัติ',icon:'eye',run:()=>open(item.id,more)}]));
        more.setAttribute('aria-controls',actionMenuId);
        const reason=node('p',[...item.reason].slice(0,180).join('')+([...item.reason].length>180?'…':''),'f05-reason-preview');
        return [String((result.pagination.page-1)*result.pagination.pageSize+index+1),detail,ui.badge(({recommended:'แนะนำ',not_recommended:'ไม่แนะนำ',unsure:'ไม่แน่ใจ'})[item.recommendation],({recommended:'success',not_recommended:'danger',unsure:'warning'})[item.recommendation],item.recommendation==='recommended'?'circleCheck':item.recommendation==='not_recommended'?'warning':'info'),stack(reason,'เหตุผลฉบับเต็มอยู่ในรายละเอียด'),dateText(item.updated_at),ui.badge(labels[item.moderation_status],({pending_review:'warning',approved:'success',rejected:'danger'})[item.moderation_status],item.moderation_status==='approved'?'circleCheck':'clock'),more];
      }),'ความคิดเห็นที่นักศึกษายินยอมส่งตรวจ','recommendations');
      pager(pages,result,next=>load(next));message.textContent='แสดงเฉพาะความคิดเห็นที่นักศึกษายินยอมเผยแพร่';
    }catch(error){if(alive()&&ticket===serial){message.textContent='โหลดข้อมูลไม่ได้ กรุณาลองใหม่';message.setAttribute('role','alert');state(list,{title:'โหลดความคิดเห็นไม่สำเร็จ',description:'กรุณาลองโหลดข้อมูลอีกครั้ง',kind:'error',name:'warning',actions:[button('ลองโหลดอีกครั้ง',()=>load())]});onError(error);}}
    finally{if(ticket===serial){busy=false;root.setAttribute('aria-busy','false');for(const c of form.elements)c.disabled=false;}}
  }
  async function open(id,opener){dialog.open('ตรวจความคิดเห็นขอเผยแพร่',opener,()=>++detailSerial);const ticket=++detailSerial;dialog.message.textContent='กำลังโหลด...';
    try{const {item,reviews}=await request(`/recommendations/${id}`);if(!alive()||ticket!==detailSerial||!dialog.isOpen)return;
      dialog.message.textContent='';grid(dialog.body,[['บริษัท',item.company_name],['ความคิดเห็น',({recommended:'แนะนำ',not_recommended:'ไม่แนะนำ',unsure:'ไม่แน่ใจ'})[item.recommendation]],['เหตุผล',item.reason],['สถานะ',labels[item.moderation_status]],['ฉบับที่',item.version]]);
      if(!item.identity_valid)dialog.body.append(node('p','Company ID ของรอบฝึกงานเปลี่ยน ไม่สามารถอนุมัติการเผยแพร่','coop-workspace-note'));
      dialog.body.append(node('h3','ประวัติการตรวจข้อความ'));
      for(const review of reviews)dialog.body.append(node('p',`ฉบับ ${review.revision} · ${review.actor_role==='super_admin'?'ผู้ดูแลระบบ':'เจ้าหน้าที่'} · ${review.decision==='approve'?'อนุมัติ':'ไม่อนุมัติ'} · ${dateText(review.created_at)}${review.reason?` · ${review.reason}`:''}`));
      if(!reviews.length)dialog.body.append(node('p','ยังไม่มีประวัติการตรวจข้อความ'));
      dialog.footer.append(button('ปิด',()=>dialog.close()));
      if(item.moderation_status==='pending_review'&&item.identity_valid)for(const [decision,label] of [['reject','ไม่อนุมัติการเผยแพร่'],['approve','อนุมัติการเผยแพร่']]){
        const action=button(label,()=>{if(confirmation||dialog.busy)return;let changed=false;
          confirmation=showConfirmModal({title:label,message:`${label}ฉบับ ${item.version} โดยไม่แก้ไขเหตุผลของนักศึกษา`,parentModal:dialog.parent,reasonLabel:decision==='reject'?'เหตุผลด้านความเป็นส่วนตัว/ความเหมาะสมของข้อความ (จำเป็น)':'',returnFocus:action,
            onConfirm:async reason=>{dialog.busy=true;try{await request(`/recommendations/${id}/${decision}`,{method:'POST',body:{version:item.version,...(decision==='reject'?{reason}:{})}});if(!alive()||ticket!==detailSerial)return;changed=true;showToast('บันทึกผลตรวจข้อความแล้ว','success');}catch(error){if(alive())dialog.message.textContent=error.message;throw error;}finally{dialog.busy=false;}},
            onClose:()=>{confirmation=null;if(changed)queueMicrotask(async()=>{if(alive()&&ticket===detailSerial){dialog.close();await load();}});},
          });
        },decision==='approve');dialog.footer.append(action);
      }
    }catch(error){if(alive()&&ticket===detailSerial){dialog.message.textContent=error.message;onError(error);}}
  }
  form.addEventListener('submit',event=>{event.preventDefault();load(1);});status.addEventListener('change',()=>load(1));
  return {load,dispose(){disposed=true;++serial;++detailSerial;actions.close();confirmation?.();confirmation=null;root.removeAttribute('aria-busy');root.replaceChildren();}};
}
