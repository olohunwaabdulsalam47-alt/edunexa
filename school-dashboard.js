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
async function api(action,payload={}){if(!currentUser)throw new Error("Your session expired. Sign in again.");const token=await currentUser.getIdToken();const r=await fetch("/api/edunexa-workflows",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+token},body:JSON.stringify({action,...payload})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.ok)throw new Error(d.error||"The request failed.");return d.result;}
function esc(v){return String(v??"").replace(/[&<>"\']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","\'":"&#39;"}[c]));}
const titles={dashboard:"School Dashboard",students:"All Students",register:"Register Student",bulk:"Bulk Student Registration",attendance:"Attendance Management",classes:"Classes",teachers:"Teachers",settings:"School Settings"};
let currentRole="administrator",teacherClasses=[];
function showPage(id){if(currentRole==="teacher"&&!["dashboard","attendance","register"].includes(id))id="attendance";if(!$(id))return;document.querySelectorAll(".pages").forEach(p=>p.classList.toggle("active",p.id===id));document.querySelectorAll(".nav-link").forEach(b=>b.classList.toggle("active",b.dataset.page===id));$("pageTitle").textContent=titles[id]||"EDUNEXA";$("sidebar").classList.remove("open");if(id==="students")renderStudents();if(id==="dashboard"){renderDashboard();if(currentRole==="administrator")loadOverview().catch(e=>{$("overviewNote").textContent=e.message;});}if(id==="attendance")renderAttendance();if(id==="settings"&&currentRole==="administrator")loadSchoolSettings().catch(e=>$("preferencesStatus").textContent=e.message);window.scrollTo({top:0,behavior:"smooth"});}
document.querySelectorAll("[data-page]").forEach(b=>b.addEventListener("click",()=>showPage(b.dataset.page)));document.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",e=>{e.preventDefault();showPage(b.dataset.go);}));$("menuBtn").addEventListener("click",()=>$("sidebar").classList.toggle("open"));
$("todayDate").textContent=new Date().toLocaleDateString("en-NG",{weekday:"long",day:"numeric",month:"long",year:"numeric"});
function stats(){$("totalStudents").textContent=students.length;$("totalIds").textContent=students.filter(s=>s.studentId).length;$("totalClasses").textContent=new Set(students.map(s=>s.className).filter(Boolean)).size;}
function renderDashboard(){stats();const rows=students.slice(0,5);$("recentStudents").innerHTML=rows.length?rows.map(s=>`<tr><td>${esc(s.studentId)}</td><td>${esc(s.name)}</td><td>${esc(s.className)}</td><td>—</td></tr>`).join(""):'<tr><td colspan="4" class="empty">No students registered yet.</td></tr>';}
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
 const q=$("studentSearch").value.trim().toLowerCase();
 const classFilter=$("filterClass").value,statusFilter=$("filterStatus").value,sessionFilter=$("filterSession").value,campusFilter=$("filterCampus").value.trim().toLowerCase();
 const rows=students.filter(s=>{
  const g=s.guardian||{};
  const hay=[s.studentId,s.name,s.className,s.status,s.admissionNumber,s.academicSession,s.phone,s.address,g.name,g.phone,g.email].join(" ").toLowerCase();
  return (!q||hay.includes(q))&&(!classFilter||s.className===classFilter)&&(!statusFilter||s.status===statusFilter)&&(!sessionFilter||s.academicSession===sessionFilter)&&(!campusFilter||String(s.campusId||"").toLowerCase().includes(campusFilter));
 });
 $("studentsTable").innerHTML=rows.length?rows.map(s=>'<tr><td>'+esc(s.studentId)+'</td><td>'+esc(s.name)+'</td><td>'+esc(s.admissionNumber||"—")+'</td><td>'+esc(s.className)+'</td><td>'+esc(s.academicSession||"—")+'</td><td><span class="pill '+(["inactive","suspended","withdrawn"].includes(s.status)?"red":"")+'">'+esc(s.status)+'</span></td><td><button class="btn light small" type="button" data-manage-student="'+esc(s.id)+'">Manage</button></td></tr>').join(""):'<tr><td colspan="7" class="empty">No matching students.</td></tr>';
 $("studentDirectorySummary").textContent="Showing "+rows.length+" of "+students.length+" students"+(students.length>=1000?". Directory limit reached; contact support for larger imports.":".");
 const classes=[...new Set(students.map(s=>s.className).filter(Boolean))].sort();
 const sessions=[...new Set(students.map(s=>s.academicSession).filter(Boolean))].sort();
 const cf=$("filterClass"),sf=$("filterSession"),oldC=cf.value,oldS=sf.value;
 cf.innerHTML='<option value="">All classes</option>'+classes.map(x=>'<option>'+esc(x)+'</option>').join("");
 sf.innerHTML='<option value="">All sessions</option>'+sessions.map(x=>'<option>'+esc(x)+'</option>').join("");
 cf.value=classes.includes(oldC)?oldC:"";sf.value=sessions.includes(oldS)?oldS:"";
}
async function loadStudents(){
 const result=await api("students.list",{limit:1000});
 students=Array.isArray(result)?result:(result.students||[]);
 renderDashboard();renderStudents();
 if(currentRole==="teacher")renderAttendance();
}
["studentSearch","filterClass","filterStatus","filterSession","filterCampus"].forEach(id=>$(id).addEventListener(id==="studentSearch"?"input":"change",renderStudents));
$("attendanceClass").addEventListener("change",renderAttendance);
$("studentForm").addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget,btn=form.querySelector('button[type="submit"]');
 const payload={name:$("fullName").value.trim(),className:$("className").value.trim(),academicSession:$("academicSession").value.trim(),admissionNumber:$("admissionNumber").value.trim(),dateOfBirth:$("dateOfBirth").value,gender:$("gender").value,phone:$("studentPhone").value.trim(),address:$("studentAddress").value.trim(),guardianName:$("guardianName").value.trim(),guardianRelationship:$("guardianRelationship").value,guardianPhone:$("guardianPhone").value.trim(),guardianEmail:$("guardianEmail").value.trim(),guardianAddress:$("guardianAddress").value.trim()};
 if(!payload.name||!payload.className)return alert("Enter the student's name and class.");
 btn.disabled=true;$("studentFormStatus").textContent="Checking possible duplicates and saving the student securely…";
 try{const r=await api("students.create",payload);$("studentFormStatus").textContent="Student registered successfully. Student ID: "+r.studentId;form.reset();$("academicSession").value="2026/2027";await loadStudents();showPage("students");}
 catch(err){$("studentFormStatus").textContent=err.message;if(err.message.toLowerCase().includes("duplicate"))alert("Possible duplicate detected. Search the student directory before trying again.");}
 finally{btn.disabled=false;}
});
let selectedManagedStudent=null;
function openStudentManager(student){
 if(currentRole!=="administrator")return;
 selectedManagedStudent=student;
 $("managerTitle").textContent=student.name+" · "+student.studentId;
 $("editStudentRecordId").value=student.id;
 $("editName").value=student.name||"";$("editAdmission").value=student.admissionNumber||"";
 $("editClass").value=student.className||"";$("editSession").value=student.academicSession||"";
 $("editDob").value=student.dateOfBirth||"";$("editGender").value=student.gender||"";
 $("editPhone").value=student.phone||"";$("editAddress").value=student.address||"";
 const g=student.guardian||{};
 $("editGuardianName").value=g.name||"";$("editGuardianRelationship").value=g.relationship||"";
 $("editGuardianPhone").value=g.phone||"";$("editGuardianEmail").value=g.email||"";$("editGuardianAddress").value=g.address||"";
 $("studentManager").hidden=false;$("studentManagerStatus").textContent="";
 loadStudentFiles(student.id).catch(e=>$("studentFilesList").textContent=e.message);
 loadStudentHistory(student.id).catch(e=>$("studentHistoryList").textContent=e.message);
}
$("studentsTable").addEventListener("click",e=>{const b=e.target.closest("[data-manage-student]");if(!b)return;const s=students.find(x=>x.id===b.dataset.manageStudent);if(s)openStudentManager(s);});
$("closeStudentManager").addEventListener("click",()=>{$("studentManager").hidden=true;selectedManagedStudent=null;});
$("editStudentForm").addEventListener("submit",async e=>{
 e.preventDefault();if(!selectedManagedStudent)return;const b=e.currentTarget.querySelector('button[type="submit"]');b.disabled=true;
 try{
  await api("students.update",{studentRecordId:selectedManagedStudent.id,name:$("editName").value.trim(),admissionNumber:$("editAdmission").value.trim(),className:$("editClass").value.trim(),academicSession:$("editSession").value.trim(),dateOfBirth:$("editDob").value,gender:$("editGender").value,phone:$("editPhone").value.trim(),address:$("editAddress").value.trim(),guardian:{name:$("editGuardianName").value.trim(),relationship:$("editGuardianRelationship").value.trim(),phone:$("editGuardianPhone").value.trim(),email:$("editGuardianEmail").value.trim(),address:$("editGuardianAddress").value.trim()}});
  $("studentManagerStatus").textContent="Student profile saved.";await loadStudents();selectedManagedStudent=students.find(s=>s.id===$("editStudentRecordId").value)||selectedManagedStudent;await loadStudentHistory(selectedManagedStudent.id);
 }catch(err){$("studentManagerStatus").textContent=err.message;}finally{b.disabled=false;}
});
async function loadStudentFiles(id){
 const rows=await api("students.files.list",{studentRecordId:id});
 if(!rows.length){$("studentFilesList").textContent="No documents uploaded yet.";return;}
 const parts=[];
 for(const f of rows){let url="";try{const r=await api("students.file.downloadUrl",{studentRecordId:id,fileId:f.fileId});url=r.url;}catch(e){}
  parts.push('<div class="student-file"><strong>'+esc(f.label||f.name)+'</strong> · '+esc(f.kind)+' · '+Math.max(1,Math.round(f.size/1024))+' KB '+(url?'<a target="_blank" rel="noopener" href="'+esc(url)+'">Open file</a>':"")+'</div>');
 }
 $("studentFilesList").innerHTML=parts.join("");
}
async function loadStudentHistory(id){
 const rows=await api("students.history",{studentRecordId:id});
 $("studentHistoryList").innerHTML=rows.length?rows.map(x=>'<div class="student-history"><strong>'+esc(String(x.event||"Update").replace(/_/g," "))+'</strong><br><small>'+esc(x.createdAt||"")+'</small><br>'+esc(x.reason||"")+'</div>').join(""):"No history recorded yet.";
}
async function uploadStudentFile(kind){
 if(!selectedManagedStudent)return;
 const photo=kind==="photo",input=$(photo?"studentPhotoFile":"studentDocumentFile"),file=input.files[0];
 if(!file)return alert("Choose a file first.");
 const max=photo?5*1024*1024:10*1024*1024;
 if(file.size>max)return alert("This file exceeds the allowed size.");
 $("studentManagerStatus").textContent="Preparing secure upload…";
 try{
  const ticket=await api("students.uploadUrl",{studentRecordId:selectedManagedStudent.id,fileName:file.name,contentType:file.type,size:file.size,kind});
  const upload=await fetch(ticket.uploadUrl,{method:"PUT",headers:{"Content-Type":file.type},body:file});
  if(!upload.ok)throw new Error("The file could not be uploaded to secure storage.");
  await api("students.file.save",{studentRecordId:selectedManagedStudent.id,fileId:ticket.fileId,objectPath:ticket.objectPath,fileName:file.name,contentType:file.type,size:file.size,kind,label:photo?"Student photograph":$("studentDocumentLabel").value.trim()});
  $("studentManagerStatus").textContent="File uploaded and linked to this student.";
  input.value="";await loadStudentFiles(selectedManagedStudent.id);await loadStudents();
 }catch(err){$("studentManagerStatus").textContent=err.message;}
}
$("uploadStudentPhoto").addEventListener("click",()=>uploadStudentFile("photo"));
$("uploadStudentDocument").addEventListener("click",()=>uploadStudentFile("document"));
$("runStudentLifecycle").addEventListener("click",async()=>{
 if(!selectedManagedStudent)return;
 const transition=$("lifecycleAction").value,reason=$("lifecycleReason").value.trim();
 if(!reason)return alert("Enter a reason for this workflow.");
 if(!confirm("Confirm "+transition+" for "+selectedManagedStudent.name+"? This will update the official student record."))return;
 const b=$("runStudentLifecycle");b.disabled=true;
 try{
  await api("students.transition",{studentRecordId:selectedManagedStudent.id,transition,reason,toClass:$("lifecycleToClass").value.trim(),toCampusId:$("lifecycleToCampus").value.trim(),academicSession:$("lifecycleSession").value.trim()});
  $("studentManagerStatus").textContent="Student workflow completed.";await loadStudents();
  selectedManagedStudent=students.find(s=>s.id===$("editStudentRecordId").value)||selectedManagedStudent;await loadStudentHistory(selectedManagedStudent.id);
 }catch(err){$("studentManagerStatus").textContent=err.message;}finally{b.disabled=false;}
});
function parseCSV(text){
 const rows=[];let row=[],field="",quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i],n=text[i+1];
  if(c==='"'&&quoted&&n==='"'){field+='"';i++;}
  else if(c==='"'){quoted=!quoted;}
  else if(c===","&&!quoted){row.push(field.trim());field="";}
  else if((c==="\\n"||c==="\\r")&&!quoted){if(c==="\\r"&&n==="\\n")i++;row.push(field.trim());if(row.some(v=>v!==""))rows.push(row);row=[];field="";}
  else field+=c;
 }
 row.push(field.trim());if(row.some(v=>v!==""))rows.push(row);
 if(quoted)throw new Error("The CSV contains an unfinished quoted field.");
 if(!rows.length)return [];
 const headers=rows.shift().map(x=>x.replace(/^\\uFEFF/,"").trim());
 return rows.map(values=>Object.fromEntries(headers.map((h,i)=>[h,values[i]||""])));
}
let pendingBulkRows=[];
$("downloadTemplate").addEventListener("click",()=>{
 const headers=["name","className","academicSession","admissionNumber","dateOfBirth","gender","phone","address","guardianName","guardianRelationship","guardianPhone","guardianEmail","guardianAddress"];
 const blob=new Blob([headers.join(",")+"\\n"],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="edunexa-student-import-template.csv";a.click();URL.revokeObjectURL(url);
});
$("previewCsv").addEventListener("click",async()=>{
 const file=$("csvFile").files[0];if(!file)return alert("Choose a CSV file.");
 if(file.size>2*1024*1024)return alert("CSV file must be 2MB or smaller.");
 try{
  const rows=parseCSV(await file.text());pendingBulkRows=rows.map(r=>({name:r.name||r.fullName,className:r.className||r.class,academicSession:r.academicSession||r.session||"2026/2027",admissionNumber:r.admissionNumber||"",dateOfBirth:r.dateOfBirth||"",gender:(r.gender||"").toLowerCase(),phone:r.phone||"",address:r.address||"",guardianName:r.guardianName||"",guardianRelationship:r.guardianRelationship||"",guardianPhone:r.guardianPhone||"",guardianEmail:r.guardianEmail||"",guardianAddress:r.guardianAddress||""}));
  const invalid=pendingBulkRows.filter(x=>!x.name||!x.className||!/^\\d{4}\\/\\d{4}$/.test(x.academicSession));
  $("importPreviewPanel").classList.remove("hidden");$("importSummary").textContent=rows.length+" rows found. "+invalid.length+" invalid rows will be excluded. Maximum 50 rows per import batch.";
  $("importReviewList").innerHTML=pendingBulkRows.slice(0,50).map((x,i)=>'<div class="student-file">'+(i+1)+'. '+esc(x.name||"Missing name")+' · '+esc(x.className||"Missing class")+' · '+esc(x.admissionNumber||"No admission number")+'</div>').join("");
  $("confirmImport").disabled=invalid.length===pendingBulkRows.length||pendingBulkRows.length>50;
  $("bulkImportStatus").textContent=pendingBulkRows.length>50?"Split this CSV into batches of 50 or fewer before importing.":"Review the preview before importing.";
 }catch(err){$("bulkImportStatus").textContent=err.message;}
});
$("cancelImport").addEventListener("click",()=>{$("importPreviewPanel").classList.add("hidden");pendingBulkRows=[];});
$("confirmImport").addEventListener("click",async()=>{
 const valid=pendingBulkRows.filter(x=>x.name&&x.className&&/^\\d{4}\\/\\d{4}$/.test(x.academicSession));
 if(!valid.length||valid.length>50)return;
 const b=$("confirmImport");b.disabled=true;
 try{const r=await api("students.bulk",{students:valid});$("bulkImportStatus").textContent="Import finished: "+r.created+" created, "+r.duplicates+" possible duplicates skipped, "+r.errors+" errors. Review individual results in the report."; $("importReviewList").innerHTML=r.results.map(x=>'<div class="student-file">'+esc(x.name)+' — <strong>'+esc(x.status)+'</strong>'+(x.error?" · "+esc(x.error):"")+(x.matches?.length?" · Match: "+esc(x.matches[0].studentId||x.matches[0].name):"")+'</div>').join("");await loadStudents();}
 catch(err){$("bulkImportStatus").textContent=err.message;}finally{b.disabled=false;}
});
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