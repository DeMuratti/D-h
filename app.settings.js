/* app.settings.js — Settings panel: view/edit userPrefs (see do-store.js DEFAULT_PREFS),
 * fed into DoSchedule.plan() as part of its `prefs` argument (see app.projects.js buildSchedule()). */

const SETTINGS_INTENSITY_LABELS=['','Rest','Easy','Moderate','Hard','Max'];
const SETTINGS_INTENSITY_COLORS=['','#8A8070','#4A8A6C','#5A7EB5','#C4754A','#C44A4A'];
let settingsDraft=null; // edited copy of userPrefs, only committed on Save

function openSettingsPanel(){
  settingsDraft={...userPrefs,preferredDays:[...(userPrefs.preferredDays||[])]};
  $('prefWakingStart').value=settingsDraft.wakingHoursStart||'';
  $('prefWakingEnd').value=settingsDraft.wakingHoursEnd||'';
  $('prefRestStart').value=settingsDraft.eveningRestStart||'';
  $('prefRestEnd').value=settingsDraft.eveningRestEnd||'';
  $('prefMaxSessionsNum').textContent=settingsDraft.maxSessionsPerDay;
  renderSettingsReadinessTrack();
  renderSettingsDaysRow();
  openOverlay();$('settingsPanel').classList.add('open');
}
function closeSettingsPanel(){$('settingsPanel').classList.remove('open');closeOverlay();settingsDraft=null;}

function renderSettingsReadinessTrack(){
  const track=$('prefReadinessTrack');track.innerHTML='';
  const v=settingsDraft.lowReadinessMaxIntensity;
  $('prefReadinessVal').textContent=SETTINGS_INTENSITY_LABELS[v];
  [1,2,3,4,5].forEach(i=>{
    const pip=document.createElement('button');
    pip.className='pool-rating-pip';
    pip.style.background=i<=v?SETTINGS_INTENSITY_COLORS[v]:'';
    pip.title=SETTINGS_INTENSITY_LABELS[i];
    pip.onclick=()=>{settingsDraft.lowReadinessMaxIntensity=i;renderSettingsReadinessTrack();};
    track.appendChild(pip);
  });
}

function renderSettingsDaysRow(){
  document.querySelectorAll('#prefDaysRow [data-pref-day]').forEach(btn=>{
    const d=parseInt(btn.dataset.prefDay);
    btn.classList.toggle('active',settingsDraft.preferredDays.includes(d));
    btn.onclick=()=>{
      const i=settingsDraft.preferredDays.indexOf(d);
      if(i>=0)settingsDraft.preferredDays.splice(i,1);
      else settingsDraft.preferredDays.push(d);
      renderSettingsDaysRow();
    };
  });
}

$('prefMaxSessionsPlus').onclick=()=>{if(settingsDraft&&settingsDraft.maxSessionsPerDay<12){settingsDraft.maxSessionsPerDay++;$('prefMaxSessionsNum').textContent=settingsDraft.maxSessionsPerDay;}};
$('prefMaxSessionsMinus').onclick=()=>{if(settingsDraft&&settingsDraft.maxSessionsPerDay>1){settingsDraft.maxSessionsPerDay--;$('prefMaxSessionsNum').textContent=settingsDraft.maxSessionsPerDay;}};

function saveSettingsPanel(){
  settingsDraft.wakingHoursStart=$('prefWakingStart').value||DoStore.DEFAULT_PREFS.wakingHoursStart;
  settingsDraft.wakingHoursEnd=$('prefWakingEnd').value||DoStore.DEFAULT_PREFS.wakingHoursEnd;
  settingsDraft.eveningRestStart=$('prefRestStart').value||DoStore.DEFAULT_PREFS.eveningRestStart;
  settingsDraft.eveningRestEnd=$('prefRestEnd').value||DoStore.DEFAULT_PREFS.eveningRestEnd;
  const draft=settingsDraft;
  Store.update(()=>{userPrefs=draft;});
  closeSettingsPanel();
}
