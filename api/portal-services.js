import admin from "firebase-admin";
import crypto from "node:crypto";

const PROJECT_ID = "edunexa-35d82";
function app() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.EDUNEXA_FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("EDUNEXA_FIREBASE_SERVICE_ACCOUNT is not configured.");
  const credentials = JSON.parse(raw);
  if (credentials.project_id !== PROJECT_ID) throw new Error("Firebase project mismatch.");
  return admin.initializeApp({ credential: admin.credential.cert(credentials), projectId: PROJECT_ID });
}
const clean = (v,n=300) => typeof v === "string" ? v.trim().slice(0,n) : "";
const fail = (status,message) => { const e=new Error(message); e.status=status; throw e; };
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const nowIso = value => value && value.toDate ? value.toDate().toISOString() : "";
async function bearer(req, firebase) {
  const header=String(req.headers.authorization||"");
  if(!header.startsWith("Bearer ")) fail(401,"Sign in is required.");
  return firebase.auth().verifyIdToken(header.slice(7),true);
}
async function adminActor(req,firebase) {
  const decoded=await bearer(req,firebase), db=firebase.firestore();
  const snap=await db.doc("schools/"+decoded.uid).get();
  const school=snap.exists?snap.data():null;
  if(!school||school.ownerUid!==decoded.uid||school.status!=="approved"||
    String(school.adminEmail||"").toLowerCase()!==String(decoded.email||"").toLowerCase())
    fail(403,"Only the active school administrator can manage portal records.");
  return {uid:decoded.uid,email:decoded.email,schoolId:decoded.uid,db,role:"administrator"};
}
async function portalActor(req,firebase) {
  const decoded=await bearer(req,firebase),db=firebase.firestore();
  const account=await firebase.auth().getUser(decoded.uid);
  if(account.disabled)fail(403,"This portal account is disabled.");
  if(decoded.edunexaRole==="student"){
    const id=clean(decoded.studentRecordId,128),schoolId=clean(decoded.schoolId,128);
    const ref=db.doc("students/"+id),snap=await ref.get(),s=snap.exists?snap.data():null;
    if(!s||s.schoolId!==schoolId||s.status!=="active"||s.studentId!==decoded.studentId||
      s.studentAccess?.pinVersion!==decoded.studentPinVersion) fail(403,"Student session is no longer valid.");
    return {uid:decoded.uid,db,schoolId,role:"student",studentRecordId:id,studentId:s.studentId};
  }
  if(decoded.edunexaRole==="parent"){
    const ref=db.doc("parents/"+decoded.uid),snap=await ref.get(),p=snap.exists?snap.data():null;
    if(!p||p.status!=="active"||p.schoolId!==decoded.schoolId) fail(403,"Parent account is inactive.");
    return {uid:decoded.uid,db,schoolId:p.schoolId,role:"parent",parent:p};
  }
  fail(403,"This portal account does not have permission.");
}
async function schoolIdFromCode(db,schoolCode){
  const code=clean(schoolCode,160);
  const match=/^EDU-([A-Za-z0-9_-]{20,128})$/i.exec(code);
  if(!match)fail(400,"Enter a valid school code.");
  const direct=await db.doc("schools/"+match[1]).get();
  if(direct.exists&&direct.data().schoolCode===code&&direct.data().status==="approved")return direct.id;
  const matches=await db.collection("schools").where("schoolCode","==",code).limit(2).get();
  if(matches.size!==1||matches.docs[0].data().status!=="approved")fail(404,"School is not available. Check the school code or contact your school administrator.");
  return matches.docs[0].id;
}
async function schoolIdentity(db,schoolId){
  const snap=await db.doc("schools/"+schoolId).get(),s=snap.exists?snap.data():{};
  if(s.status!=="approved") fail(403,"School is not available.");
  return {schoolName:clean(s.schoolName,160)||"Your School",schoolCode:clean(s.schoolCode,160),
    logoUrl:clean(s.schoolLogoUrl||s.logoUrl||s.branding?.logoUrl,2048)};
}
async function resolveStudentRecord(db,schoolId,identifier){
  let ref=db.doc("students/"+identifier),snap=await ref.get();
  if(!snap.exists){
    const matches=await db.collection("students").where("studentId","==",identifier.toUpperCase()).limit(2).get();
    if(matches.size!==1)fail(404,"Student not found. Enter the Firestore record ID or the EDUNEXA Student ID.");
    ref=matches.docs[0].ref;snap=matches.docs[0];
  }
  if(snap.data().schoolId!==schoolId)fail(404,"Student not found in this school.");
  return {ref,snap,id:snap.id};
}
async function issueParentInvite(actor,body){
  const studentRecordId=clean(body.studentRecordId,128),parentEmail=clean(body.parentEmail,160).toLowerCase();
  if(!studentRecordId||!parentEmail||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parentEmail)) fail(400,"Enter a valid student record ID and parent email.");
  const resolved=await resolveStudentRecord(actor.db,actor.schoolId,studentRecordId),snap=resolved.snap;
  if(snap.data().status!=="active") fail(404,"Active student not found in this school.");
  const code=crypto.randomBytes(16).toString("hex").toUpperCase(),codeHash=hash(code);
  const inviteRef=actor.db.doc("parentInvitations/"+codeHash);
  await inviteRef.create({schoolId:actor.schoolId,studentRecordId:resolved.id,parentEmail,createdBy:actor.uid,
    status:"pending",createdAt:admin.firestore.FieldValue.serverTimestamp(),
    expiresAt:admin.firestore.Timestamp.fromMillis(Date.now()+7*24*60*60*1000)});
  await actor.db.collection("platformActivity").add({schoolId:actor.schoolId,actorUid:actor.uid,
    actorType:"administrator",action:"parent.invitation.created",targetId:studentRecordId,
    createdAt:admin.firestore.FieldValue.serverTimestamp(),source:"portal-services-api"});
  return {code,parentEmail,studentName:clean(snap.data().name,120),expiresInDays:7,
    note:"Give this one-time code privately to the parent or guardian. It can link one child account."};
}
async function registerParent(req,body,firebase){
  const decoded=await bearer(req,firebase),db=firebase.firestore();
  const email=clean(decoded.email,160).toLowerCase(),name=clean(body.parentName,120);
  const schoolCode=clean(body.schoolCode,160),code=clean(body.invitationCode,20).toUpperCase();
  if(!decoded.email||!name||!code||!schoolCode) fail(400,"Parent name, school code and invitation code are required.");
  const match=/^EDU-([A-Za-z0-9_-]{20,128})$/.exec(schoolCode);
  if(!match) fail(400,"Enter a valid school code.");
  const schoolId=await schoolIdFromCode(db,schoolCode),school=await schoolIdentity(db,schoolId);
  const inviteRef=db.doc("parentInvitations/"+hash(code));
  const inviteSnap=await inviteRef.get(),invite=inviteSnap.exists?inviteSnap.data():null;
  if(!invite||invite.schoolId!==schoolId||invite.status!=="pending"||
    invite.parentEmail!==email||!invite.expiresAt||invite.expiresAt.toMillis()<=Date.now())
    fail(403,"Invitation code is invalid, expired, already used, or belongs to another email.");
  const studentSnap=await db.doc("students/"+invite.studentRecordId).get();
  if(!studentSnap.exists||studentSnap.data().schoolId!==schoolId||studentSnap.data().status!=="active")
    fail(404,"The linked student record is no longer active.");
  await db.runTransaction(async tx=>{
    const fresh=await tx.get(inviteRef);
    if(!fresh.exists||fresh.data().status!=="pending"||fresh.data().expiresAt.toMillis()<=Date.now())
      fail(409,"This parent invitation has already been used or expired.");
    tx.update(inviteRef,{status:"used",usedBy:decoded.uid,usedAt:admin.firestore.FieldValue.serverTimestamp()});
    tx.set(db.doc("parents/"+decoded.uid),{schoolId,email,name,phone:clean(body.phone,40),
      linkedStudents:[invite.studentRecordId],status:"active",
      createdAt:admin.firestore.FieldValue.serverTimestamp(),updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  });
  await firebase.auth().setCustomUserClaims(decoded.uid,{edunexaRole:"parent",schoolId,parentName:name});
  const customToken=await firebase.auth().createCustomToken(decoded.uid,{edunexaRole:"parent",schoolId});
  await db.collection("platformActivity").add({schoolId,actorUid:decoded.uid,actorType:"parent",
    action:"parent.registered",targetId:invite.studentRecordId,
    createdAt:admin.firestore.FieldValue.serverTimestamp(),source:"portal-services-api"});
  return {customToken,school};
}
async function linkAdditionalChild(actor,body){
  if(actor.role!=="parent")fail(403,"Parent access is required.");
  const code=clean(body.invitationCode,20).toUpperCase();
  if(!code)fail(400,"Enter the invitation code supplied by the school.");
  const inviteRef=actor.db.doc("parentInvitations/"+hash(code)),inviteSnap=await inviteRef.get(),invite=inviteSnap.exists?inviteSnap.data():null;
  if(!invite||invite.schoolId!==actor.schoolId||invite.status!=="pending"||invite.parentEmail!==String(actor.parent.email||"").toLowerCase()||!invite.expiresAt||invite.expiresAt.toMillis()<=Date.now())fail(403,"Invitation code is invalid, expired, already used, or belongs to another email.");
  const student=await actor.db.doc("students/"+invite.studentRecordId).get();
  if(!student.exists||student.data().schoolId!==actor.schoolId||student.data().status!=="active")fail(404,"The linked student is not active.");
  const parentRef=actor.db.doc("parents/"+actor.uid);
  await actor.db.runTransaction(async tx=>{
    const fresh=await tx.get(inviteRef),parentSnap=await tx.get(parentRef);
    if(!fresh.exists||fresh.data().status!=="pending"||fresh.data().expiresAt.toMillis()<=Date.now()||!parentSnap.exists)fail(409,"Invitation is no longer available.");
    const linked=Array.isArray(parentSnap.data().linkedStudents)?parentSnap.data().linkedStudents:[];
    if(linked.includes(invite.studentRecordId))fail(409,"This child is already linked to your account.");
    if(linked.length>=10)fail(409,"A parent account can link up to ten children.");
    tx.update(inviteRef,{status:"used",usedBy:actor.uid,usedAt:admin.firestore.FieldValue.serverTimestamp()});
    tx.update(parentRef,{linkedStudents:admin.firestore.FieldValue.arrayUnion(invite.studentRecordId),updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  });
  return {linked:true,studentName:clean(student.data().name,120)};
}
async function inspectParentAccount(actor,body,firebase){
  const email=clean(body.parentEmail,160).toLowerCase();
  if(!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400,"Enter a valid parent email address.");
  let user;
  try{user=await firebase.auth().getUserByEmail(email);}
  catch(error){if(error.code==="auth/user-not-found")fail(404,"No EDUNEXA account was found for this email.");throw error;}
  const claims=user.customClaims||{},role=clean(claims.edunexaRole,32)||"unassigned";
  const parentSnap=await actor.db.doc("parents/"+user.uid).get();
  const parent=parentSnap.exists?parentSnap.data():null;
  let status="not_parent_account",message="This email belongs to another EDUNEXA account type. It cannot be linked as a parent.";
  if(role==="parent"){
    if(claims.schoolId!==actor.schoolId||(parent&&parent.schoolId!==actor.schoolId)){
      status="different_school";message="This parent account belongs to a different school. It cannot be linked here.";
    }else if(!parent){
      status="parent_record_missing";message="The account has the Parent role for this school, but its parent record is missing. Administrator review is required.";
    }else if(parent.status!=="active"){
      status="parent_inactive";message="The parent account is not active. Reactivate it through a reviewed account-recovery process before linking.";
    }else{
      status="eligible";message="Verified parent account for this school. It can be linked to a student.";
    }
  }
  const linkedIds=Array.isArray(parent?.linkedStudents)?parent.linkedStudents:[];
  const linkedChildren=[];
  for(const id of linkedIds.slice(0,10)){
    const child=await actor.db.doc("students/"+id).get();
    if(child.exists&&child.data().schoolId===actor.schoolId)linkedChildren.push({studentRecordId:id,studentId:clean(child.data().studentId,80),name:clean(child.data().name,120),className:clean(child.data().className,80)});
  }
  return {email:user.email||email,displayName:clean(user.displayName,120),role,status,message,parentName:clean(parent?.name,120),parentStatus:clean(parent?.status,24),linkedChildren};
}

async function setParentAccountStatus(actor,body,firebase){
  const email=clean(body.parentEmail,160).toLowerCase();
  if(!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||typeof body.active!=="boolean")
    fail(400,"A valid parent email and account status are required.");
  let user;
  try{user=await firebase.auth().getUserByEmail(email);}
  catch(error){if(error.code==="auth/user-not-found")fail(404,"Parent account not found.");throw error;}
  const claims=user.customClaims||{};
  if(claims.edunexaRole!=="parent"||claims.schoolId!==actor.schoolId)
    fail(403,"Only a Parent Connect account belonging to this school can be changed.");
  const ref=actor.db.doc("parents/"+user.uid);
  if(body.active) await firebase.auth().updateUser(user.uid,{disabled:false});
  await actor.db.runTransaction(async tx=>{
    const snap=await tx.get(ref),parent=snap.exists?snap.data():null;
    if(!parent||parent.schoolId!==actor.schoolId)fail(404,"Parent record not found in this school.");
    tx.update(ref,{status:body.active?"active":"inactive",updatedAt:admin.firestore.FieldValue.serverTimestamp(),statusUpdatedAt:admin.firestore.FieldValue.serverTimestamp(),statusUpdatedBy:actor.uid});
  });
  if(!body.active) await firebase.auth().updateUser(user.uid,{disabled:true});
  await actor.db.collection("platformActivity").add({schoolId:actor.schoolId,actorUid:actor.uid,actorType:"administrator",
    action:body.active?"parent.account.reactivated":"parent.account.deactivated",targetId:user.uid,
    details:{parentEmail:email},createdAt:admin.firestore.FieldValue.serverTimestamp(),source:"portal-services-api"});
  return {saved:true,email,active:body.active};
}

async function convertUnassignedParentAccount(actor,body,firebase){
  const email=clean(body.parentEmail,160).toLowerCase();
  const identifier=clean(body.studentRecordId,128);
  if(!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!identifier)
    fail(400,"Parent email and student ID are required.");
  const student=await resolveStudentRecord(actor.db,actor.schoolId,identifier);
  const data=student.snap.data();
  if(data.status!=="active")fail(409,"Only an active student can be linked to a parent account.");
  const guardian=data.guardian&&typeof data.guardian==="object"?data.guardian:{};
  const savedGuardianEmail=clean(guardian.email||guardian.parentEmail||data.guardianEmail||data.parentEmail,160).toLowerCase();
  if(!savedGuardianEmail||savedGuardianEmail!==email)
    fail(403,"The email does not match the guardian email saved on this student record. Review the student profile before proceeding.");
  let user;
  try{user=await firebase.auth().getUserByEmail(email);}
  catch(error){if(error.code==="auth/user-not-found")fail(404,"No EDUNEXA account was found for this email.");throw error;}
  if(user.disabled)fail(403,"This account is disabled and cannot be converted.");
  const claims=user.customClaims||{};
  if(claims.edunexaRole||claims.schoolId||Object.keys(claims).length)
    fail(409,"This account already has account permissions. It cannot be converted through this workflow.");
  const parentRef=actor.db.doc("parents/"+user.uid);
  const [parentSnap,teacherSnap,staffSnap,studentAccountSnap,adminSnap,schoolSnap]=await Promise.all([
    parentRef.get(),actor.db.doc("teachers/"+user.uid).get(),actor.db.doc("staff/"+user.uid).get(),
    actor.db.doc("students/"+user.uid).get(),actor.db.doc("admins/"+user.uid).get(),actor.db.doc("schools/"+user.uid).get()
  ]);
  if(parentSnap.exists||teacherSnap.exists||staffSnap.exists||studentAccountSnap.exists||adminSnap.exists||schoolSnap.exists)
    fail(409,"This account is already connected to an EDUNEXA profile. Administrator review is required.");
  const parentName=clean(guardian.name,120)||clean(user.displayName,120)||"Parent";
  await actor.db.runTransaction(async tx=>{
    const freshParent=await tx.get(parentRef);
    if(freshParent.exists)fail(409,"A parent profile already exists for this account.");
    tx.create(parentRef,{
      schoolId:actor.schoolId,email,name:parentName,phone:clean(guardian.phone,40),
      relationship:clean(guardian.relationship,40),linkedStudents:[student.id],status:"active",
      createdBy:actor.uid,createdAt:admin.firestore.FieldValue.serverTimestamp(),
      updatedAt:admin.firestore.FieldValue.serverTimestamp()
    });
  });
  try{
    await firebase.auth().setCustomUserClaims(user.uid,{edunexaRole:"parent",schoolId:actor.schoolId,parentName});
  }catch(error){
    await parentRef.delete().catch(()=>{});
    throw error;
  }
  await actor.db.collection("platformActivity").add({
    schoolId:actor.schoolId,actorUid:actor.uid,actorType:"administrator",
    action:"parent.account.converted_and_linked",targetId:student.id,
    details:{parentEmail:email,parentUid:user.uid},createdAt:admin.firestore.FieldValue.serverTimestamp(),
    source:"portal-services-api"
  });
  return {converted:true,linked:true,parentEmail:email,parentName,studentId:data.studentId||"",studentName:clean(data.name,120)};
}

async function linkVerifiedParentAccount(actor,body,firebase){
  const email=clean(body.parentEmail,160).toLowerCase();
  const studentIdentifier=clean(body.studentRecordId,128);
  if(!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!studentIdentifier)fail(400,"Parent email and student ID are required.");
  const student=await resolveStudentRecord(actor.db,actor.schoolId,studentIdentifier);
  if(student.snap.data().status!=="active")fail(409,"Only an active student can be linked to a parent account.");
  let user;
  try{user=await firebase.auth().getUserByEmail(email);}
  catch(error){if(error.code==="auth/user-not-found")fail(404,"No EDUNEXA account was found for this email.");throw error;}
  const claims=user.customClaims||{};
  if(claims.edunexaRole!=="parent")fail(403,"This email belongs to a different EDUNEXA account type. It cannot be linked as a parent.");
  if(claims.schoolId!==actor.schoolId)fail(403,"This parent account belongs to a different school.");
  const parentRef=actor.db.doc("parents/"+user.uid);
  await actor.db.runTransaction(async tx=>{
    const parentSnap=await tx.get(parentRef);
    if(!parentSnap.exists)fail(409,"The Parent-role account has no parent record. Do not create another account; administrator review is required.");
    const parent=parentSnap.data();
    if(parent.schoolId!==actor.schoolId)fail(403,"This parent record belongs to a different school.");
    if(parent.status!=="active")fail(403,"This parent account is not active.");
    const linked=Array.isArray(parent.linkedStudents)?parent.linkedStudents:[];
    if(linked.includes(student.id))fail(409,"This parent is already linked to this student.");
    if(linked.length>=10)fail(409,"This parent account has reached the ten-child linking limit.");
    tx.update(parentRef,{linkedStudents:admin.firestore.FieldValue.arrayUnion(student.id),updatedAt:admin.firestore.FieldValue.serverTimestamp(),lastLinkedBy:actor.uid});
  });
  await actor.db.collection("platformActivity").add({schoolId:actor.schoolId,actorUid:actor.uid,actorType:"administrator",action:"parent.account.linked",targetId:student.id,details:{parentEmail:email},createdAt:admin.firestore.FieldValue.serverTimestamp(),source:"portal-services-api"});
  return {linked:true,parentEmail:email,studentId:student.snap.data().studentId||"",studentName:clean(student.snap.data().name,120)};
}

async function requestAdditionalChild(actor,body){
  const studentId=clean(body.studentId,80).toUpperCase(),dateOfBirth=clean(body.dateOfBirth,10);
  if(!/^EDU-STU-[A-F0-9]{10}$/.test(studentId)||!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth))fail(400,"Enter a valid Student ID and date of birth.");
  const parent=actor.parent,linked=Array.isArray(parent.linkedStudents)?parent.linkedStudents:[];
  if(linked.length>=10)fail(409,"Your account has reached the ten-child limit.");
  const candidates=await actor.db.collection("students").where("studentId","==",studentId).limit(10).get();
  const matches=candidates.docs.filter(d=>d.data().schoolId===actor.schoolId);
  if(matches.length!==1)fail(404,"We could not verify those details. Check them or contact your school.");
  const doc=matches[0],student=doc.data(),guardian=student.guardian&&typeof student.guardian==="object"?student.guardian:{};
  const guardianEmail=clean(guardian.email||guardian.parentEmail||student.guardianEmail||student.parentEmail,160).toLowerCase();
  if(student.status!=="active"||clean(student.dateOfBirth,10)!==dateOfBirth||!guardianEmail||guardianEmail!==String(parent.email||"").toLowerCase())
    fail(404,"We could not verify those details. Check them or contact your school.");
  if(linked.includes(doc.id))fail(409,"This child is already linked to your account.");
  const col=actor.db.collection("parentChildLinkRequests");
  const pending=await col.where("schoolId","==",actor.schoolId).limit(500).get();
  if(pending.docs.some(d=>d.data().parentUid===actor.uid&&d.data().studentRecordId===doc.id&&d.data().status==="pending"))
    fail(409,"A request for this child is already awaiting school approval.");
  const ref=col.doc();
  await ref.create({schoolId:actor.schoolId,parentUid:actor.uid,parentEmail:clean(parent.email,160),parentName:clean(parent.name,120),
    studentRecordId:doc.id,studentId,dateOfBirth,studentName:clean(student.name,120),className:clean(student.className,80),
    status:"pending",requestedAt:admin.firestore.FieldValue.serverTimestamp()});
  await actor.db.collection("platformActivity").add({schoolId:actor.schoolId,actorUid:actor.uid,actorType:"parent",
    action:"parent.child_link.requested",targetId:ref.id,createdAt:admin.firestore.FieldValue.serverTimestamp(),source:"portal-services-api"});
  return {requested:true,message:"Your request has been sent to the school administrator for review."};
}
async function listParentChildLinkRequests(actor){
  const snap=await actor.db.collection("parentChildLinkRequests").where("schoolId","==",actor.schoolId).limit(500).get();
  return {requests:snap.docs.filter(d=>d.data().status==="pending").map(d=>{const x=d.data();return{id:d.id,parentName:clean(x.parentName,120),parentEmail:clean(x.parentEmail,160),studentName:clean(x.studentName,120),studentId:clean(x.studentId,80),className:clean(x.className,80),requestedAt:nowIso(x.requestedAt)};})};
}
async function reviewParentChildLinkRequest(actor,body){
  const requestId=clean(body.requestId,128),decision=clean(body.decision,16).toLowerCase(),reason=clean(body.reason,300);
  if(!requestId||!["approve","reject"].includes(decision))fail(400,"A valid request and decision are required.");
  const requestRef=actor.db.doc("parentChildLinkRequests/"+requestId);
  await actor.db.runTransaction(async tx=>{
    const reqSnap=await tx.get(requestRef);
    if(!reqSnap.exists||reqSnap.data().schoolId!==actor.schoolId)fail(404,"Request not found.");
    const req=reqSnap.data();
    if(req.status!=="pending")fail(409,"This request has already been reviewed.");
    if(decision==="reject"){tx.update(requestRef,{status:"rejected",reviewedBy:actor.uid,reviewedAt:admin.firestore.FieldValue.serverTimestamp(),reviewReason:reason});return;}
    const parentRef=actor.db.doc("parents/"+req.parentUid),studentRef=actor.db.doc("students/"+req.studentRecordId);
    const [pSnap,sSnap]=await Promise.all([tx.get(parentRef),tx.get(studentRef)]);
    if(!pSnap.exists||!sSnap.exists)fail(409,"The parent or student record is no longer available.");
    const p=pSnap.data(),s=sSnap.data(),linked=Array.isArray(p.linkedStudents)?p.linkedStudents:[];
    const guardian=s.guardian&&typeof s.guardian==="object"?s.guardian:{};
    const guardianEmail=clean(guardian.email||guardian.parentEmail||s.guardianEmail||s.parentEmail,160).toLowerCase();
    const parentEmail=clean(p.email,160).toLowerCase();
    if(p.schoolId!==actor.schoolId||p.status!=="active"||s.schoolId!==actor.schoolId||s.status!=="active")fail(409,"The parent or student account is no longer eligible.");
    if(!req.dateOfBirth||clean(s.dateOfBirth,10)!==req.dateOfBirth||!guardianEmail||guardianEmail!==parentEmail||guardianEmail!==clean(req.parentEmail,160).toLowerCase()||clean(s.studentId,80).toUpperCase()!==clean(req.studentId,80).toUpperCase())fail(409,"The student's date of birth or guardian details have changed. Ask the parent to submit a new request.");
    if(linked.includes(req.studentRecordId))fail(409,"This child is already linked to this parent.");
    if(linked.length>=10)fail(409,"This parent account has reached the ten-child limit.");
    tx.update(parentRef,{linkedStudents:admin.firestore.FieldValue.arrayUnion(req.studentRecordId),updatedAt:admin.firestore.FieldValue.serverTimestamp(),lastLinkedBy:actor.uid});
    tx.update(requestRef,{status:"approved",reviewedBy:actor.uid,reviewedAt:admin.firestore.FieldValue.serverTimestamp()});
  });
  await actor.db.collection("platformActivity").add({schoolId:actor.schoolId,actorUid:actor.uid,actorType:"administrator",
    action:"parent.child_link.request."+decision,targetId:requestId,details:{reason},createdAt:admin.firestore.FieldValue.serverTimestamp(),source:"portal-services-api"});
  return {reviewed:true,decision};
}
async function publishResult(actor,body){
  const studentRecordId=clean(body.studentRecordId,128),session=clean(body.academicSession,20),term=clean(body.term,40);
  const subjects=Array.isArray(body.subjects)?body.subjects:[];
  if(!studentRecordId||!session||!term||!subjects.length||subjects.length>30) fail(400,"Student, academic session, term and at least one subject are required.");
  if(!/^\d{4}\/\d{4}$/.test(session)) fail(400,"Academic session must use YYYY/YYYY.");
  const resolved=await resolveStudentRecord(actor.db,actor.schoolId,studentRecordId),student=resolved.snap;
  if(student.data().status!=="active") fail(404,"Active student not found.");
  const cleanSubjects=subjects.map(row=>{
    const subject=clean(row.subject,80),ca=Number(row.ca),exam=Number(row.exam);
    if(!subject||!Number.isFinite(ca)||!Number.isFinite(exam)||ca<0||exam<0||ca>100||exam>100||ca+exam>100)
      fail(400,"Each subject needs a name and valid CA/exam scores totalling no more than 100.");
    const total=ca+exam,grade=total>=70?"A":total>=60?"B":total>=50?"C":total>=45?"D":total>=40?"E":"F";
    return {subject,ca,exam,total,grade,remark:clean(row.remark,160)};
  });
  const ref=actor.db.collection("academicResults").doc();
  await ref.create({schoolId:actor.schoolId,studentRecordId:resolved.id,studentId:student.data().studentId||"",
    studentName:student.data().name||"",className:student.data().className||"",academicSession:session,term,
    subjects:cleanSubjects,status:"published",publishedBy:actor.uid,
    createdAt:admin.firestore.FieldValue.serverTimestamp(),publishedAt:admin.firestore.FieldValue.serverTimestamp()});
  await actor.db.collection("portalNotifications").add({schoolId:actor.schoolId,studentRecordId:resolved.id,
    title:"Academic results published",message:"Your "+term+" results for "+session+" are now available in Student Connect and Parent Connect.",
    status:"sent",createdBy:actor.uid,createdAt:admin.firestore.FieldValue.serverTimestamp()});
  await actor.db.collection("platformActivity").add({schoolId:actor.schoolId,actorUid:actor.uid,
    actorType:"administrator",action:"academic.result.published",targetId:ref.id,
    createdAt:admin.firestore.FieldValue.serverTimestamp(),source:"portal-services-api"});
  return {resultId:ref.id,studentName:student.data().name,subjectCount:cleanSubjects.length,status:"published"};
}
async function createPortalNotification(actor,body){
  const studentRecordId=clean(body.studentRecordId,128),title=clean(body.title,120),message=clean(body.message,1200);
  if(!studentRecordId||!title||!message) fail(400,"Student, notification title and message are required.");
  const resolved=await resolveStudentRecord(actor.db,actor.schoolId,studentRecordId),student=resolved.snap;
  if(student.data().status!=="active") fail(404,"Active student not found.");
  const ref=actor.db.collection("portalNotifications").doc();
  await ref.create({schoolId:actor.schoolId,studentRecordId:resolved.id,title,message,status:"sent",
    createdBy:actor.uid,createdAt:admin.firestore.FieldValue.serverTimestamp()});
  return {notificationId:ref.id,status:"sent"};
}
async function studentPortalData(actor){
  const studentSnap=await actor.db.doc("students/"+actor.studentRecordId).get(),student=studentSnap.data();
  const [school,resultsSnap,noticeSnap]=await Promise.all([
    schoolIdentity(actor.db,actor.schoolId),
    actor.db.collection("academicResults").where("studentRecordId","==",actor.studentRecordId).limit(500).get(),
    actor.db.collection("portalNotifications").where("studentRecordId","==",actor.studentRecordId).limit(500).get()
  ]);
  return {school,results:resultsSnap.docs.map(d=>({id:d.id,...d.data(),createdAt:nowIso(d.data().createdAt)})).filter(x=>x.schoolId===actor.schoolId&&x.studentRecordId===actor.studentRecordId&&x.status==="published"),
    notifications:noticeSnap.docs.map(d=>({id:d.id,...d.data(),createdAt:nowIso(d.data().createdAt)})).filter(x=>x.schoolId===actor.schoolId&&x.studentRecordId===actor.studentRecordId).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),
    student:{name:student.name||"",studentId:student.studentId||"",className:student.className||""}};
}
async function parentDashboard(actor){
  const ids=Array.isArray(actor.parent.linkedStudents)?actor.parent.linkedStudents:[];
  if(!ids.length) return {school:await schoolIdentity(actor.db,actor.schoolId),parent:{name:actor.parent.name,email:actor.parent.email},children:[]};
  const children=[];
  const sessions=await actor.db.collection("attendanceSessions").where("schoolId","==",actor.schoolId).where("state","==","approved").limit(500).get();
  for(const id of ids.slice(0,10)){
    const snap=await actor.db.doc("students/"+id).get();
    if(!snap.exists||snap.data().schoolId!==actor.schoolId||snap.data().status!=="active") continue;
    const s=snap.data(),attendance=[];
    for(const doc of sessions.docs)for(const entry of (doc.data().entries||[]))if(entry.studentRecordId===id)attendance.push({
      date:doc.data().date||"",status:entry.status||"",arrivalTime:entry.arrivalTime||"",departureTime:entry.departureTime||"",
      academicSession:doc.data().academicSession||s.academicSession||""});
    attendance.sort((a,b)=>b.date.localeCompare(a.date));
    const [results,notices]=await Promise.all([
      actor.db.collection("academicResults").where("studentRecordId","==",id).limit(500).get(),
      actor.db.collection("portalNotifications").where("studentRecordId","==",id).limit(500).get()
    ]);
    children.push({student:{name:s.name||"",studentId:s.studentId||"",className:s.className||""},
      attendance:attendance.slice(0,200),results:results.docs.map(d=>({id:d.id,...d.data()})).filter(x=>x.schoolId===actor.schoolId&&x.studentRecordId===id&&x.status==="published"),
      notifications:notices.docs.map(d=>({id:d.id,...d.data(),createdAt:nowIso(d.data().createdAt)})).filter(x=>x.schoolId===actor.schoolId&&x.studentRecordId===id).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))});
  }
  return {school:await schoolIdentity(actor.db,actor.schoolId),parent:{name:actor.parent.name,email:actor.parent.email},children};
}
export default async function handler(req,res){
  res.setHeader("Cache-Control","no-store, max-age=0");res.setHeader("X-Content-Type-Options","nosniff");
  if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({ok:false,error:"Method not allowed."});}
  try{
    const body=typeof req.body==="string"?JSON.parse(req.body):req.body||{},action=clean(body.action,64),firebase=app();
    let result;
    if(action==="parent.register"||action==="parent.child.link"||action==="parent.invite.create") fail(410,"Parent accounts are created only by the school administrator during student registration. Please request your private setup link from the school.");
    if(action==="school.identity.public"){
      const db=firebase.firestore(),schoolId=await schoolIdFromCode(db,body.schoolCode);
      result=await schoolIdentity(db,schoolId);
      return res.status(200).json({ok:true,action,result});
    }
    if(["student.portal.get","parent.dashboard.get","parent.child_link.request"].includes(action)){
      const actor=await portalActor(req,firebase);
      if(action==="student.portal.get"&&actor.role!=="student")fail(403,"Student access is required.");
      if(action==="parent.dashboard.get"&&actor.role!=="parent")fail(403,"Parent access is required.");
      if(action==="parent.child_link.request"&&actor.role!=="parent")fail(403,"Parent access is required.");
      result=action==="student.portal.get"?await studentPortalData(actor):action==="parent.dashboard.get"?await parentDashboard(actor):await requestAdditionalChild(actor,body);
      return res.status(200).json({ok:true,action,result});
    }
    const actor=await adminActor(req,firebase);
    if(action==="admin.portal.verify")result={role:"administrator",school:await schoolIdentity(actor.db,actor.schoolId)};
    else if(action==="academic.result.publish")result=await publishResult(actor,body);
    else if(action==="portal.notification.create")result=await createPortalNotification(actor,body);
    else if(action==="parent.account.inspect")result=await inspectParentAccount(actor,body,firebase);
    else if(action==="parent.account.status")result=await setParentAccountStatus(actor,body,firebase);
    else if(action==="parent.account.link")result=await linkVerifiedParentAccount(actor,body,firebase);
    else if(action==="parent.account.convert")result=await convertUnassignedParentAccount(actor,body,firebase);
    else if(action==="parent.link.requests.list")result=await listParentChildLinkRequests(actor);
    else if(action==="parent.link.request.review")result=await reviewParentChildLinkRequest(actor,body);
    else fail(404,"Unknown portal service action.");
    return res.status(200).json({ok:true,action,result});
  }catch(error){
    const status=Number(error.status)||500;
    return res.status(status).json({ok:false,error:status===500?"The portal request could not be completed.":error.message});
  }
}
