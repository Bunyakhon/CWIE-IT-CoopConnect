import {workspaceUi} from './coopWorkspaceUi.js';
import {readWithRecovery} from '../api/readWithRecovery.js';
export function renderRecommendationSummary(root,value) {
  const {node}=workspaceUi(root.ownerDocument);root.replaceChildren();const s=value?.summary||value;
  if(s?.state!=='published'){root.append(node('p',s?.message||(value?.state==='schema_not_ready'||value?.state==='unavailable'?'ความคิดเห็นยังไม่พร้อมใช้งาน':'ยังมีความคิดเห็นไม่เพียงพอสำหรับการแสดงผล'),'coop-workspace-note'));return;}
  root.append(node('strong',`${s.recommended_percentage.toFixed(1)}% แนะนำสถานประกอบการ`));
  for(const [key,label] of [['recommended','แนะนำ'],['not_recommended','ไม่แนะนำ'],['unsure','ไม่แน่ใจ']])root.append(node('p',`${label} ${s[key+'_count']} ความคิดเห็น · ${s[key+'_percentage'].toFixed(1)}%`));
  root.append(node('p',`ทั้งหมด ${s.total_count} ความคิดเห็น จากนักศึกษาที่ไม่ซ้ำกัน ${s.distinct_student_count} คน`));
}
export function mountPublishedRecommendations({root,request,path,live=()=>true,onError=()=>{}}) {
  const {node,field,pager}=workspaceUi(root.ownerDocument),summary=node('section'),filters=node('div'),list=node('div'),pages=node('div');let serial=0;
  const choice=field(filters,'recommendation','ความคิดเห็น',[['','ทุกความคิดเห็น'],['recommended','แนะนำ'],['not_recommended','ไม่แนะนำ'],['unsure','ไม่แน่ใจ']]);
  root.append(summary,filters,list,pages);
  async function load(page=1){const ticket=++serial;choice.disabled=true;summary.replaceChildren();list.replaceChildren(node('p','กำลังโหลดความคิดเห็น...'));pages.replaceChildren();
    const url=`${path}?${new URLSearchParams({page,recommendation:choice.value})}`;
    const current=()=>ticket===serial&&root.isConnected&&live();
    try{const result=await readWithRecovery(()=>request(url),current);if(!current())return;
      renderRecommendationSummary(summary,result);list.replaceChildren();
      if(result.state==='published'){for(const item of result.items){const card=node('article');card.append(node('strong','นักศึกษาสหกิจศึกษา · ไม่เปิดเผยชื่อ'),node('p',({recommended:'แนะนำ',not_recommended:'ไม่แนะนำ',unsure:'ไม่แน่ใจ'})[item.recommendation]),node('p',item.reason));list.append(card);}pager(pages,result,next=>load(next));}
    }catch(error){if(current()){list.replaceChildren(node('p',error.message||'ยังโหลดความคิดเห็นไม่ได้'));onError(error);}}
    finally{if(ticket===serial)choice.disabled=false;}
  }
  choice.addEventListener('change',()=>load());load();return {reload:()=>load(),dispose:()=>{++serial;root.replaceChildren();}};
}
