import '../styles/job_capacity.css';

export function jobCapacityText(job) {
  const value = job.capacity;
  if (!value) return `รับทั้งหมด ${job.quota ?? '—'} · ยังโหลดจำนวนคงเหลือไม่ได้`;
  return `รับทั้งหมด ${value.total} · ใช้แล้ว ${value.reserved} · คงเหลือ ${value.remaining} คน${value.overbooked ? ' · คำร้องเดิมเกินจำนวนรับ' : ''}`;
}
export function jobCapacityNode(document, job) {
  const node = document.createElement('span'); node.className = 'job-capacity';
  const value = job.capacity;
  node.dataset.state = !value ? 'unknown' : value.remaining === 0 ? 'full' : value.remaining === 1 ? 'last' : 'available';
  node.setAttribute('role','group'); node.setAttribute('aria-label',jobCapacityText(job));
  const numbers=document.createElement('strong'); numbers.className='job-capacity__numbers';
  numbers.textContent=value ? `${value.remaining}/${value.total}` : `—/${job.quota ?? '—'}`;
  numbers.title='คงเหลือ / จำนวนรับทั้งหมด';
  const reserved=document.createElement('span'); reserved.className='job-capacity__reserved';
  reserved.textContent=value ? `จองแล้ว ${value.reserved} คน` : 'ยังโหลดจำนวนคงเหลือไม่ได้';
  node.append(numbers,reserved);
  if(value){
    const badge=document.createElement('span');badge.className='job-capacity__badge';
    badge.textContent=value.remaining===0 ? 'เต็มแล้ว' : value.remaining===1 ? 'เหลือ 1 ที่' : 'ยังมีที่ว่าง';
    const progress=document.createElement('progress');progress.className='job-capacity__progress';
    progress.max=value.total;progress.value=value.reserved;
    progress.setAttribute('aria-label','จำนวนที่จองแล้ว');progress.setAttribute('aria-valuetext',`จองแล้ว ${value.reserved} จาก ${value.total} คน`);
    node.append(badge,progress);
    if(value.overbooked){const note=document.createElement('span');note.className='job-capacity__note';note.textContent='คำร้องเดิมเกินจำนวนรับ';node.append(note);}
  }
  return node;
}
