/* app.today.js — "Today" screen: renders the merged day as one vertical timeline
 * (fixed commitments, project sessions, free space, rest) via DoSchedule.mergeDay().
 * Also owns the today/planner view switch. Depends on app.render.js's renderAll
 * only by being called from it, not the other way round. */

// ── VIEW SWITCH ──────────────────────────────────────────────────
function switchView(view){
  currentView=view;
  const todayEl=$('todayView'),plannerEl=$('plannerView');
  if(todayEl)todayEl.style.display=view==='today'?'':'none';
  if(plannerEl)plannerEl.style.display=view==='planner'?'':'none';
  document.querySelectorAll('.view-tab').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
}

// ── GATHER TODAY'S ITEMS ─────────────────────────────────────────
// Fixed commitments: calendar events + standalone (no-project) tasks scheduled
// today. Project sessions: tasks tied to a project scheduled today — these are
// plan()'s output, already committed into `tasks` by commitSchedule().
function buildTodayItems(ds){
  const items=[];
  calEvents.forEach(ev=>{
    if(ev.type==='event'&&ev.date===ds){
      items.push({kind:'commitment',id:ev.id,title:ev.title,start:ev.startTime||null,end:ev.endTime||null,color:ev.color||PALETTE[2]});
    }
  });
  tasks.forEach(t=>{
    if(t.done||t.scheduledDate!==ds)return;
    if(t.projectId){
      const proj=getProj(t.projectId);
      items.push({kind:'session',id:t.id,title:t.name,start:t.timeStart||null,end:t.timeEnd||null,
        color:(proj&&proj.color)||PALETTE[1],emoji:proj&&proj.emoji,projectName:proj&&proj.name});
    } else {
      items.push({kind:'commitment',id:t.id,title:t.name,start:t.timeStart||null,end:t.timeEnd||null,color:PALETTE[0]});
    }
  });
  return items;
}

// ── RENDER ───────────────────────────────────────────────────────
function segDurationMins(seg){
  const s=DoTime.toMinutes(seg.start),e=DoTime.toMinutes(seg.end);
  let d=e-s;if(d<=0)d+=1440;return d;
}
function fmtDuration(mins){
  const h=Math.floor(mins/60),m=mins%60;
  if(h&&m)return`${h}h ${m}m`;
  if(h)return`${h}h`;
  return`${m}m`;
}

function buildTodayRow(item,durationMins){
  const row=document.createElement('div');
  row.className='today-row today-row-'+item.kind;
  if(item.kind==='commitment'||item.kind==='session'){
    const timeLabel=item.start?`${fmtTime(item.start)}${item.end?` – ${fmtTime(item.end)}`:''}`:'Anytime';
    row.style.setProperty('--row-color',item.color||(item.kind==='session'?'var(--accent2)':'var(--accent)'));
    const meta=item.kind==='session'&&item.projectName?`<div class="today-row-meta">${item.emoji||'📋'} ${esc(item.projectName)}</div>`:'';
    row.innerHTML=`<div class="today-row-time">${esc(timeLabel)}</div>
      <div class="today-row-dot"></div>
      <div class="today-row-body">
        <div class="today-row-title">${esc(item.title||'Untitled')}</div>
        ${meta}
      </div>`;
  } else {
    row.innerHTML=`<div class="today-row-time">${fmtTime(item.start)}</div>
      <div class="today-row-dot"></div>
      <div class="today-row-body today-row-body-muted">
        <div class="today-row-title">${item.kind==='rest'?'😴 Rest':'Free'}</div>
        <div class="today-row-meta">${fmtDuration(durationMins)}</div>
      </div>`;
  }
  return row;
}

function renderTodayTimeline(){
  const dateEl=$('todayViewDate'),subEl=$('todayViewSub'),untimedEl=$('todayUntimed'),timelineEl=$('todayTimeline');
  if(!dateEl||!timelineEl)return;
  const ds=today();
  dateEl.textContent='Today';
  subEl.textContent=DoTime.fmtDay(ds,{weekday:'long',day:'numeric',month:'long'});

  const {segments,untimed}=DoSchedule.mergeDay(ds,buildTodayItems(ds),userPrefs||{});

  untimedEl.innerHTML='';
  if(untimed.length){
    const lbl=document.createElement('div');lbl.className='section-label';lbl.textContent='Anytime today';
    untimedEl.appendChild(lbl);
    untimed.forEach(it=>untimedEl.appendChild(buildTodayRow(it,null)));
  }

  timelineEl.innerHTML='';
  if(!segments.length){
    const emp=document.createElement('div');emp.className='day-empty';emp.textContent='Nothing today.';
    timelineEl.appendChild(emp);
    return;
  }
  segments.forEach(seg=>timelineEl.appendChild(buildTodayRow(seg,segDurationMins(seg))));
}
