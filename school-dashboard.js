import { initializeApp } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js";
import { getAuth,onAuthStateChanged,signOut,sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js";
import { getFirestore,doc,getDoc } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-firestore.js";
const firebaseConfig={apiKey:"AIzaSyCBER_osAqxgSuIw4CWn_CIZBCC6XurXtg",authDomain:"edunexa-35d82.firebaseapp.com",projectId:"edunexa-35d82",storageBucket:"edunexa-35d82.firebasestorage.app",messagingSenderId:"213289462930",appId:"1:213289462930:web:767ecc3b3428bd8c958a4b",measurementId:"G-C0X6G5RZJW"};
const app=initializeApp(firebaseConfig),auth=getAuth(app),db=getFirestore(app),$=id=>document.getElementById(id);
window.__edunexaDashboardStarted=true;
if(window.__edunexaDashboardWatchdog) clearTimeout(window.__edunexaDashboardWatchdog);
function withTimeout(promise,ms,message){let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),ms);})]).finally(()=>clearTimeout(timer));}

let currentUser=null,students=[],currentSessionId="";
function notice(m,error=false){const b=$("connectionNotice");b.textContent=m;b.className="notice"+(error?" error":"");}
async function api(action,payload={}){if(!currentUser)throw new Error("Your session expired. Sign in again.");const token=await currentUser.getIdToken();const r=await fetch("/api/edunexa-workflows",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({action,...payload})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.ok){const error=new Error(d.error||"The request failed.");error.details=d.details;throw error;}return d.result;}
function esc(v){return String(v??"").replace(/[&<>"\']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","\'":"&#39;"}[c]));}
const titles={dashboard:"School Dashboard",students:"All Students",register:"Register Student",bulk:"Bulk Student Registration",attendance:"Attendance Management",classes:"Classes",teachers:"Teachers",settings:"School Settings"};
let currentRole="administrator",teacherClasses=[];
function showPage(id){if(currentRole==="teacher"&&!["dashboard","attendance","register"].includes(id))id="attendance";if(!$(id))return;document.querySelectorAll(".pages").forEach(p=>p.classList.toggle("active",p.id===id));document.querySelectorAll(".nav-link").forEach(b=>b.classList.toggle("active",b.dataset.page===id));$("pageTitle").textContent=titles[id]||"EDUNEXA";$("sidebar").classList.remove("open");if(id==="students")renderStudents();if(id==="dashboard"){renderDashboard();if(currentRole==="administrator")loadOverview().catch(e=>{$("overviewNote").textContent=e.message;});}if(id==="attendance")renderAttendance();if(id==="settings"&&currentRole==="administrator")loadSchoolSettings().catch(e=>$("preferencesStatus").textContent=e.message);window.scrollTo({top:0,behavior:"smooth"});}
document.querySelectorAll("[data-page]").forEach(b=>b.addEventListener("click",()=>showPage(b.dataset.page)));document.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",e=>{e.preventDefault();showPage(b.dataset.go);}));$("menuBtn").addEventListener("click",()=>$("sidebar").classList.toggle("open"));
$("todayDate").textContent=new Date().toLocaleDateString("en-NG",{weekday:"long",day:"numeric",month:"long",year:"numeric"});
function stats(){$("totalStudents").textContent=students.length;$("totalIds").textContent=students.filter(s=>s.studentId).length;$("totalClasses").textContent=new Set(students.map(s=>s.className).filter(Boolean)).size;}
function renderDashboard(){stats();const rows=students.slice(0,5);$("recentStudents").innerHTML=rows.length?rows.map(s=>`<tr><td>${esc(s.studentId)}</td><td>${esc(s.name)}</td><td>${esc(s.className)}</td><td>${esc(s.academicSession||"—")}</td></tr>`).join(""):'<tr><td colspan="4" class="empty">No students registered yet.</td></tr>';}
function friendlyAction(value){return String(value||"School activity").replace(/[._]/g," ").replace(/\b\w/g,m=>m.toUpperCase());}
let overviewRequest=null;
function loadOverview(){
 if(currentRole!=="administrator")return Promise.resolve();
 if(overviewRequest)return overviewRequest;
 $("attendanceConnection").textContent="Checking…";
 overviewRequest=(async()=>{
  try {
   const d=await withTimeout(api("dashboard.overview"),15000,"The secure dashboard overview request timed out after 15 seconds. Please refresh and try again.");
   $("attendanceConnection").textContent="Connected";
   $("attendanceConnection").title="Secure dashboard and attendance workflow connection verified.";
   $("activeStudents").textContent=d.students.active;$("inactiveStudents").textContent=d.students.inactive;
   $("teacherCount").textContent=d.teachers.total;$("pendingAttendanceCount").textContent=d.attendanceAwaitingApproval;
   $("recentActivity").innerHTML=d.activity.length?d.activity.map(a=>'<div class="activity-item"><div class="activity-icon">•</div><div><strong>'+esc(friendlyAction(a.action))+'</strong><small>'+esc(a.actorType||"School account")+' · '+esc(a.createdAt?new Date(a.createdAt).toLocaleString("en-NG"):"Time unavailable")+'</small></div></div>').join(""):'<p class="empty">No recorded school activity yet.</p>';
   $("overviewNote").textContent=d.students.capped||d.teachers.capped?"Some dashboard counts reached the current display limit.":"Live counts are based on secure school records.";
  } catch(error) {
   $("attendanceConnection").textContent="Unavailable";
   $("attendanceConnection").title=error.message||"The secure dashboard connection could not be verified.";
   $("overviewNote").textContent=error.message||"The secure dashboard connection could not be verified.";
   throw error;
  }
 })().finally(()=>{overviewRequest=null;});
 return overviewRequest;
}
async function loadSchoolSettings(){
 const d=await api("school.preferences.get"),p=d.preferences||{};
 $("settingSchoolName").value=d.schoolName;$("settingAdminName").value=d.adminName;$("settingAdminEmail").value=d.adminEmail;$("settingAdminId").value=d.administratorId;
 $("preferenceSession").value=p.academicSession||"2026/2027";$("preferenceDateFormat").value=p.dateFormat||"DD/MM/YYYY";$("preferenceTimezone").value=p.timezone||"Africa/Lagos";
}
$("refreshOverview").addEventListener("click",()=>loadOverview().catch(e=>alert(e.message)));
$("schoolPreferencesForm").addEventListener("submit",async e=>{e.preventDefault();const b=$("saveSchoolPreferences");b.disabled=true;$("preferencesStatus").textContent="Saving preferences securely…";try{await api("school.preferences.save",{academicSession:$("preferenceSession").value.trim(),dateFormat:$("preferenceDateFormat").value,timezone:$("preferenceTimezone").value});$("preferencesStatus").textContent="Preferences saved successfully.";}catch(err){$("preferencesStatus").textContent=err.message;}finally{b.disabled=false;}});
$("sendAdminPasswordReset").addEventListener("click",async()=>{if(!currentUser||!currentUser.email)return;const out=$("accountSecurityStatus");out.textContent="Requesting a secure password reset email…";try{await sendPasswordResetEmail(auth,currentUser.email);out.textContent="Password reset email requested. Check the administrator email inbox.";}catch(err){out.textContent=err.message||"Password reset could not be requested.";}});


function renderStudents(){
 const q=$("studentSearch").value.trim().toLowerCase(),cf=$("filterClass").value,sf=$("filterStatus").value,af=$("filterSession").value,cp=$("filterCampus").value.trim().toLowerCase();
 const rows=students.filter(s=>{const g=s.guardian||{},hay=[s.studentId,s.name,s.className,s.status,s.admissionNumber,s.academicSession,s.phone,s.address,g.name,g.phone,g.email].join(" ").toLowerCase();return(!q||hay.includes(q))&&(!cf||s.className===cf)&&(!sf||s.status===sf)&&(!af||s.academicSession===af)&&(!cp||String(s.campusId||"").toLowerCase().includes(cp));});
 $("studentsTable").innerHTML=rows.length?rows.map(s=>'<tr><td>'+esc(s.studentId)+'</td><td>'+esc(s.name)+'</td><td>'+esc(s.admissionNumber||"—")+'</td><td>'+esc(s.className)+'</td><td>'+esc(s.academicSession||"—")+'</td><td><span class="pill '+(["inactive","suspended","withdrawn"].includes(s.status)?"red":"")+'">'+esc(s.status)+'</span></td><td><button class="btn light small" type="button" data-manage-student="'+esc(s.id)+'">Manage</button></td></tr>').join(""):'<tr><td colspan="7" class="empty">No matching students.</td></tr>';
 $("studentDirectorySummary").textContent="Showing "+rows.length+" of "+students.length+" students.";
 const classes=[...new Set(students.map(s=>s.className).filter(Boolean))].sort(),sessions=[...new Set(students.map(s=>s.academicSession).filter(Boolean))].sort(),oc=$("filterClass").value,os=$("filterSession").value;
 $("filterClass").innerHTML='<option value="">All classes</option>'+classes.map(x=>'<option>'+esc(x)+'</option>').join("");$("filterSession").innerHTML='<option value="">All sessions</option>'+sessions.map(x=>'<option>'+esc(x)+'</option>').join("");$("filterClass").value=classes.includes(oc)?oc:"";$("filterSession").value=sessions.includes(os)?os:"";
}
async function loadStudents(){const d=await api("students.list",{limit:1000});students=Array.isArray(d)?d:(d.students||[]);renderDashboard();renderStudents();if(currentRole==="teacher")renderAttendance();}
["studentSearch","filterClass","filterStatus","filterSession","filterCampus"].forEach(id=>$(id).addEventListener(id==="studentSearch"?"input":"change",renderStudents));$("attendanceClass").addEventListener("change",renderAttendance);
$("studentForm").addEventListener("submit",async e=>{e.preventDefault();const f=e.currentTarget,b=f.querySelector('button[type="submit"]'),p={name:$("fullName").value.trim(),className:$("className").value.trim(),academicSession:$("academicSession").value.trim(),admissionNumber:$("admissionNumber").value.trim(),dateOfBirth:$("dateOfBirth").value,gender:$("gender").value,phone:$("studentPhone").value.trim(),address:$("studentAddress").value.trim(),guardianName:$("guardianName").value.trim(),guardianRelationship:$("guardianRelationship").value,guardianPhone:$("guardianPhone").value.trim(),guardianEmail:$("guardianEmail").value.trim(),guardianAddress:$("guardianAddress").value.trim()};if(!p.name||!p.className)return alert("Enter the student's name and class.");b.disabled=true;$("studentFormStatus").textContent="Checking for duplicates and saving…";try{const r=await api("students.create",p);$("studentFormStatus").textContent="Student registered. Student ID: "+r.studentId;f.reset();await loadStudents();showPage("students");}catch(x){$("studentFormStatus").textContent=x.message;}finally{b.disabled=false;}});
let selectedManagedStudent=null;
function updateLifecycleFields(){
 const action=$("lifecycleAction").value;
 const show=(id,visible)=>{$(id).hidden=!visible;};
 show("lifecycleClassField",action==="promote"||action==="transfer");
 show("lifecycleCampusField",action==="transfer");
 show("lifecycleSchoolField",action==="transfer_out");
 show("lifecycleDateField",action==="transfer_out");
 show("lifecycleAddressField",action==="transfer_out");
 show("lifecycleSessionField",action==="promote");
 const reasonLabel=$("lifecycleReason").previousElementSibling;
 if(reasonLabel)reasonLabel.textContent=action==="graduate"?"Graduation Reason / Notes *":action==="withdraw"?"Withdrawal Reason / Notes *":action==="transfer_out"?"Transfer Reason / Notes *":"Reason / Notes *";
}
$("lifecycleAction").addEventListener("change",updateLifecycleFields);
updateLifecycleFields();
function openStudentManager(s){if(currentRole!=="administrator")return;selectedManagedStudent=s;$("managerTitle").textContent=s.name+" · "+s.studentId;$("editStudentRecordId").value=s.id;$("editName").value=s.name||"";$("editAdmission").value=s.admissionNumber||"";$("editClass").value=s.className||"";$("editSession").value=s.academicSession||"";$("editDob").value=s.dateOfBirth||"";$("editGender").value=s.gender||"";$("editPhone").value=s.phone||"";$("editAddress").value=s.address||"";const g=s.guardian||{};$("editGuardianName").value=g.name||"";$("editGuardianRelationship").value=g.relationship||"";$("editGuardianPhone").value=g.phone||"";$("editGuardianEmail").value=g.email||"";$("editGuardianAddress").value=g.address||"";$("managedStudentStatus").value=s.status||"active";$("studentManager").hidden=false;$("studentManagerStatus").textContent="";loadStudentFiles(s.id).catch(x=>$("studentFilesList").textContent=x.message);loadStudentHistory(s.id).catch(x=>$("studentHistoryList").textContent=x.message);}
$("studentsTable").addEventListener("click",e=>{const b=e.target.closest("[data-manage-student]");if(b){const s=students.find(x=>x.id===b.dataset.manageStudent);if(s)openStudentManager(s);}});$("closeStudentManager").addEventListener("click",()=>{$("studentManager").hidden=true;selectedManagedStudent=null;});
$("editStudentForm").addEventListener("submit",async e=>{e.preventDefault();if(!selectedManagedStudent)return;const b=e.currentTarget.querySelector('button[type="submit"]');b.disabled=true;try{await api("students.update",{studentRecordId:selectedManagedStudent.id,name:$("editName").value.trim(),admissionNumber:$("editAdmission").value.trim(),className:$("editClass").value.trim(),academicSession:$("editSession").value.trim(),dateOfBirth:$("editDob").value,gender:$("editGender").value,phone:$("editPhone").value.trim(),address:$("editAddress").value.trim(),guardian:{name:$("editGuardianName").value.trim(),relationship:$("editGuardianRelationship").value.trim(),phone:$("editGuardianPhone").value.trim(),email:$("editGuardianEmail").value.trim(),address:$("editGuardianAddress").value.trim()}});$("studentManagerStatus").textContent="Profile saved.";await loadStudents();selectedManagedStudent=students.find(x=>x.id===$("editStudentRecordId").value)||selectedManagedStudent;await loadStudentHistory(selectedManagedStudent.id);}catch(x){$("studentManagerStatus").textContent=x.message;}finally{b.disabled=false;}});
async function loadStudentFiles(id){const rows=await api("students.files.list",{studentRecordId:id});if(!rows.length){$("studentFilesList").textContent="No documents uploaded.";$("studentPhotoPreview").innerHTML="";return;}const out=[];let photoHtml="";for(const f of rows){let url="";try{url=(await api("students.file.downloadUrl",{studentRecordId:id,fileId:f.fileId})).url;}catch(x){}if(f.kind==="photo"&&url)photoHtml='<img src="'+esc(url)+'" alt="Student photograph" style="width:112px;height:112px;object-fit:cover;border-radius:12px;border:1px solid #d7e1d9"> <a href="'+esc(url)+'" target="_blank" rel="noopener">Open photograph</a>';out.push('<div class="student-file"><strong>'+esc(f.label||f.name)+'</strong> · '+esc(f.kind)+' · '+Math.round(f.size/1024)+' KB '+(url?'<a href="'+esc(url)+'" target="_blank" rel="noopener">Open file</a>':"")+'</div>');}$("studentFilesList").innerHTML=out.join("");$("studentPhotoPreview").innerHTML=photoHtml;}
async function loadStudentHistory(id){const rows=await api("students.history",{studentRecordId:id});$("studentHistoryList").innerHTML=rows.length?rows.map(x=>'<div class="student-history"><strong>'+esc(String(x.event||"Update").replace(/_/g," "))+'</strong><br><small>'+esc(x.createdAt||"")+'</small><br>'+esc(x.reason||"")+'</div>').join(""):"No history yet.";}
async function uploadStudentFile(kind){if(!selectedManagedStudent)return;const photo=kind==="photo",input=$(photo?"studentPhotoFile":"studentDocumentFile"),file=input.files[0];if(!file)return alert("Choose a file.");if(file.size>(photo?5:10)*1024*1024)return alert("File is too large.");$("studentManagerStatus").textContent="Preparing secure upload…";try{const t=await api("students.uploadUrl",{studentRecordId:selectedManagedStudent.id,fileName:file.name,contentType:file.type,size:file.size,kind}),up=await fetch(t.uploadUrl,{method:"PUT",headers:{"Content-Type":file.type},body:file});if(!up.ok)throw new Error("Secure file upload failed.");await api("students.file.save",{studentRecordId:selectedManagedStudent.id,fileId:t.fileId,objectPath:t.objectPath,fileName:file.name,contentType:file.type,size:file.size,kind,label:photo?"Student photograph":$("studentDocumentLabel").value.trim()});$("studentManagerStatus").textContent="File uploaded.";input.value="";await loadStudentFiles(selectedManagedStudent.id);await loadStudents();}catch(x){$("studentManagerStatus").textContent=x.message;}}
$("uploadStudentPhoto").addEventListener("click",()=>uploadStudentFile("photo"));$("uploadStudentDocument").addEventListener("click",()=>uploadStudentFile("document"));
$("saveStudentStatus").addEventListener("click",async()=>{if(!selectedManagedStudent)return;const status=$("managedStudentStatus").value,reason=$("managedStatusReason").value.trim();if(!reason)return alert("Enter a reason.");if(!confirm("Change status to "+status+"?"))return;const b=$("saveStudentStatus");b.disabled=true;try{await api("students.status",{studentRecordId:selectedManagedStudent.id,status,reason});$("studentManagerStatus").textContent="Status updated and recorded in history.";await loadStudents();selectedManagedStudent=students.find(x=>x.id===$("editStudentRecordId").value)||selectedManagedStudent;await loadStudentHistory(selectedManagedStudent.id);}catch(x){$("studentManagerStatus").textContent=x.message;}finally{b.disabled=false;}});
$("runStudentLifecycle").addEventListener("click",async()=>{if(!selectedManagedStudent)return;const transition=$("lifecycleAction").value,reason=$("lifecycleReason").value.trim();if(!reason)return alert("Enter a reason.");if(!confirm("Confirm "+transition+" for "+selectedManagedStudent.name+"?"))return;const b=$("runStudentLifecycle");b.disabled=true;try{await api("students.transition",{studentRecordId:selectedManagedStudent.id,transition,reason,toClass:$("lifecycleToClass").value.trim(),toCampusId:$("lifecycleToCampus").value.trim(),academicSession:$("lifecycleSession").value.trim(),destinationSchool:$("lifecycleDestinationSchool").value.trim(),destinationAddress:$("lifecycleDestinationAddress").value.trim(),transferDate:$("lifecycleTransferDate").value});$("studentManagerStatus").textContent="Workflow completed.";await loadStudents();selectedManagedStudent=students.find(x=>x.id===$("editStudentRecordId").value)||selectedManagedStudent;await loadStudentHistory(selectedManagedStudent.id);}catch(x){$("studentManagerStatus").textContent=x.message;}finally{b.disabled=false;}});
function parseCSV(src){const rows=[];let row=[],field="",quoted=false;for(let i=0;i<src.length;i++){const c=src[i],n=src[i+1];if(c==='"'&&quoted&&n==='"'){field+='"';i++;}else if(c==='"')quoted=!quoted;else if(c===","&&!quoted){row.push(field.trim());field="";}else if((c==="\n"||c==="\r")&&!quoted){if(c==="\r"&&n==="\n")i++;row.push(field.trim());if(row.some(v=>v!==""))rows.push(row);row=[];field="";}else field+=c;}row.push(field.trim());if(row.some(v=>v!==""))rows.push(row);if(quoted)throw new Error("CSV has an unfinished quoted field.");const heads=rows.shift()||[];return rows.map(v=>Object.fromEntries(heads.map((h,i)=>[h.replace(/^\uFEFF/,"").trim(),v[i]||""])));}
let pendingBulkRows=[];
$("downloadTemplate").addEventListener("click",()=>{const h=["name","className","academicSession","admissionNumber","dateOfBirth","gender","phone","address","guardianName","guardianRelationship","guardianPhone","guardianEmail","guardianAddress"],u=URL.createObjectURL(new Blob([h.join(",")+"\n"],{type:"text/csv"})),a=document.createElement("a");a.href=u;a.download="edunexa-student-import-template.csv";a.click();URL.revokeObjectURL(u);});
$("previewCsv").addEventListener("click",async()=>{const f=$("csvFile").files[0];if(!f)return alert("Choose a CSV file.");if(f.size>2*1024*1024)return alert("CSV must be 2MB or smaller.");try{const rows=parseCSV(await f.text());pendingBulkRows=rows.map(x=>({name:x.name||x.fullName,className:x.className||x.class,academicSession:x.academicSession||x.session||$("academicSession").value||"2026/2027",admissionNumber:x.admissionNumber||"",dateOfBirth:x.dateOfBirth||"",gender:(x.gender||"").toLowerCase(),phone:x.phone||"",address:x.address||"",guardianName:x.guardianName||"",guardianRelationship:x.guardianRelationship||"",guardianPhone:x.guardianPhone||"",guardianEmail:x.guardianEmail||"",guardianAddress:x.guardianAddress||""}));const invalid=pendingBulkRows.filter(x=>!x.name||!x.className||!/^\d{4}\/\d{4}$/.test(x.academicSession));$("importPreviewPanel").classList.remove("hidden");$("importSummary").textContent=rows.length+" rows; "+invalid.length+" invalid; maximum 50 per batch.";$("importReviewList").innerHTML=pendingBulkRows.slice(0,50).map((x,i)=>'<div class="student-file">'+(i+1)+". "+esc(x.name||"Missing name")+" · "+esc(x.className||"Missing class")+"</div>").join("");$("confirmImport").disabled=invalid.length===pendingBulkRows.length||pendingBulkRows.length>50;$("bulkImportStatus").textContent=pendingBulkRows.length>50?"Split into batches of 50 or fewer.":"Review before importing.";}catch(x){$("bulkImportStatus").textContent=x.message;}});
$("cancelImport").addEventListener("click",()=>{$("importPreviewPanel").classList.add("hidden");pendingBulkRows=[];});
$("confirmImport").addEventListener("click",async()=>{const valid=pendingBulkRows.filter(x=>x.name&&x.className&&/^\d{4}\/\d{4}$/.test(x.academicSession));if(!valid.length||valid.length>50)return;const b=$("confirmImport");b.disabled=true;try{const r=await api("students.bulk",{students:valid});$("bulkImportStatus").textContent="Import complete: "+r.created+" created, "+r.duplicates+" duplicates skipped, "+r.errors+" errors.";$("importReviewList").innerHTML=r.results.map(x=>'<div class="student-file">'+esc(x.name)+" — "+esc(x.status)+(x.error?" · "+esc(x.error):"")+"</div>").join("");await loadStudents();}catch(x){$("bulkImportStatus").textContent=x.message;}finally{b.disabled=false;}});
function renderAttendance(){const host=$("attendanceStudentRows"),select=$("attendanceClass"),active=students.filter(s=>s.status==="active"),classes=[...new Set(active.map(s=>s.className).filter(Boolean))].sort();const prior=select.value;select.innerHTML=classes.length?classes.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join(""):'<option value="">No active classes</option>';if(classes.includes(prior))select.value=prior;const selected=select.value,rows=active.filter(s=>s.className===selected);host.innerHTML=rows.length?rows.map(s=>`<div class="attendance-row"><label>${esc(s.name)}<small>${esc(s.studentId)} · ${esc(s.className)}</small></label><select data-attendance-student="${esc(s.id)}"><option value="present">Present</option><option value="absent">Absent</option><option value="late">Late</option><option value="excused">Excused</option><option value="left_early">Left Early</option></select></div>`).join(""):'<p class="empty">Register active students in a class before recording attendance.</p>';}
$("attendanceForm").addEventListener("submit",async e=>{e.preventDefault();const entries=[...document.querySelectorAll("[data-attendance-student]")].map(s=>({studentRecordId:s.dataset.attendanceStudent,status:s.value}));if(!entries.length)return alert("There are no active students.");const b=e.currentTarget.querySelector('button[type="submit"]');b.disabled=true;try{const r=await api("attendance.create",{date:$("attendanceDate").value,className:$("attendanceClass").value.trim(),subject:$("attendanceSubject").value.trim(),entries,operationId:"att_"+crypto.randomUUID()});currentSessionId=r.sessionId;$("attendanceSessionStatus").textContent="Draft saved · "+currentSessionId;$("submitAttendance").disabled=false;$("approveAttendance").disabled=true;}catch(err){alert(err.message);}finally{b.disabled=false;}});
$("submitAttendance").addEventListener("click",async()=>{if(!currentSessionId)return;try{await api("attendance.submit",{sessionId:currentSessionId});$("attendanceSessionStatus").textContent="Submitted for school administrator approval · "+currentSessionId;$("submitAttendance").disabled=true;$("approveAttendance").disabled=true;}catch(e){alert(e.message);}});
$("approveAttendance").addEventListener("click",async()=>{if(!currentSessionId||!confirm("Approve this attendance session?"))return;try{await api("attendance.approve",{sessionId:currentSessionId});$("attendanceSessionStatus").textContent="Attendance approved · "+currentSessionId;$("approveAttendance").disabled=true;}catch(e){alert(e.message);}});
$("attendanceReportForm").addEventListener("submit",async e=>{e.preventDefault();try{const r=await api("attendance.report",{from:$("reportFrom").value,to:$("reportTo").value});$("attendanceReportOutput").textContent=`Approved sessions: ${r.sessions} · Present: ${r.totals.present} · Absent: ${r.totals.absent} · Late: ${r.totals.late} · Excused: ${r.totals.excused} · Left early: ${r.totals.left_early}`;}catch(err){$("attendanceReportOutput").textContent=err.message;}});
$("logoutButton").addEventListener("click",async()=>{await signOut(auth);location.replace("./school-login.html");});
async function loadPendingAttendance(){
 const rows=await api("attendance.pending");
 $("pendingAttendanceTable").innerHTML=rows.length?rows.map(s=>"<tr><td>"+esc(s.date)+"</td><td>"+esc(s.className)+"</td><td>"+esc(s.subject||"—")+"</td><td>"+esc(s.entryCount)+"</td><td><button class=\"btn gold small\" type=\"button\" data-approve-session=\""+esc(s.sessionId)+"\">Approve</button></td></tr>").join(""):"<tr><td colspan=\"5\" class=\"empty\">No attendance sessions are awaiting approval.</td></tr>";
}
$("pendingAttendanceTable").addEventListener("click",async e=>{const btn=e.target.closest("[data-approve-session]");if(!btn)return;const id=btn.dataset.approveSession;if(!confirm("Approve this teacher-submitted attendance record?"))return;btn.disabled=true;try{await api("attendance.approve",{sessionId:id});alert("Attendance approved successfully.");await loadPendingAttendance();}catch(err){alert(err.message);btn.disabled=false;}});
$("refreshPendingAttendance").addEventListener("click",()=>loadPendingAttendance().catch(e=>alert(e.message)));
async function loadTeachers(){const rows=await api("teachers.list");$("teachersTable").innerHTML=rows.length?rows.map(t=>`<tr><td>${esc(t.teacherId)}</td><td>${esc(t.name)}</td><td>${esc(t.assignedClasses.join(", "))}</td><td><span class="pill ${t.active?"":"red"}">${t.active?"Active":"Inactive"}</span></td></tr>`).join(""):'<tr><td colspan="4" class="empty">No teachers registered yet.</td></tr>';}
$("teacherForm").addEventListener("submit",async e=>{e.preventDefault();const form=e.currentTarget,btn=form.querySelector('button[type="submit"]');const name=$("teacherName").value.trim(),assignedClasses=$("teacherClasses").value.split(",").map(x=>x.trim()).filter(Boolean),temporaryPassword=$("teacherTempPassword").value;if(!name||!assignedClasses.length||temporaryPassword.length<10)return alert("Enter the teacher name, at least one class and a password of at least 10 characters.");btn.disabled=true;try{const r=await api("teachers.create",{name,assignedClasses,temporaryPassword});alert("Teacher account created. Teacher ID: "+r.teacherId+"\\nAssigned classes: "+r.assignedClasses.join(", ")+"\\nGive the ID and temporary password to the teacher securely.");form.reset();await loadTeachers();}catch(err){alert(err.message);}finally{btn.disabled=false;}});
$("refreshTeachers").addEventListener("click",()=>loadTeachers().catch(e=>alert(e.message)));
onAuthStateChanged(auth,async user=>{
  if(!user){location.replace("./school-login.html");return;}
  currentUser=user;
  notice("Checking your secure EDUNEXA account…");
  try{
    const token=await user.getIdTokenResult(true);
    const isTeacher=token.claims.edunexaRole==="teacher";
    currentRole=isTeacher?"teacher":"administrator";
    if(isTeacher){
      teacherClasses=Array.isArray(token.claims.assignedClasses)?token.claims.assignedClasses:[];
      document.querySelector(".profile-info strong").textContent=token.claims.teacherName||user.displayName||"Teacher";
      document.querySelector(".profile-info small").textContent=token.claims.teacherId||"Authorized Teacher";
      document.querySelector(".avatar").textContent="T";
      document.querySelectorAll(".nav-link").forEach(b=>{if(!["dashboard","attendance","register"].includes(b.dataset.page))b.hidden=true;});
      document.querySelectorAll("[data-go]").forEach(b=>{if(!["attendance","register"].includes(b.dataset.go))b.hidden=true;});
      const classInput=$("className");
      if(classInput){
        const classSelect=document.createElement("select");
        classSelect.id="className";classSelect.name="className";classSelect.required=true;
        classSelect.innerHTML=teacherClasses.map(c=>'<option value="'+esc(c)+'">'+esc(c)+'</option>').join("");
        classInput.replaceWith(classSelect);
        const intro=document.querySelector("#register .page-intro p");
        if(intro)intro.textContent="Register a new student in one of your assigned classes. EDUNEXA will generate the Student ID securely.";
      }
      const registerLink=document.querySelector('[data-page="register"]');
      if(registerLink)registerLink.hidden=false;
      if($("teacherCreatePanel"))$("teacherCreatePanel").hidden=true;
      if($("attendanceEntryPanel"))$("attendanceEntryPanel").hidden=false;
      if($("attendanceApprovalPanel"))$("attendanceApprovalPanel").hidden=true;
      $("approveAttendance").hidden=true;
      notice("Teacher account verified. Loading students in your assigned classes…");
    }else{
      const s=await withTimeout(getDoc(doc(db,"schools",user.uid)),15000,"Firebase school-record check timed out. Check your connection and try signing in again.");
      const school=s.exists()?s.data():null;
      if(!school||school.ownerUid!==user.uid||school.status!=="approved"||String(school.adminEmail||"").toLowerCase()!==String(user.email||"").toLowerCase()){
        await signOut(auth);location.replace("./school-login.html");return;
      }
      document.querySelector(".profile-info strong").textContent=school.schoolName||school.adminName||"School Administrator";
      document.querySelector(".profile-info small").textContent=school.administratorId||"Verified school administrator";
      document.querySelector(".avatar").textContent="S";
      if(school.dashboardPreferences?.academicSession&&$("academicSession"))$("academicSession").value=school.dashboardPreferences.academicSession;
      if($("attendanceEntryPanel"))$("attendanceEntryPanel").hidden=true;
      if($("attendanceApprovalPanel"))$("attendanceApprovalPanel").hidden=false;
      notice("Administrator verified. Loading your school's student records…");
    }
    await withTimeout(loadStudents(),20000,"Your account is valid, but loading student records timed out. Please refresh and try again.");
    if(currentRole==="administrator"){await loadTeachers().catch(()=>{});await loadPendingAttendance().catch(e=>{$("pendingAttendanceTable").innerHTML="<tr><td colspan=\"5\" class=\"empty\">Could not load pending attendance: "+esc(e.message)+"</td></tr>";});await loadOverview().catch(e=>{$("overviewNote").textContent=e.message;});notice("CONNECTED — Administrator verified. You can review and approve teacher-submitted attendance.");}
    else {notice("CONNECTED — Teacher verified. Attendance is limited to your assigned classes.");showPage("attendance");}
  }catch(err){
    notice("Secure workspace error: "+(err&&err.message?err.message:"An unexpected verification error occurred."),true);
  }
});