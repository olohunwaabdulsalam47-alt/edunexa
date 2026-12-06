/**
 * EDUNEXA secure school workflow API.
 *
 * POST /api/edunexa-workflows
 * Authorization: Bearer <Firebase ID token>
 * JSON actions:
 *   students.list | students.create | students.update | students.status
 *   attendance.create | attendance.submit | attendance.approve
 *   attendance.correction.request | attendance.correction.review
 *   attendance.report
 *
 * This API uses server-side Firebase Admin access and enforces role, school,
 * and class-assignment checks for each supported action. It does not modify
 * Firestore Rules or migrate existing documents. OMNIADMIN remains read-only.
 */
import admin from "firebase-admin";
import { v2 as cloudinary } from "cloudinary";
import crypto from "node:crypto";
import net from "node:net";

const PROJECT_ID = "edunexa-35d82";
const PLATFORM_ADMIN_UID = "Dh3c7nXrmlVrZ9livLIgHNIGHYq2";
const PLATFORM_ADMIN_EMAIL = "olohunwaabdulsalam47@gmail.com";
const STUDENT_STATUSES = new Set(["active", "inactive", "suspended", "completed", "withdrawn", "transferred_out"]);
const ATTENDANCE_STATUSES = new Set(["present", "absent", "late", "excused", "left_early"]);

function getApp() {
  if (admin.apps.length) return admin.app();
  const raw = process.env.EDUNEXA_FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("EDUNEXA_FIREBASE_SERVICE_ACCOUNT is not configured.");
  const credentials = JSON.parse(raw);
  if (credentials.project_id !== PROJECT_ID) throw new Error("Firebase project mismatch.");
  return admin.initializeApp({
    credential: admin.credential.cert(credentials),
    projectId: PROJECT_ID
  });
}

function cleanString(value, max = 160) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function fail(status, message, details) {
  const error = new Error(message);
  error.status = status;
  if (details !== undefined) error.details = details;
  throw error;
}
function parseBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string" && req.body.length <= 50000) {
    try { return JSON.parse(req.body); } catch { fail(400, "Invalid JSON body."); }
  }
  fail(400, "A valid JSON request body is required.");
}
async function authenticate(req, app) {
  const header = String(req.headers.authorization || "");
  if (!header.startsWith("Bearer ")) fail(401, "Sign in is required.");
  const decoded = await app.auth().verifyIdToken(header.slice(7), true);
  const user = await app.auth().getUser(decoded.uid);
  if (user.disabled) fail(403, "This account is disabled.");
  const db = app.firestore();
  if (decoded.edunexaRole === "student") {
    const studentRecordId = cleanString(decoded.studentRecordId, 128);
    const schoolId = cleanString(decoded.schoolId, 128);
    if (!studentRecordId || !schoolId) fail(403, "Student session is invalid.");
    const studentSnap = await db.doc("students/" + studentRecordId).get();
    const student = studentSnap.exists ? studentSnap.data() : null;
    if (!student || student.schoolId !== schoolId || student.status !== "active" ||
        student.studentId !== decoded.studentId || !student.studentAccess || student.studentAccess.pinVersion !== decoded.studentPinVersion) fail(403, "This student session is no longer valid. Sign in again.");
    const schoolSnap = await db.doc("schools/" + schoolId).get();
    if (!schoolSnap.exists || schoolSnap.data().status !== "approved") fail(403, "This school is not currently available.");
    return { uid: decoded.uid, email: "", role: "student", platformAdmin: false,
      schoolId, studentRecordId, studentId: student.studentId,
      studentPinVersion: decoded.studentPinVersion, db };
  }
  if (decoded.edunexaRole === "teacher") {
    const teacherSnap = await db.doc("teachers/" + decoded.uid).get();
    const teacher = teacherSnap.exists ? teacherSnap.data() : null;
    if (!teacher || teacher.active !== true || teacher.schoolId !== decoded.schoolId ||
        !Array.isArray(teacher.assignedClasses) || !teacher.assignedClasses.length) {
      fail(403, "This teacher account is inactive or has no assigned classes.");
    }
    return { uid: decoded.uid, email: user.email || "", teacherId: teacher.teacherId,
      teacherName: teacher.name || "", role: "teacher", platformAdmin: false,
      schoolId: teacher.schoolId, assignedClasses: teacher.assignedClasses, db };
  }


  if (decoded.edunexaRole === "staff") {
    const staffSnap = await db.doc("staff/" + decoded.uid).get();
    const staff = staffSnap.exists ? staffSnap.data() : null;
    if (!staff || staff.active !== true || staff.schoolId !== decoded.schoolId || !staff.staffId) fail(403, "This staff account is inactive or its school assignment is invalid.");
    return { uid: decoded.uid, email: user.email || "", staffId: staff.staffId, staffName: staff.name || "", role: "staff", platformAdmin: false, schoolId: staff.schoolId, assignedClasses: Array.isArray(staff.assignedClasses) ? staff.assignedClasses : [], assignedSubjects: Array.isArray(staff.assignedSubjects) ? staff.assignedSubjects : [], db };
  }

  if (decoded.uid === PLATFORM_ADMIN_UID && String(decoded.email || "").toLowerCase() === PLATFORM_ADMIN_EMAIL) {
    const snap = await db.doc("admins/" + PLATFORM_ADMIN_UID).get();
    const record = snap.exists ? snap.data() : null;
    if (!record || record.role !== "super_admin" || record.active !== true) fail(403, "Platform administrator access is inactive.");
    return { uid: decoded.uid, email: PLATFORM_ADMIN_EMAIL, role: "platform_admin", platformAdmin: true, db };
  }

  const schoolSnap = await db.doc("schools/" + decoded.uid).get();
  const school = schoolSnap.exists ? schoolSnap.data() : null;
  if (!school || school.ownerUid !== decoded.uid ||
      String(school.adminEmail || "").toLowerCase() !== String(decoded.email || "").toLowerCase() ||
      school.status !== "approved") {
    fail(403, "This account is not an active school administrator.");
  }
  return { uid: decoded.uid, email: decoded.email, role: "administrator", platformAdmin: false, schoolId: decoded.uid, db };
}
async function resolveSchool(actor, requestedSchoolId) {
  const schoolId = actor.platformAdmin ? cleanString(requestedSchoolId, 128) : actor.schoolId;
  if (!schoolId) fail(400, "A school ID is required.");
  const snap = await actor.db.doc("schools/" + schoolId).get();
  if (!snap.exists) fail(404, "School record not found.");
  if (!actor.platformAdmin && schoolId !== actor.schoolId) fail(403, "Cross-school access is not allowed.");
  return { schoolId, school: snap.data() };
}
async function audit(actor, schoolId, action, targetId, outcome = "success") {
  await actor.db.collection("platformActivity").add({
    actorUid: actor.uid,
    actorEmail: actor.email || "",
    actorType: actor.platformAdmin ? "platform_super_admin" : (actor.role || "school_administrator"),
    schoolId,
    action,
    targetId: targetId || "",
    outcome,
    source: "edunexa-workflows-api",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
}
function makeStudentId() {
  return "EDU-STU-" + crypto.randomBytes(5).toString("hex").toUpperCase();
}
function requireText(value, label, max = 120) {
  const result = cleanString(value, max);
  if (!result) fail(400, label + " is required.");
  return result;
}
async function listStudents(actor, schoolId, body) {
  const limit = Math.min(Math.max(Number(body.limit)||1000,1),1000);
  const snap = await actor.db.collection("students").where("schoolId","==",schoolId).limit(limit).get();
  let rows = await Promise.all(snap.docs.map(async doc => {
    const d=doc.data();
    return { id:doc.id, studentId:d.studentId||"", name:d.name||"", className:d.className||"",
      status:d.status||"active", gender:d.gender||"", campusId:d.campusId||"",
      admissionNumber:d.admissionNumber||"", dateOfBirth:d.dateOfBirth||"",
      academicSession:d.academicSession||"", phone:d.phone||"", address:d.address||"",
      guardian:d.guardian||{}, photoUrl:d.photoPath?profilePhotoUrl(d.photoPath):"",
      createdAt:d.createdAt?.toDate?.().toISOString?.()||"" };
  }));
  rows=rows.filter(student=>!["teacher","staff"].includes(actor.role)||actor.assignedClasses.includes(student.className));
  const q=normalizeKey(body.search);
  if(q) rows=rows.filter(x=>[x.studentId,x.name,x.className,x.status,x.admissionNumber,x.academicSession,x.phone,x.guardian.name,x.guardian.phone].some(v=>normalizeKey(v).includes(q)));
  for(const key of ["className","status","academicSession","campusId"]) {
    const value=cleanString(body[key],100);
    if(value) rows=rows.filter(x=>normalizeKey(x[key])===normalizeKey(value));
  }
  return { students:rows, total:rows.length, capped:snap.size===limit };
}
async function listTeachers(actor, schoolId) {
  const snap = await actor.db.collection("teachers").where("schoolId", "==", schoolId).limit(300).get();
  return snap.docs.map(d => { const t=d.data(); return { id:d.id, teacherId:t.teacherId||"", name:t.name||"",
    photoUrl:t.profilePhotoPath?profilePhotoUrl(t.profilePhotoPath):"",
    assignedClasses:Array.isArray(t.assignedClasses)?t.assignedClasses:[], assignedSubjects:Array.isArray(t.assignedSubjects)?t.assignedSubjects:[], phone:t.phone||"",address:t.address||"",qualification:t.qualification||"",employmentDate:t.employmentDate||"",employmentType:t.employmentType||"Full-time",duties:t.duties||"", active:t.active===true }; });
}
async function createTeacher(actor, schoolId, body, app) {
  if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can create teacher accounts.");
  const name = requireText(body.name, "Teacher name");
  const password = requireText(body.temporaryPassword, "Temporary password", 128);
  if (password.length < 10) fail(400, "Temporary password must contain at least 10 characters.");
  const assignedClasses = [...new Set((Array.isArray(body.assignedClasses)?body.assignedClasses:[])
    .map(v=>cleanString(v,80)).filter(Boolean))];
  const assignedSubjects = [...new Set((Array.isArray(body.assignedSubjects)?body.assignedSubjects:[]).map(v=>cleanString(v,80)).filter(Boolean))].slice(0,50);
  if (!assignedClasses.length || assignedClasses.length > 30) fail(400, "Assign at least one valid class.");
  const existingClasses = await actor.db.collection("students").where("schoolId","==",schoolId).limit(500).get();
  const knownClasses = new Set(existingClasses.docs.map(d=>cleanString(d.data().className,80)).filter(Boolean));
  if (assignedClasses.some(c=>!knownClasses.has(c))) fail(400, "Every assigned class must already contain at least one registered student.");
  const teacherId = "TCH-" + crypto.randomBytes(4).toString("hex").toUpperCase();
  const email = teacherId.toLowerCase() + "@teachers.edunexa.invalid";
  let user;
  try { user = await app.auth().createUser({ email, password, displayName:name, disabled:false }); }
  catch (e) { fail(409, "Teacher account could not be created. Check the password and try again."); }
  try {
    await app.auth().setCustomUserClaims(user.uid, { edunexaRole:"teacher", schoolId, teacherId, teacherName:name, assignedClasses });
    await actor.db.doc("teachers/" + user.uid).create({
      schoolId, teacherId, name, assignedClasses, assignedSubjects, employmentDate:validateDate(body.employmentDate,"Employment date"), employmentType:cleanString(body.employmentType,40)||"Full-time", duties:cleanString(body.duties,1000), active:true, authUid:user.uid,
      createdBy:actor.uid, createdAt:admin.firestore.FieldValue.serverTimestamp(),
      updatedAt:admin.firestore.FieldValue.serverTimestamp()
    });
  } catch(e) {
    await app.auth().deleteUser(user.uid).catch(()=>{});
    throw e;
  }
  await audit(actor, schoolId, "teacher.created", user.uid);
  return { teacherId, name, assignedClasses, temporaryPasswordProvided:true };
}

function normalizeKey(value) {
  return cleanString(value, 120).toLocaleLowerCase("en").replace(/\s+/g, " ");
}
function validateDate(value, label) {
  const v = cleanString(value, 10);
  if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))) fail(400, label + " must use YYYY-MM-DD.");
  return v;
}
async function findStudentDuplicates(actor, schoolId, candidate, excludeId = "") {
  const snap = await actor.db.collection("students").where("schoolId", "==", schoolId).limit(1000).get();
  const admission = normalizeKey(candidate.admissionNumber);
  const name = normalizeKey(candidate.name);
  const dob = cleanString(candidate.dateOfBirth, 10);
  const matches = [];
  for (const doc of snap.docs) {
    if (doc.id === excludeId) continue;
    const d = doc.data();
    const sameAdmission = admission && normalizeKey(d.admissionNumber) === admission;
    const sameNameDob = name && dob && normalizeKey(d.name) === name && cleanString(d.dateOfBirth, 10) === dob;
    if (sameAdmission || sameNameDob) matches.push({
      id: doc.id, studentId: d.studentId || "", name: d.name || "",
      admissionNumber: d.admissionNumber || "", className: d.className || "",
      match: sameAdmission ? "admission_number" : "name_and_date_of_birth"
    });
  }
  return matches.slice(0, 10);
}
async function writeStudentHistory(actor, schoolId, studentRecordId, event, before, after, reason = "") {
  await actor.db.collection("studentHistory").add({
    schoolId, studentRecordId, event, reason: cleanString(reason, 500),
    before: before || {}, after: after || {}, actorUid: actor.uid,
    actorRole: actor.role || "platform_admin",
    createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
}
async function listStudentHistory(actor, schoolId, body) {
  const id = requireText(body.studentRecordId, "Student record ID", 128);
  const student = await actor.db.doc("students/" + id).get();
  if (!student.exists || student.data().schoolId !== schoolId) fail(404, "Student not found in this school.");
  if (["teacher","staff"].includes(actor.role) && !actor.assignedClasses.includes(student.data().className)) fail(403, "You are not assigned to this student's class.");
  const snap = await actor.db.collection("studentHistory").where("schoolId", "==", schoolId).limit(500).get();
  return snap.docs.map(d => ({ id:d.id, ...d.data(), createdAt:d.data().createdAt?.toDate?.().toISOString?.() || "" }))
    .filter(x => x.studentRecordId === id).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0,100);
}
async function createBulkStudents(actor, schoolId, body) {
  if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can bulk-register students.");
  if (!Array.isArray(body.students) || body.students.length < 1 || body.students.length > 50) fail(400, "Import between 1 and 50 students per batch.");
  const results = [];
  for (const item of body.students) {
    try {
      const duplicateMatches = await findStudentDuplicates(actor, schoolId, item);
      if (duplicateMatches.length) {
        results.push({ name: cleanString(item.name,100), status:"duplicate", matches:duplicateMatches });
        continue;
      }
      const created = await createStudent(actor, schoolId, item, { skipDuplicateCheck:true });
      results.push({ name: cleanString(item.name,100), status:"created", ...created });
    } catch (e) {
      results.push({ name: cleanString(item?.name,100), status:"error", error:e.status ? e.message : "Could not register this row." });
    }
  }
  await audit(actor, schoolId, "students.bulk_registration", "", "success");
  return { total: results.length, created: results.filter(x=>x.status==="created").length,
    duplicates: results.filter(x=>x.status==="duplicate").length, errors: results.filter(x=>x.status==="error").length, results };
}
async function transitionStudent(actor, schoolId, body) {
  if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can complete student lifecycle workflows.");
  const id = requireText(body.studentRecordId, "Student record ID", 128);
  const action = cleanString(body.transition, 24).toLowerCase();
  if (!["promote","transfer","transfer_out","graduate","withdraw"].includes(action)) fail(400, "Unsupported student workflow.");
  const ref = actor.db.doc("students/" + id);
  const snap = await ref.get();
  if (!snap.exists || snap.data().schoolId !== schoolId) fail(404, "Student not found in this school.");
  const before = snap.data();
  const reason = requireText(body.reason, "Reason", 500);
  const updates = { updatedAt:admin.firestore.FieldValue.serverTimestamp(), updatedBy:actor.uid };
  if (action === "promote") {
    updates.className = requireText(body.toClass, "Destination class", 80);
    if (body.academicSession) {
      const session = requireText(body.academicSession, "Academic session", 20);
      if (!/^\d{4}\/\d{4}$/.test(session)) fail(400, "Academic session must use YYYY/YYYY.");
      updates.academicSession = session;
    }
  } else if (action === "transfer") {
    const campus = cleanString(body.toCampusId, 128);
    const className = cleanString(body.toClass, 80);
    if (!campus && !className) fail(400, "Enter a destination campus or class.");
    if (campus) updates.campusId = campus;
    if (className) updates.className = className;
    updates.lastTransferAt = admin.firestore.FieldValue.serverTimestamp();
  } else if (action === "transfer_out") {
    const destinationSchool = requireText(body.destinationSchool, "Destination school", 160);
    const transferDate = validateDate(body.transferDate, "Transfer date") || new Date().toISOString().slice(0,10);
    updates.status = "transferred_out";
    updates.transferOut = { destinationSchool, destinationAddress:cleanString(body.destinationAddress,300), transferDate };
    updates.transferOutAt = admin.firestore.FieldValue.serverTimestamp();
  } else if (action === "graduate") {
    updates.status = "completed";
    updates.graduatedAt = admin.firestore.FieldValue.serverTimestamp();
  } else {
    updates.status = "withdrawn";
    updates.withdrawnAt = admin.firestore.FieldValue.serverTimestamp();
  }
  await ref.update(updates);
  const after = { ...before, ...Object.fromEntries(Object.entries(updates).filter(([k])=>!k.endsWith("At"))) };
  await writeStudentHistory(actor, schoolId, id, action, {
    className:before.className||"", academicSession:before.academicSession||"", campusId:before.campusId||"", status:before.status||"active"
  }, {
    className:after.className||"", academicSession:after.academicSession||"", campusId:after.campusId||"", status:after.status||"active"
  }, reason);
  await audit(actor, schoolId, "student." + action, id);
  return { id, transition:action, className:after.className, status:after.status||"active" };
}
function configureCloudinary() {
  const cloudName = cleanString(process.env.CLOUDINARY_CLOUD_NAME, 120);
  const apiKey = cleanString(process.env.CLOUDINARY_API_KEY, 120);
  const apiSecret = cleanString(process.env.CLOUDINARY_API_SECRET, 180);
  if (!cloudName || !apiKey || !apiSecret) fail(503, "Cloudinary storage is not configured. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in Vercel.");
  cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret, secure: true });
  return { cloudName, apiKey, apiSecret };
}
async function issueStudentUploadUrl(actor, schoolId, body) {
  if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can upload student files.");
  const id = requireText(body.studentRecordId, "Student record ID", 128);
  const snap = await actor.db.doc("students/" + id).get();
  if (!snap.exists || snap.data().schoolId !== schoolId) fail(404, "Student not found in this school.");
  const name = requireText(body.fileName, "File name", 180).replace(/[^a-zA-Z0-9._-]/g, "_");
  const contentType = cleanString(body.contentType, 100).toLowerCase();
  const kind = cleanString(body.kind, 20).toLowerCase();
  const isPhoto = kind === "photo" && ["image/jpeg","image/png","image/webp"].includes(contentType);
  const isDocument = kind === "document" && ["application/pdf","image/jpeg","image/png","application/vnd.openxmlformats-officedocument.wordprocessingml.document","application/msword"].includes(contentType);
  if (!isPhoto && !isDocument) fail(400, "Unsupported student file type.");
  const maxBytes = isPhoto ? 5*1024*1024 : 10*1024*1024;
  const size = Number(body.size);
  if (!Number.isFinite(size) || size < 1 || size > maxBytes) fail(400, "File size exceeds the allowed limit.");
  const { cloudName, apiKey, apiSecret } = configureCloudinary();
  const fileId = crypto.randomUUID();
  const resourceType = isPhoto ? "image" : "raw";
  const extension = name.includes(".") ? name.split(".").pop().toLowerCase().replace(/[^a-z0-9]/g,"") : "";
  const publicIdBase = "edunexa/schools/" + schoolId + "/students/" + id + "/" + (isPhoto ? "photos/" : "documents/") + fileId;
  const publicId = isPhoto || !extension ? publicIdBase : publicIdBase + "." + extension;
  const timestamp = Math.floor(Date.now()/1000);
  const signedParams = { public_id: publicId, timestamp, type: "authenticated" };
  const signature = cloudinary.utils.api_sign_request(signedParams, apiSecret);
  return { cloudName, apiKey, timestamp, signature, publicId, resourceType, deliveryType:"authenticated", fileId, maxBytes };
}
async function saveStudentFile(actor, schoolId, body) {
  if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can manage student files.");
  const id = requireText(body.studentRecordId, "Student record ID", 128);
  const studentRef = actor.db.doc("students/" + id);
  const studentSnap = await studentRef.get();
  if (!studentSnap.exists || studentSnap.data().schoolId !== schoolId) fail(404, "Student not found in this school.");
  const publicId = requireText(body.publicId, "Uploaded file ID", 500);
  const kind = cleanString(body.kind,20).toLowerCase();
  if (!["photo","document"].includes(kind)) fail(400, "Invalid student file category.");
  const expectedPrefix = "edunexa/schools/" + schoolId + "/students/" + id + "/" + (kind === "photo" ? "photos/" : "documents/");
  if (!publicId.startsWith(expectedPrefix)) fail(403, "Uploaded file does not belong to this student.");
  const resourceType = kind === "photo" ? "image" : "raw";
  if (cleanString(body.resourceType,20) !== resourceType || cleanString(body.deliveryType,20) !== "authenticated") fail(400, "Invalid secure file settings.");
  const file = {
    fileId:requireText(body.fileId,"File ID",80), name:requireText(body.fileName,"File name",180),
    contentType:requireText(body.contentType,"File type",100), size:Number(body.size),
    publicId, resourceType, deliveryType:"authenticated", format:cleanString(body.format,20),
    kind, label:cleanString(body.label,80), uploadedBy:actor.uid,
    uploadedAt:admin.firestore.FieldValue.serverTimestamp()
  };
  if (!Number.isFinite(file.size) || file.size < 1 || file.size > (kind==="photo"?5:10)*1024*1024) fail(400, "Invalid file size.");
  const fileRef = studentRef.collection("files").doc(file.fileId);
  await fileRef.create(file);
  if (kind === "photo") await studentRef.update({ photoPath:publicId, photoUpdatedAt:admin.firestore.FieldValue.serverTimestamp() });
  await audit(actor, schoolId, "student.file_uploaded", id);
  return { fileId:file.fileId, kind, name:file.name, saved:true };
}
async function studentFileDownloadUrl(actor, schoolId, body) {
  const id=requireText(body.studentRecordId,"Student record ID",128);
  const fileId=requireText(body.fileId,"File ID",80);
  const studentRef=actor.db.doc("students/"+id), snap=await studentRef.get();
  if(!snap.exists||snap.data().schoolId!==schoolId) fail(404,"Student not found in this school.");
  if(["teacher","staff"].includes(actor.role)&&!actor.assignedClasses.includes(snap.data().className)) fail(403,"You are not assigned to this student's class.");
  const fileSnap=await studentRef.collection("files").doc(fileId).get();
  if(!fileSnap.exists) fail(404,"Student file not found.");
  const data=fileSnap.data();
  const { apiSecret } = configureCloudinary();
  const url = cloudinary.utils.private_download_url(data.publicId, data.format || undefined, {
    resource_type:data.resourceType || (data.kind === "photo" ? "image" : "raw"),
    type:"authenticated",
    expires_at:Math.floor(Date.now()/1000)+300
  });
  return {url,expiresInSeconds:300,name:data.name||""};
}
async function listStudentFiles(actor, schoolId, body) {
  const id = requireText(body.studentRecordId, "Student record ID", 128);
  const ref = actor.db.doc("students/" + id);
  const snap = await ref.get();
  if (!snap.exists || snap.data().schoolId !== schoolId) fail(404, "Student not found in this school.");
  if (["teacher","staff"].includes(actor.role) && !actor.assignedClasses.includes(snap.data().className)) fail(403, "You are not assigned to this student's class.");
  const files = await ref.collection("files").limit(100).get();
  return files.docs.map(d=>{const x=d.data();return {fileId:d.id,name:x.name||"",kind:x.kind||"document",contentType:x.contentType||"",size:x.size||0,label:x.label||"",objectPath:x.objectPath||"",uploadedAt:x.uploadedAt?.toDate?.().toISOString?.()||""};});
}
async function provisionParentAccount(actor, schoolId, studentRecordId, guardian) {
  const email = cleanString(guardian.email,120).toLowerCase();
  const name = cleanString(guardian.name,100);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name) {
    return { status:"not_created", message:"A valid parent name and email are required." };
  }
  const auth = admin.auth();
  const parentCollection = actor.db.collection("parents");
  let user, isNew = false;
  try {
    user = await auth.getUserByEmail(email);
  } catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
    user = await auth.createUser({
      email, emailVerified:false,
      password:crypto.randomBytes(36).toString("base64url"),
      displayName:name, disabled:false
    });
    isNew = true;
  }
  const parentRef = parentCollection.doc(user.uid);
  const existing = await parentRef.get();
  if (!isNew) {
    if (user.disabled || !existing.exists || existing.data().schoolId !== schoolId ||
        existing.data().status !== "active" ||
        user.customClaims?.edunexaRole !== "parent") {
      return { status:"needs_review", message:"This email already belongs to another, inactive or unverified EDUNEXA account. Ask the administrator to review it before linking." };
    }
    const linkOutcome = await actor.db.runTransaction(async tx => {
      const fresh = await tx.get(parentRef);
      if (!fresh.exists || fresh.data().schoolId !== schoolId || fresh.data().status !== "active") {
        return "needs_review";
      }
      const linkedStudents = Array.isArray(fresh.data().linkedStudents) ? fresh.data().linkedStudents : [];
      if (linkedStudents.includes(studentRecordId)) return "already_linked";
      if (linkedStudents.length >= 10) return "needs_review";
      tx.update(parentRef, {
        linkedStudents:admin.firestore.FieldValue.arrayUnion(studentRecordId),
        updatedAt:admin.firestore.FieldValue.serverTimestamp(),
        lastLinkedBy:actor.uid
      });
      return "linked";
    });
    if (linkOutcome === "already_linked") {
      return { status:"already_linked", email, message:"This parent account is already linked to the student." };
    }
    if (linkOutcome !== "linked") {
      return { status:"needs_review", email, message:"This parent account changed or has reached the ten-child limit. Ask the administrator to review it." };
    }
    await audit(actor,schoolId,"parent.account.linked",studentRecordId);
    return { status:"linked_existing", email, message:"This parent's existing account has been linked to the student." };
  }
  try {
    await auth.setCustomUserClaims(user.uid,{edunexaRole:"parent",schoolId,parentName:name});
    await parentRef.create({
      schoolId,email,name,phone:cleanString(guardian.phone,30),
      relationship:cleanString(guardian.relationship,40),
      linkedStudents:[studentRecordId],status:"active",
      createdAt:admin.firestore.FieldValue.serverTimestamp(),
      updatedAt:admin.firestore.FieldValue.serverTimestamp(),
      createdBy:actor.uid
    });
  } catch (error) {
    await auth.deleteUser(user.uid).catch(()=>{});
    throw error;
  }
  let setupLink = "";
  try {
    setupLink = await auth.generatePasswordResetLink(email,{
      url:"https://edunexa-zeta-ten.vercel.app/parent-portal.html",
      handleCodeInApp:false
    });
  } catch (error) {
    await parentRef.update({setupLinkPending:true});
    return { status:"created_link_pending", email, message:"Parent account created and linked, but the password setup link could not be generated. Use Firebase password reset for this email." };
  }
  await audit(actor,schoolId,"parent.account.created",studentRecordId);
  return { status:"created",email,setupLink,message:"Parent account created and linked. Share the private setup link with the parent." };
}
async function createStudent(actor, schoolId, body, options = {}) {
  if (actor.role !== "administrator" && actor.role !== "teacher" && !actor.platformAdmin) fail(403, "Only the school administrator or an authorized teacher can register students.");
  const name = requireText(body.name || body.fullName, "Student name");
  const className = requireText(body.className, "Class", 80);
  if (actor.role === "teacher" && !actor.assignedClasses.includes(className)) fail(403, "You can register students only in your assigned classes.");
  const gender = cleanString(body.gender, 24).toLowerCase();
  if (gender && !["male","female","other","prefer_not_to_say"].includes(gender)) fail(400, "Invalid gender value.");
  const admissionNumber = cleanString(body.admissionNumber, 50);
  const dateOfBirth = validateDate(body.dateOfBirth, "Date of birth");
  const academicSession = requireText(body.academicSession || body.session || "2026/2027", "Academic session", 20);
  if (!/^\d{4}\/\d{4}$/.test(academicSession)) fail(400, "Academic session must use YYYY/YYYY.");
  const guardian = {
    name:cleanString(body.guardianName,100), relationship:cleanString(body.guardianRelationship,40),
    phone:cleanString(body.guardianPhone,30), email:cleanString(body.guardianEmail,120),
    address:cleanString(body.guardianAddress,300)
  };
  const phone = cleanString(body.phone,30), address = cleanString(body.address,300);
  if (!options.skipDuplicateCheck) {
    const duplicates = await findStudentDuplicates(actor, schoolId, { name, admissionNumber, dateOfBirth });
    if (duplicates.length) fail(409, "Possible duplicate student found. Review the matching record before registering.", { duplicates });
  }
  const studentId = makeStudentId();
  const ref = actor.db.collection("students").doc();
  const data = {
    schoolId, schoolCode:"EDU-"+schoolId, studentId, name, className, gender,
    admissionNumber, admissionNumberNormalized:normalizeKey(admissionNumber),
    dateOfBirth, academicSession, phone, address, guardian,
    status:"active", createdBy:actor.uid,
    createdAt:admin.firestore.FieldValue.serverTimestamp(),
    updatedAt:admin.firestore.FieldValue.serverTimestamp(),
    recordSource:"edunexa-secure-api"
  };
  await ref.create(data);
  await writeStudentHistory(actor, schoolId, ref.id, "registered", {}, {
    studentId, name, className, academicSession, status:"active"
  }, "Initial registration");
  await audit(actor, schoolId, "student.created", ref.id);
  let parentAccount = null;
  if (["administrator","teacher"].includes(actor.role) && guardian.email && guardian.name) {
    try {
      parentAccount = await provisionParentAccount(actor, schoolId, ref.id, guardian);
    } catch (error) {
      parentAccount = { status:"error", message:"The student was saved, but the parent account could not be created. Contact the Administrator before trying to register the student again." };
    }
  } else if (["administrator","teacher"].includes(actor.role)) {
    parentAccount = { status:"not_created", message:"Enter both the parent's full name and email to create Parent Connect access." };
  }
  return { id:ref.id, studentId, parentAccount };
}
async function updateStudent(actor, schoolId, body) {
  if(actor.role!=="administrator"&&!actor.platformAdmin) fail(403,"Only the school administrator can edit existing student records.");
  const id=requireText(body.studentRecordId,"Student record ID",128);
  const ref=actor.db.doc("students/"+id), snap=await ref.get();
  if(!snap.exists||snap.data().schoolId!==schoolId) fail(404,"Student not found in this school.");
  const before=snap.data(), updates={};
  const fields=["name","className","admissionNumber","dateOfBirth","academicSession","phone","address"];
  for(const key of fields) if(body[key]!==undefined) updates[key]=cleanString(body[key],key==="address"?300: key==="name"?100: key==="admissionNumber"?50: key==="phone"?30: key==="className"?80:20);
  if(updates.name!==undefined&&!updates.name) fail(400,"Student name is required.");
  if(updates.className!==undefined&&!updates.className) fail(400,"Class is required.");
  if(updates.dateOfBirth!==undefined) updates.dateOfBirth=validateDate(updates.dateOfBirth,"Date of birth");
  if(updates.academicSession!==undefined&&updates.academicSession!==""&&!/^\d{4}\/\d{4}$/.test(updates.academicSession)) fail(400,"Academic session must use YYYY/YYYY.");
  if(updates.admissionNumber!==undefined) updates.admissionNumberNormalized=normalizeKey(updates.admissionNumber);
  if(body.gender!==undefined) {
    const gender=cleanString(body.gender,24).toLowerCase();
    if(gender&&!["male","female","other","prefer_not_to_say"].includes(gender)) fail(400,"Invalid gender value.");
    updates.gender=gender;
  }
  if(body.guardian!==undefined) {
    if(!body.guardian||typeof body.guardian!=="object"||Array.isArray(body.guardian)) fail(400,"Guardian details must be an object.");
    updates.guardian={name:cleanString(body.guardian.name,100),relationship:cleanString(body.guardian.relationship,40),
      phone:cleanString(body.guardian.phone,30),email:cleanString(body.guardian.email,120),address:cleanString(body.guardian.address,300)};
  }
  if(updates.admissionNumber||updates.dateOfBirth||updates.name) {
    const duplicate=await findStudentDuplicates(actor,schoolId,{name:updates.name||before.name,admissionNumber:updates.admissionNumber??before.admissionNumber,dateOfBirth:updates.dateOfBirth??before.dateOfBirth},id);
    if(duplicate.length) fail(409,"These details match another student record. Check the directory before saving.");
  }
  if(!Object.keys(updates).length) fail(400,"No supported student fields were supplied.");
  updates.updatedAt=admin.firestore.FieldValue.serverTimestamp(); updates.updatedBy=actor.uid;
  await ref.update(updates);
  const safeBefore={name:before.name||"",className:before.className||"",admissionNumber:before.admissionNumber||"",academicSession:before.academicSession||"",status:before.status||"active"};
  const safeAfter={...safeBefore,...Object.fromEntries(Object.entries(updates).filter(([k])=>!["updatedAt","updatedBy","admissionNumberNormalized"].includes(k)))};
  await writeStudentHistory(actor,schoolId,id,"profile_updated",safeBefore,safeAfter,"Profile details edited");
  await audit(actor,schoolId,"student.updated",id);
  return {id,updated:Object.keys(updates).filter(k=>!k.endsWith("At")&&!k.endsWith("By"))};
}
async function changeStudentStatus(actor, schoolId, body) {
  if(actor.role!=="administrator"&&!actor.platformAdmin) fail(403,"Only the school administrator can change student status.");
  const id=requireText(body.studentRecordId,"Student record ID",128);
  const status=cleanString(body.status,24).toLowerCase();
  if(!STUDENT_STATUSES.has(status)) fail(400,"Unsupported student status.");
  const ref=actor.db.doc("students/"+id), reason=cleanString(body.reason,500);
  if(!reason) fail(400,"A reason is required when changing a student status.");
  let beforeStatus="";
  await actor.db.runTransaction(async tx=>{
    const snap=await tx.get(ref);
    if(!snap.exists||snap.data().schoolId!==schoolId) fail(404,"Student not found in this school.");
    const student=snap.data();
    beforeStatus=student.status||"active";
    if(beforeStatus===status) fail(409,"The student already has this status.");
    const updates={status,updatedAt:admin.firestore.FieldValue.serverTimestamp(),updatedBy:actor.uid};
    const access=student.studentAccess;
    if(access&&typeof access==="object"&&!Array.isArray(access)){
      updates.studentAccess={...access,pinVersion:Math.max(0,Number(access.pinVersion)||0)+1};
    }
    tx.update(ref,updates);
  });
  await writeStudentHistory(actor,schoolId,id,"status_changed",{status:beforeStatus},{status},reason);
  await audit(actor,schoolId,"student.status_changed",id);
  return {id,status};
}
async function createAttendance(actor, schoolId, body) {
  const date = requireText(body.date, "Attendance date", 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, "Attendance date must use YYYY-MM-DD.");
  const className = requireText(body.className, "Class");
  if (!["teacher","staff"].includes(actor.role) || !actor.assignedClasses.includes(className)) fail(403, "You are not authorized to mark attendance for this class.");
  if (!Array.isArray(body.entries) || body.entries.length < 1 || body.entries.length > 300) fail(400, "Attendance must contain between 1 and 300 student entries.");
  const seen = new Set();
  const preferences = (await actor.db.doc("schools/" + schoolId).get()).data()?.dashboardPreferences || {};
  const schoolStart = preferences.attendanceStartTime || "08:00";
  const schoolClose = preferences.attendanceClosingTime || "15:00";
  const graceMinutes = Number.isInteger(Number(preferences.attendanceLateGraceMinutes)) ? Math.min(Math.max(Number(preferences.attendanceLateGraceMinutes),0),180) : 15;
  const toMinutes = value => { const [h,m]=value.split(":").map(Number); return h*60+m; };
  const lateThreshold = toMinutes(schoolStart) + graceMinutes;
  const closingMinutes = toMinutes(schoolClose);
  const entries = body.entries.map(entry => {
    const studentRecordId = requireText(entry?.studentRecordId, "Student record ID", 128);
    if (seen.has(studentRecordId)) fail(400, "Duplicate student in attendance list.");
    seen.add(studentRecordId);
    let status = cleanString(entry?.status, 24).toLowerCase();
    if (!ATTENDANCE_STATUSES.has(status)) fail(400, "Invalid attendance status.");
    const arrivalTime=cleanString(entry?.arrivalTime,5),departureTime=cleanString(entry?.departureTime,5);
    if((arrivalTime&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(arrivalTime))||(departureTime&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(departureTime))) fail(400,"Arrival and departure times must use HH:MM.");
    const lateDetected=!!arrivalTime&&["present","late"].includes(status)&&toMinutes(arrivalTime)>lateThreshold;
    const earlyDepartureDetected=!!departureTime&&["present","late","left_early"].includes(status)&&toMinutes(departureTime)<closingMinutes;
    if(lateDetected)status="late";
    else if(earlyDepartureDetected&&status==="present")status="left_early";
    return { studentRecordId, status, arrivalTime, departureTime, lateDetected, earlyDepartureDetected, note: cleanString(entry?.note, 240) };
  });
  const refs = entries.map(e => actor.db.doc("students/" + e.studentRecordId));
  const docs = await actor.db.getAll(...refs);
  for (const doc of docs) {
    if (!doc.exists || doc.data().schoolId !== schoolId || doc.data().status !== "active" || doc.data().className !== className) {
      fail(400, "Every attendance student must be active, belong to this school and be in the selected class.");
    }
  }
  const sessionRef = actor.db.collection("attendanceSessions").doc();
  const operationId = cleanString(body.operationId, 100);
  if (operationId && !/^[A-Za-z0-9_-]{8,100}$/.test(operationId)) fail(400, "Invalid operation ID.");
  const operationRef = operationId ? actor.db.doc("attendanceOperationIds/" + crypto.createHash("sha256").update(schoolId + ":" + operationId).digest("hex")) : null;
  let existingSessionId = "";
  await actor.db.runTransaction(async tx => {
    if (operationRef) {
      const prior = await tx.get(operationRef);
      if (prior.exists) { existingSessionId = prior.data().sessionId || ""; return; }
      tx.create(operationRef, { schoolId, sessionId: sessionRef.id, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    }
    tx.create(sessionRef, {
      schoolId, date, className, subject: cleanString(body.subject, 100),
      entries, state: "draft", createdBy: actor.uid,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });
  });
  if(existingSessionId) return { sessionId:existingSessionId, state:"draft", duplicate:true };
  await audit(actor, schoolId, "attendance.session_created", sessionRef.id);
  return { sessionId: sessionRef.id, state: "draft", entryCount: entries.length };
}
async function transitionAttendance(actor, schoolId, body, targetState) {
  const id = requireText(body.sessionId, "Attendance session ID", 128);
  const ref = actor.db.doc("attendanceSessions/" + id);
  await actor.db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().schoolId !== schoolId) fail(404, "Attendance session not found in this school.");
    const session = snap.data();
    const current = session.state;
    if (targetState === "submitted") {
      if (!["teacher","staff"].includes(actor.role) || !actor.assignedClasses.includes(session.className) || session.createdBy !== actor.uid) fail(403, "Only the assigned teacher who recorded this attendance can submit it.");
    } else if (targetState === "approved") {
      if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can approve attendance.");
    }
    const expected = targetState === "submitted" ? "draft" : "submitted";
    if (current !== expected) fail(409, "Attendance session is not in the required state.");
    tx.update(ref, {
      state: targetState,
      [targetState === "submitted" ? "submittedBy" : "approvedBy"]: actor.uid,
      [targetState === "submitted" ? "submittedAt" : "approvedAt"]: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });
  });
  await audit(actor, schoolId, "attendance." + targetState, id);
  return { sessionId: id, state: targetState };
}
async function requestCorrection(actor, schoolId, body) {
  const sessionId = requireText(body.sessionId, "Attendance session ID", 128);
  const studentRecordId = requireText(body.studentRecordId, "Student record ID", 128);
  const requestedStatus = cleanString(body.requestedStatus, 24).toLowerCase();
  const reason = requireText(body.reason, "Correction reason", 500);
  if (!ATTENDANCE_STATUSES.has(requestedStatus)) fail(400, "Invalid requested attendance status.");
  const sessionRef = actor.db.doc("attendanceSessions/" + sessionId);
  const session = await sessionRef.get();
  if (!session.exists || session.data().schoolId !== schoolId || session.data().state !== "approved") fail(404, "Approved attendance session not found.");
  if (["teacher","staff"].includes(actor.role) && !actor.assignedClasses.includes(session.data().className)) fail(403, "You are not assigned to this class.");
  const existingEntry=session.data().entries.find(e=>e.studentRecordId===studentRecordId);
  if (!existingEntry) fail(404, "Student is not part of this attendance session.");
  if (existingEntry.status===requestedStatus) fail(409, "The requested status is already recorded for this student.");
  const ref = actor.db.collection("attendanceCorrections").doc();
  await ref.create({
    schoolId, sessionId, studentRecordId, requestedStatus, reason,
    status: "pending", requestedBy: actor.uid,
    requestedAt: admin.firestore.FieldValue.serverTimestamp()
  });
  await audit(actor, schoolId, "attendance.correction_requested", ref.id);
  return { correctionId: ref.id, status: "pending" };
}
async function reviewCorrection(actor, schoolId, body) {
  const correctionId = requireText(body.correctionId, "Correction ID", 128);
  const decision = cleanString(body.decision, 16).toLowerCase();
  if (!["approve", "reject"].includes(decision)) fail(400, "Decision must be approve or reject.");
  const correctionRef = actor.db.doc("attendanceCorrections/" + correctionId);
  await actor.db.runTransaction(async tx => {
    const correctionSnap = await tx.get(correctionRef);
    if (!correctionSnap.exists || correctionSnap.data().schoolId !== schoolId) fail(404, "Correction request not found.");
    const correction = correctionSnap.data();
    const correctionSession = await tx.get(actor.db.doc("attendanceSessions/" + correction.sessionId));
    if ((actor.role !== "administrator" && !actor.platformAdmin) || !correctionSession.exists) fail(403, "Only the school administrator can review attendance corrections.");
    if (correction.status !== "pending") fail(409, "Correction request has already been reviewed.");
    if (decision === "approve") {
      const sessionRef = actor.db.doc("attendanceSessions/" + correction.sessionId);
      const sessionSnap = await tx.get(sessionRef);
      if (!sessionSnap.exists || sessionSnap.data().schoolId !== schoolId || sessionSnap.data().state !== "approved") fail(409, "The approved attendance session is no longer available.");
      const entries = sessionSnap.data().entries || [];
      const index = entries.findIndex(e => e.studentRecordId === correction.studentRecordId);
      if (index < 0) fail(404, "Student entry not found.");
      const beforeStatus = entries[index].status;
      entries[index] = { ...entries[index], status: correction.requestedStatus, correctedAt: new Date().toISOString() };
      tx.update(sessionRef, { entries, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
      tx.update(correctionRef, {
        status: "approved", reviewedBy: actor.uid,
        reviewedAt: admin.firestore.FieldValue.serverTimestamp(), previousStatus: beforeStatus
      });
    } else {
      tx.update(correctionRef, { status: "rejected", reviewedBy: actor.uid, reviewedAt: admin.firestore.FieldValue.serverTimestamp() });
    }
  });
  await audit(actor, schoolId, "attendance.correction_" + (decision === "approve" ? "approved" : "rejected"), correctionId);
  return { correctionId, status: decision === "approve" ? "approved" : "rejected" };
}
async function listCorrectionSessions(actor, schoolId, body) {
  const requestedId = cleanString(body.sessionId, 128);
  if (requestedId) {
    const snap = await actor.db.doc("attendanceSessions/" + requestedId).get();
    if (!snap.exists || snap.data().schoolId !== schoolId || snap.data().state !== "approved") fail(404, "Approved attendance session not found.");
    const session = snap.data();
    if (["teacher","staff"].includes(actor.role) && !actor.assignedClasses.includes(session.className)) fail(403, "You are not assigned to this class.");
    const entries = Array.isArray(session.entries) ? session.entries : [];
    const refs = entries.map(e => actor.db.doc("students/" + e.studentRecordId));
    const docs = refs.length ? await actor.db.getAll(...refs) : [];
    const byId = new Map(docs.map(d => [d.id, d.exists ? d.data() : null]));
    return { sessionId:requestedId, entries:entries.map(e => ({ studentRecordId:e.studentRecordId, name:byId.get(e.studentRecordId)?.name || "Student record", studentId:byId.get(e.studentRecordId)?.studentId || "", status:e.status || "" })) };
  }
  const snap = await actor.db.collection("attendanceSessions").where("schoolId","==",schoolId).where("state","==","approved").limit(100).get();
  return snap.docs.map(d => ({ sessionId:d.id, date:d.data().date||"", className:d.data().className||"", subject:d.data().subject||"" }))
    .filter(x => !["teacher","staff"].includes(actor.role) || actor.assignedClasses.includes(x.className))
    .sort((a,b) => String(b.date).localeCompare(String(a.date)));
}
async function listAttendanceCorrections(actor, schoolId) {
  const snap = await actor.db.collection("attendanceCorrections").where("schoolId","==",schoolId).limit(300).get();
  let rows = snap.docs.map(d => ({ id:d.id, ...d.data(), requestedAt:d.data().requestedAt?.toDate?.().toISOString?.() || "", reviewedAt:d.data().reviewedAt?.toDate?.().toISOString?.() || "" }));
  if (["teacher","staff"].includes(actor.role)) rows = rows.filter(x => x.requestedBy === actor.uid);
  const sessionIds = [...new Set(rows.map(x=>x.sessionId).filter(Boolean))];
  const studentIds = [...new Set(rows.map(x=>x.studentRecordId).filter(Boolean))];
  const sessionDocs = sessionIds.length ? await actor.db.getAll(...sessionIds.map(id=>actor.db.doc("attendanceSessions/"+id))) : [];
  const studentDocs = studentIds.length ? await actor.db.getAll(...studentIds.map(id=>actor.db.doc("students/"+id))) : [];
  const sessions = new Map(sessionDocs.map(d=>[d.id,d.exists?d.data():{}]));
  const students = new Map(studentDocs.map(d=>[d.id,d.exists?d.data():{}]));
  return rows.map(x=>{
    const session=sessions.get(x.sessionId)||{};
    const entry=(session.entries||[]).find(e=>e.studentRecordId===x.studentRecordId)||{};
    const student=students.get(x.studentRecordId)||{};
    return { ...x, date:session.date||"", className:session.className||"", studentName:student.name||"Student record", studentId:student.studentId||"", currentStatus:entry.status||x.previousStatus||"" };
  }).sort((a,b)=>String(b.requestedAt).localeCompare(String(a.requestedAt)));
}
async function listPendingAttendance(actor, schoolId) {
  if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can review pending attendance.");
  const snap = await actor.db.collection("attendanceSessions").where("schoolId", "==", schoolId).where("state", "==", "submitted").limit(200).get();
  const rows = await Promise.all(snap.docs.map(async doc => {
    const d=doc.data(), entries=Array.isArray(d.entries)?d.entries:[];
    const refs=entries.map(e=>actor.db.doc("students/"+e.studentRecordId));
    const studentDocs=refs.length?await actor.db.getAll(...refs):[];
    const byId=new Map(studentDocs.map(s=>[s.id,s.exists?s.data():{}]));
    return { sessionId:doc.id,date:d.date||"",className:d.className||"",subject:d.subject||"",entryCount:entries.length,
      entries:entries.map(e=>({name:byId.get(e.studentRecordId)?.name||"Student record",studentId:byId.get(e.studentRecordId)?.studentId||"",status:e.status||""})) };
  }));
  return rows.sort((a,b)=>String(b.date).localeCompare(String(a.date)));
}
async function attendanceReport(actor, schoolId, body) {
  const from = requireText(body.from, "Start date", 10);
  const to = requireText(body.to, "End date", 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) fail(400, "Provide a valid date range.");
  const snap = await actor.db.collection("attendanceSessions")
    .where("schoolId", "==", schoolId).where("state", "==", "approved")
    .where("date", ">=", from).where("date", "<=", to).limit(500).get();
  const totals = { present: 0, absent: 0, late: 0, excused: 0, left_early: 0, early_departure_detected: 0 };
  let sessions = 0;
  const records = [];
  for (const doc of snap.docs) {
    const session = doc.data();
    if (["teacher","staff"].includes(actor.role) && !actor.assignedClasses.includes(session.className)) continue;
    sessions++;
    const entries = Array.isArray(session.entries) ? session.entries : [];
    const refs = entries.map(e => actor.db.doc("students/" + e.studentRecordId));
    const studentDocs = refs.length ? await actor.db.getAll(...refs) : [];
    const studentMap = new Map(studentDocs.map(d=>[d.id,d.exists?d.data():{}]));
    for (const entry of entries) {
      if (Object.hasOwn(totals, entry.status)) totals[entry.status]++;
      if(entry.earlyDepartureDetected)totals.early_departure_detected++;
      const student = studentMap.get(entry.studentRecordId) || {};
      records.push({ date:session.date||"", className:session.className||"", subject:session.subject||"",
        studentId:student.studentId||"", studentName:student.name||"Student record", status:entry.status||"", arrivalTime:entry.arrivalTime||"", departureTime:entry.departureTime||"", lateDetected:!!entry.lateDetected, earlyDepartureDetected:!!entry.earlyDepartureDetected });
    }
  }
  return { from, to, sessions, totals, records, note: "Report includes approved attendance sessions only; maximum 500 sessions." };
}

async function attendanceAnalytics(actor, schoolId, body) {
  if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can view attendance analytics.");
  const from=requireText(body.from,"Start date",10),to=requireText(body.to,"End date",10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to) fail(400,"Provide a valid date range.");
  const snap=await actor.db.collection("attendanceSessions").where("schoolId","==",schoolId).where("state","==","approved").where("date",">=",from).where("date","<=",to).limit(500).get();
  const totals={present:0,absent:0,late:0,excused:0,left_early:0,early_departure_detected:0};
  const classes=new Map(), anomalies=[], duplicateKeys=new Map();
  for(const doc of snap.docs){
    const s=doc.data(),entries=Array.isArray(s.entries)?s.entries:[];
    const counts={present:0,absent:0,late:0,excused:0,left_early:0};
    for(const e of entries){if(Object.hasOwn(totals,e.status)){totals[e.status]++;counts[e.status]++;}if(e.earlyDepartureDetected){totals.early_departure_detected++;}}
    const className=cleanString(s.className,80)||"Unassigned";
    if(!classes.has(className))classes.set(className,{className,sessions:0,students:0,present:0,absent:0,late:0,excused:0,left_early:0,early_departure_detected:0});
    const c=classes.get(className);c.sessions++;c.students+=entries.length;
    for(const key of Object.keys(counts)){c[key]+=counts[key];}
    c.early_departure_detected+=entries.filter(e=>e.earlyDepartureDetected).length;
    const key=[s.date||"",className,cleanString(s.subject,100).toLowerCase()].join("|");
    duplicateKeys.set(key,(duplicateKeys.get(key)||0)+1);
    const counted=counts.present+counts.absent+counts.late+counts.excused+counts.left_early;
    const attendanceRate=counted?Math.round(((counts.present+counts.late)/counted)*100):0;
    if(counted>=5&&attendanceRate<50)anomalies.push({date:s.date||"",className,subject:s.subject||"",type:"low_attendance",reason:"Fewer than half of recorded students were present or late ("+attendanceRate+"%).",records:counted});
    const earlyCount=entries.filter(e=>e.earlyDepartureDetected||e.status==="left_early").length;
    if(counted>=5&&earlyCount/counted>=0.3)anomalies.push({date:s.date||"",className,subject:s.subject||"",type:"early_departure_spike",reason:"At least 30% of entries were flagged for early departure.",records:counted});
  }
  for(const [key,count] of duplicateKeys){if(count>1){const [date,className,subject]=key.split("|");anomalies.push({date,className,subject,type:"possible_duplicate_session",reason:"More than one approved session exists for the same date, class and subject.",records:count});}}
  const classStats=[...classes.values()].map(c=>({...c,attendanceRate:c.students?Math.round(((c.present+c.late)/c.students)*100):0})).sort((a,b)=>a.className.localeCompare(b.className));
  return {from,to,sessions:snap.size,totals,classStats,anomalies:anomalies.slice(0,100),note:"Advisory indicators only. Low rates and repeated sessions require human review; they do not prove an error."};
}
async function dashboardOverview(actor, schoolId) {
  if (actor.role !== "administrator") fail(403, "Only the school administrator can view this dashboard overview.");
  const [studentSnap, teacherSnap, staffTeacherSnap, pendingSnap, activitySnap] = await Promise.all([
    actor.db.collection("students").where("schoolId", "==", schoolId).limit(1000).get(),
    actor.db.collection("teachers").where("schoolId", "==", schoolId).limit(500).get(),
    actor.db.collection("staff").where("schoolId", "==", schoolId).limit(500).get(),
    actor.db.collection("attendanceSessions").where("schoolId", "==", schoolId).where("state", "==", "submitted").limit(200).get(),
    actor.db.collection("platformActivity").where("schoolId", "==", schoolId).limit(50).get()
  ]);
  const students = studentSnap.docs.map(d => d.data());
  const teacherAccounts = new Map(teacherSnap.docs.map(d => [d.id, d.data()]));
  for (const d of staffTeacherSnap.docs) {
    const staff = d.data();
    if (String(staff.category || "").trim().toLowerCase() === "teacher") teacherAccounts.set(d.id, staff);
  }
  const teachers = [...teacherAccounts.values()];
  const activities = activitySnap.docs.map(d => {
    const a = d.data();
    const stamp = a.createdAt && typeof a.createdAt.toDate === "function" ? a.createdAt.toDate().toISOString() : "";
    return { action: a.action || "activity", actorType: a.actorType || "", outcome: a.outcome || "", createdAt: stamp };
  }).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0,12);
  return {
    students: { total: students.length, active: students.filter(s => (s.status || "active") === "active").length,
      inactive: students.filter(s => s.status === "inactive").length,
      other: students.filter(s => !["active","inactive"].includes(s.status || "active")).length,
      capped: studentSnap.size === 1000 },
    teachers: { total: teachers.length, active: teachers.filter(t => t.active === true).length,
      inactive: teachers.filter(t => t.active !== true).length, capped: teacherSnap.size === 500 || staffTeacherSnap.size === 500 },
    classes: new Set(students.map(s => cleanString(s.className,80)).filter(Boolean)).size,
    attendanceAwaitingApproval: pendingSnap.size,
    activity: activities
  };
}

async function issueSchoolLogoUpload(actor, schoolId, body) {
  if (actor.role !== "administrator") fail(403, "Only the school administrator can upload the school logo.");
  const contentType = cleanString(body.contentType,100).toLowerCase();
  if (!["image/jpeg","image/png","image/webp"].includes(contentType)) fail(400,"Use a JPG, PNG or WebP school logo.");
  const size = Number(body.size);
  if (!Number.isFinite(size) || size < 1 || size > 2*1024*1024) fail(400,"School logos must be 2MB or smaller.");
  const {cloudName,apiKey,apiSecret}=configureCloudinary();
  const publicId="edunexa/schools/"+schoolId+"/branding/logo/"+crypto.randomUUID();
  const timestamp=Math.floor(Date.now()/1000),signedParams={public_id:publicId,timestamp,type:"upload"};
  return {cloudName,apiKey,timestamp,signature:cloudinary.utils.api_sign_request(signedParams,apiSecret),publicId,resourceType:"image",deliveryType:"upload",maxBytes:2*1024*1024};
}
async function saveSchoolLogo(actor, schoolId, body) {
  if (actor.role !== "administrator") fail(403,"Only the school administrator can save the school logo.");
  const publicId=requireText(body.publicId,"Uploaded logo ID",500);
  const expected="edunexa/schools/"+schoolId+"/branding/logo/";
  if (!publicId.startsWith(expected) || cleanString(body.resourceType,20)!=="image" || cleanString(body.deliveryType,20)!=="upload") fail(403,"The uploaded logo does not belong to this school.");
  const logoUrl=cloudinary.url(publicId,{secure:true});
  await actor.db.doc("schools/"+schoolId).update({schoolLogoPath:publicId,schoolLogoUrl:logoUrl,schoolLogoUpdatedAt:admin.firestore.FieldValue.serverTimestamp(),schoolLogoUpdatedBy:actor.uid});
  await audit(actor,schoolId,"school.logo_updated",schoolId);
  return {saved:true,logoUrl};
}
async function removeSchoolLogo(actor, schoolId) {
  if (actor.role !== "administrator") fail(403,"Only the school administrator can remove the school logo.");
  await actor.db.doc("schools/"+schoolId).update({schoolLogoPath:admin.firestore.FieldValue.delete(),schoolLogoUrl:admin.firestore.FieldValue.delete(),logoUrl:admin.firestore.FieldValue.delete(),"branding.logoUrl":admin.firestore.FieldValue.delete(),schoolLogoRemovedAt:admin.firestore.FieldValue.serverTimestamp(),schoolLogoRemovedBy:actor.uid});
  await audit(actor,schoolId,"school.logo_removed",schoolId);
  return {removed:true};
}

async function getSchoolIdentity(actor, schoolId) {
  if (!["administrator","teacher","staff","student","parent"].includes(actor.role)) fail(403, "This account cannot view school identity.");
  const snap = await actor.db.doc("schools/" + schoolId).get();
  if (!snap.exists) fail(404, "The connected school was not found.");
  const school = snap.data() || {};
  return {
    schoolName: cleanString(school.schoolName, 160) || "Your School",
    schoolCode: cleanString(school.schoolCode, 40),
    logoUrl: cleanString(school.schoolLogoUrl || (school.schoolLogoPath ? profilePhotoUrl(school.schoolLogoPath) : (school.logoUrl || school.branding?.logoUrl)), 2048)
  };
}

async function getDashboardPreferences(actor, schoolId) {
  if (actor.role !== "administrator") fail(403, "Only the school administrator can view school preferences.");
  const snap = await actor.db.doc("schools/" + schoolId).get();
  const school = snap.data() || {};
  return {
    schoolName: school.schoolName || "",
    adminName: school.adminName || "",
    adminEmail: school.adminEmail || actor.email || "",
    administratorId: school.administratorId || "",
    preferences: school.dashboardPreferences || {}
  };
}

function profilePhotoUrl(publicId) {
  if (!publicId) return "";
  const { apiSecret } = configureCloudinary();
  return cloudinary.utils.private_download_url(publicId, "jpg", {
    resource_type:"image", type:"authenticated", expires_at:Math.floor(Date.now()/1000)+300
  });
}

async function updateTeacherProfileByAdmin(actor,schoolId,body,app) {
  if(actor.role!=="administrator"&&!actor.platformAdmin) fail(403,"Only the school administrator can manage teacher profiles.");
  const targetUid=requireText(body.targetUid,"Teacher account",128),ref=actor.db.doc("teachers/"+targetUid),snap=await ref.get();
  if(!snap.exists||snap.data().schoolId!==schoolId) fail(404,"Teacher not found in this school.");
  const before=snap.data(),name=requireText(body.name,"Teacher name",120);
  const phone=cleanString(body.phone,30),address=cleanString(body.address,300),qualification=cleanString(body.qualification,160);
  const employmentDate=validateDate(body.employmentDate,"Employment date"),employmentType=cleanString(body.employmentType,40)||before.employmentType||"Full-time",duties=cleanString(body.duties,1000);
  const assignedClasses=Array.isArray(body.assignedClasses)?[...new Set(body.assignedClasses.map(v=>cleanString(v,80)).filter(Boolean))].slice(0,30):(before.assignedClasses||[]);
  const assignedSubjects=Array.isArray(body.assignedSubjects)?[...new Set(body.assignedSubjects.map(v=>cleanString(v,80)).filter(Boolean))].slice(0,50):(before.assignedSubjects||[]);
  if(!assignedClasses.length) fail(400,"Assign at least one class to this teacher.");
  const classStudents=await actor.db.collection("students").where("schoolId","==",schoolId).limit(500).get();
  const knownClasses=new Set(classStudents.docs.map(d=>cleanString(d.data().className,80)).filter(Boolean));
  if(assignedClasses.some(c=>!knownClasses.has(c))) fail(400,"Every assigned teacher class must already exist in this school.");
  const active=body.active===undefined?before.active===true:body.active===true;
  const user=await app.auth().getUser(targetUid);
  if(!active){
    await ref.update({active:false,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
    await app.auth().updateUser(targetUid,{disabled:true});
  }else{
    await app.auth().updateUser(targetUid,{disabled:false});
  }
  await ref.update({name,phone,address,qualification,employmentDate,employmentType,duties,assignedClasses,assignedSubjects,active,updatedAt:admin.firestore.FieldValue.serverTimestamp(),profileUpdatedAt:admin.firestore.FieldValue.serverTimestamp()});
  await app.auth().updateUser(targetUid,{displayName:name});
  await app.auth().setCustomUserClaims(targetUid,{...(user.customClaims||{}),edunexaRole:"teacher",schoolId,teacherId:before.teacherId,teacherName:name,assignedClasses,assignedSubjects});
  await audit(actor,schoolId,active?"teacher.profile_updated":"teacher.account_deactivated",targetUid);
  return {saved:true,name,active};
}
async function getOwnProfile(actor, schoolId) {
  let data={}, photoPath="";
  if (actor.role === "administrator") {
    const snap=await actor.db.doc("schools/"+schoolId).get(), school=snap.data()||{};
    data=school.adminProfile||{}; photoPath=data.photoPath||"";
    return {role:actor.role,name:"ABDULSALAM DAUD",email:actor.email||"",phone:data.phone||"",address:data.address||"",qualification:data.qualification||"",photoUrl:photoPath?profilePhotoUrl(photoPath):"",photoPath};
  }
  if (actor.role === "teacher" || actor.role === "staff") {
    const collection=actor.role==="teacher"?"teachers":"staff";
    const snap=await actor.db.doc(collection+"/"+actor.uid).get();
    if(!snap.exists||snap.data().schoolId!==schoolId) fail(404,"Your profile was not found.");
    data=snap.data();photoPath=data.profilePhotoPath||"";
    return {role:actor.role,name:data.name||actor.teacherName||actor.staffName||"",email:actor.email||"",phone:data.phone||"",address:data.address||"",qualification:data.qualification||"",photoUrl:photoPath?profilePhotoUrl(photoPath):"",photoPath};
  }
  fail(403,"This account cannot manage a school profile.");
}
async function updateOwnProfile(actor, schoolId, body, app) {
  const phone=cleanString(body.phone,30),address=cleanString(body.address,300),qualification=cleanString(body.qualification,160);
  const updates={phone,address,qualification,profileUpdatedAt:admin.firestore.FieldValue.serverTimestamp()};
  if(actor.role==="administrator"){
    await actor.db.doc("schools/"+schoolId).set({adminProfile:{phone,address,qualification,updatedAt:admin.firestore.FieldValue.serverTimestamp()}},{merge:true});
  } else if(actor.role==="teacher"||actor.role==="staff"){
    const name=requireText(body.name,"Full name",120),collection=actor.role==="teacher"?"teachers":"staff";
    const ref=actor.db.doc(collection+"/"+actor.uid),snap=await ref.get();
    if(!snap.exists||snap.data().schoolId!==schoolId||snap.data().active!==true) fail(403,"Your account is not active.");
    await ref.update({...updates,name,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
    const user=await app.auth().getUser(actor.uid);await app.auth().updateUser(actor.uid,{displayName:name});
    if(actor.role==="teacher") await app.auth().setCustomUserClaims(actor.uid,{...(user.customClaims||{}),edunexaRole:"teacher",schoolId,teacherId:actor.teacherId,teacherName:name,assignedClasses:Array.isArray(snap.data().assignedClasses)?snap.data().assignedClasses:[]});
    else await app.auth().setCustomUserClaims(actor.uid,{...(user.customClaims||{}),edunexaRole:"staff",schoolId,staffId:actor.staffId,staffName:name,assignedClasses:Array.isArray(snap.data().assignedClasses)?snap.data().assignedClasses:[],assignedSubjects:Array.isArray(snap.data().assignedSubjects)?snap.data().assignedSubjects:[]});
  } else fail(403,"This account cannot edit a school profile.");
  await audit(actor,schoolId,"profile.updated",actor.uid);
  return {saved:true};
}
async function issueProfilePhotoUpload(actor, schoolId, body) {
  const targetUid=actor.role==="administrator" ? cleanString(body.targetUid,128)||actor.uid : actor.uid;
  if(actor.role!=="administrator"&&actor.role!=="teacher"&&actor.role!=="staff") fail(403,"Only school administrators, teachers and staff can upload profile photographs.");
  let folder="";
  if(targetUid===actor.uid && actor.role==="administrator") folder="admin";
  else if(targetUid===actor.uid && actor.role==="teacher") folder="teachers";
  else if(targetUid===actor.uid && actor.role==="staff") folder="staff";
  else {
    if(actor.role!=="administrator") fail(403,"Teachers may upload only their own photograph.");
    const target=await actor.db.doc("teachers/"+targetUid).get();
    if(!target.exists||target.data().schoolId!==schoolId) fail(404,"Teacher not found in this school.");
    folder="teachers";
  }
  const fileName=requireText(body.fileName,"File name",180);
  const contentType=cleanString(body.contentType,100).toLowerCase();
  if(!["image/jpeg","image/png","image/webp"].includes(contentType)) fail(400,"Use a JPG, PNG or WebP photograph.");
  const size=Number(body.size);
  if(!Number.isFinite(size)||size<1||size>5*1024*1024) fail(400,"Profile photographs must be 5MB or smaller.");
  const {cloudName,apiKey,apiSecret}=configureCloudinary();
  const publicId="edunexa/schools/"+schoolId+"/profiles/"+folder+"/"+targetUid+"/"+crypto.randomUUID();
  const timestamp=Math.floor(Date.now()/1000),signedParams={public_id:publicId,timestamp,type:"authenticated"};
  return {cloudName,apiKey,timestamp,signature:cloudinary.utils.api_sign_request(signedParams,apiSecret),publicId,resourceType:"image",deliveryType:"authenticated",targetUid,maxBytes:5*1024*1024};
}
async function saveProfilePhoto(actor, schoolId, body) {
  const targetUid=actor.role==="administrator"?cleanString(body.targetUid,128)||actor.uid:actor.uid;
  const publicId=requireText(body.publicId,"Uploaded photograph ID",500);
  const ownFolder=actor.role==="administrator"?"admin":actor.role==="teacher"?"teachers":"staff";
  const expected="edunexa/schools/"+schoolId+"/profiles/"+(targetUid===actor.uid?ownFolder:"teachers")+"/"+targetUid+"/";
  if(!publicId.startsWith(expected)||cleanString(body.resourceType,20)!=="image"||cleanString(body.deliveryType,20)!=="authenticated") fail(403,"Photograph does not match the authorized profile.");
  if((actor.role==="teacher"||actor.role==="staff")&&targetUid!==actor.uid) fail(403,"You may change only your own photograph.");
  if(actor.role==="administrator"&&targetUid!==actor.uid){
    const target=await actor.db.doc("teachers/"+targetUid).get();
    if(!target.exists||target.data().schoolId!==schoolId) fail(404,"Teacher not found in this school.");
  }
  if(actor.role==="administrator"&&targetUid===actor.uid){
    await actor.db.doc("schools/"+schoolId).set({adminProfile:{photoPath:publicId,photoUpdatedAt:admin.firestore.FieldValue.serverTimestamp()}},{merge:true});
  } else {
    const collection=actor.role==="staff"?"staff":"teachers";
    await actor.db.doc(collection+"/"+targetUid).update({profilePhotoPath:publicId,photoUpdatedAt:admin.firestore.FieldValue.serverTimestamp()});
  }
  await audit(actor,schoolId,"profile.photo_updated",targetUid);
  return {saved:true,photoUrl:profilePhotoUrl(publicId)};
}

async function listStaff(actor, schoolId) {
  if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can manage staff.");
  const snap = await actor.db.collection("staff").where("schoolId", "==", schoolId).limit(500).get();
  return snap.docs.map(doc => { const d=doc.data(); return { id:doc.id, staffId:d.staffId||"", name:d.name||"",
    category:d.category||"Other", jobTitle:d.jobTitle||d.category||"Other", phone:d.phone||"", email:d.contactEmail||"",
    qualification:d.qualification||"", employmentDate:d.employmentDate||"", employmentType:d.employmentType||"Full-time",
    duties:d.duties||"", assignedClasses:d.assignedClasses||[], assignedSubjects:d.assignedSubjects||[],
    active:d.active===true, photoUrl:d.profilePhotoPath?profilePhotoUrl(d.profilePhotoPath):"" }; });
}
async function createStaffAccount(actor, schoolId, row, app) {
  const name=requireText(row.name,"Staff name"),category=requireText(row.category||"Other","Staff category",80);
  const jobTitle=cleanString(row.jobTitle,100)||category,phone=cleanString(row.phone,30);
  const password=requireText(row.temporaryPassword,"Temporary password",128);
  if(password.length<10) fail(400,"Every staff temporary password must contain at least 10 characters.");
  const employmentDate=validateDate(row.employmentDate,"Employment date");
  const existing=await actor.db.collection("staff").where("schoolId","==",schoolId).limit(500).get();
  const normalizedName=normalizeKey(name);
  const duplicate=existing.docs.some(doc=>{const d=doc.data();return (phone&&normalizeKey(d.phone)===normalizeKey(phone))||(normalizedName&&normalizedName===normalizeKey(d.name)&&employmentDate&&employmentDate===d.employmentDate);});
  if(duplicate)fail(409,"A staff record with the same phone number or matching name and employment date already exists.");
  const staffId="STF-"+crypto.randomBytes(4).toString("hex").toUpperCase();
  const email=staffId.toLowerCase()+"@staff.edunexa.invalid";
  let user;
  try{user=await app.auth().createUser({email,password,displayName:name,disabled:false});}
  catch(e){fail(409,"A staff account could not be created. Check the details and password.");}
  const record={schoolId,staffId,name,category,jobTitle,phone,contactEmail:cleanString(row.email,160),
    qualification:cleanString(row.qualification,160),employmentDate,
    employmentType:cleanString(row.employmentType,40)||"Full-time",duties:cleanString(row.duties,1000),
    assignedClasses:Array.isArray(row.assignedClasses)?row.assignedClasses.map(x=>cleanString(x,80)).filter(Boolean).slice(0,30):[],
    assignedSubjects:Array.isArray(row.assignedSubjects)?row.assignedSubjects.map(x=>cleanString(x,80)).filter(Boolean).slice(0,50):[],
    active:true,authUid:user.uid,createdBy:actor.uid,createdAt:admin.firestore.FieldValue.serverTimestamp(),
    updatedAt:admin.firestore.FieldValue.serverTimestamp()};
  try{
    await app.auth().setCustomUserClaims(user.uid,{edunexaRole:"staff",schoolId,staffId,staffName:name,staffCategory:category,assignedClasses:record.assignedClasses,assignedSubjects:record.assignedSubjects});
    await actor.db.doc("staff/"+user.uid).create(record);
  }catch(e){await app.auth().deleteUser(user.uid).catch(()=>{});throw e;}
  await audit(actor,schoolId,"staff.created",user.uid);
  return {staffId,name,category,jobTitle,temporaryPasswordProvided:true};
}
async function createStaff(actor,schoolId,body,app){
  if(actor.role!=="administrator"&&!actor.platformAdmin) fail(403,"Only the school administrator can create staff accounts.");
  return createStaffAccount(actor,schoolId,body,app);
}
async function bulkCreateStaff(actor,schoolId,body,app){
  if(actor.role!=="administrator"&&!actor.platformAdmin) fail(403,"Only the school administrator can register staff.");
  if(!Array.isArray(body.staff)||!body.staff.length||body.staff.length>50) fail(400,"Provide between 1 and 50 staff records.");
  const created=[],failed=[];
  for(let i=0;i<body.staff.length;i++){
    try{created.push(await createStaffAccount(actor,schoolId,body.staff[i]||{},app));}
    catch(e){failed.push({row:i+1,error:e.status?e.message:"Account creation failed."});}
  }
  await audit(actor,schoolId,"staff.bulk_created",String(created.length));
  return {created,failed,total:body.staff.length};
}
async function updateStaff(actor,schoolId,body,app){
  if(actor.role!=="administrator"&&!actor.platformAdmin) fail(403,"Only the school administrator can update staff records.");
  const uid=requireText(body.targetUid,"Staff account",128),ref=actor.db.doc("staff/"+uid),snap=await ref.get();
  if(!snap.exists||snap.data().schoolId!==schoolId) fail(404,"Staff member not found.");
  const old=snap.data(),name=requireText(body.name,"Staff name");
  const category=requireText(body.category||old.category||"Other","Staff category",80);
  const assignedClasses=Array.isArray(body.assignedClasses)?[...new Set(body.assignedClasses.map(x=>cleanString(x,80)).filter(Boolean))].slice(0,30):old.assignedClasses||[];
  const assignedSubjects=Array.isArray(body.assignedSubjects)?[...new Set(body.assignedSubjects.map(x=>cleanString(x,80)).filter(Boolean))].slice(0,50):old.assignedSubjects||[];
  const classStudents=await actor.db.collection("students").where("schoolId","==",schoolId).limit(500).get();
  const knownClasses=new Set(classStudents.docs.map(d=>cleanString(d.data().className,80)).filter(Boolean));
  if(assignedClasses.some(c=>!knownClasses.has(c))) fail(400,"Every assigned staff class must already exist in this school.");
  await ref.update({name,category,jobTitle:cleanString(body.jobTitle,100)||category,phone:cleanString(body.phone,30),
    contactEmail:cleanString(body.email,160),qualification:cleanString(body.qualification,160),
    employmentDate:validateDate(body.employmentDate,"Employment date"),employmentType:cleanString(body.employmentType,40)||"Full-time",
    duties:cleanString(body.duties,1000),assignedClasses,assignedSubjects,
    active:body.active===false?false:true,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  const u=await app.auth().getUser(uid);await app.auth().updateUser(uid,{displayName:name,disabled:body.active===false});
  await app.auth().setCustomUserClaims(uid,{...(u.customClaims||{}),edunexaRole:"staff",schoolId,staffId:old.staffId,staffName:name,staffCategory:category,assignedClasses,assignedSubjects});
  await audit(actor,schoolId,"staff.updated",uid);return {saved:true,name};
}
async function staffProfile(actor,schoolId){
  if(actor.role!=="staff") fail(403,"This account is not a staff account.");
  const snap=await actor.db.doc("staff/"+actor.uid).get();if(!snap.exists||snap.data().schoolId!==schoolId)fail(404,"Staff profile not found.");
  const d=snap.data();return {staffId:d.staffId||"",name:d.name||actor.staffName||"",category:d.category||"",
    jobTitle:d.jobTitle||"",phone:d.phone||"",qualification:d.qualification||"",employmentDate:d.employmentDate||"",
    employmentType:d.employmentType||"",duties:d.duties||"",assignedClasses:d.assignedClasses||[],assignedSubjects:d.assignedSubjects||[],
    photoUrl:d.profilePhotoPath?profilePhotoUrl(d.profilePhotoPath):""};
}
async function staffAttendance(actor,schoolId,body){
  if(!["staff","teacher"].includes(actor.role))fail(403,"Only staff members and teachers can record their own attendance.");
  const date=cleanString(body.date,10)||new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Lagos",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))fail(400,"Attendance date must use YYYY-MM-DD.");
  const ref=actor.db.doc("staffAttendance/"+schoolId+"_"+actor.uid+"_"+date);
  const mode=body.mode==="check_out"?"check_out":"check_in";
  const stamp=admin.firestore.FieldValue.serverTimestamp();
  await actor.db.runTransaction(async tx=>{
    const snap=await tx.get(ref),old=snap.exists?snap.data():{};
    if(mode==="check_in"&&old.checkInAt)fail(409,"You have already checked in today.");
    if(mode==="check_out"&&!old.checkInAt)fail(409,"Check in before checking out.");
    if(mode==="check_out"&&old.checkOutAt)fail(409,"You have already checked out today.");
    tx.set(ref,{schoolId,uid:actor.uid,staffId:actor.staffId||actor.teacherId||"",name:actor.staffName||actor.teacherName||"",
      role:actor.role,date,...(mode==="check_in"?{checkInAt:stamp}:{checkOutAt:stamp}),updatedAt:stamp},{merge:true});
  });
  await audit(actor,schoolId,"staff.attendance."+mode,ref.id);
  return {date,mode,saved:true};
}
async function listStaffAttendance(actor,schoolId,body){
  if(actor.role!=="administrator"&&!actor.platformAdmin)fail(403,"Only the school administrator can review staff attendance.");
  const date=cleanString(body.date,10);
  const snap=await actor.db.collection("staffAttendance").where("schoolId","==",schoolId).limit(500).get();
  return snap.docs.map(d=>{const x=d.data();return {id:d.id,uid:x.uid||"",staffId:x.staffId||"",name:x.name||"",role:x.role||"",
    date:x.date||"",checkedIn:!!x.checkInAt,checkedOut:!!x.checkOutAt};}).filter(x=>!date||x.date===date).sort((a,b)=>a.name.localeCompare(b.name));
}
async function createLeaveRequest(actor,schoolId,body){
  if(!["staff","teacher"].includes(actor.role))fail(403,"Only staff members and teachers can request leave.");
  const from=validateDate(body.from,"Leave start date"),to=validateDate(body.to,"Leave end date");
  if(!from||!to||from>to)fail(400,"Provide a valid leave date range.");
  const reason=requireText(body.reason,"Leave reason",1000);
  const ref=actor.db.collection("staffLeaveRequests").doc();
  await ref.set({schoolId,uid:actor.uid,staffId:actor.staffId||actor.teacherId||"",name:actor.staffName||actor.teacherName||"",
    role:actor.role,from,to,reason,status:"pending",createdAt:admin.firestore.FieldValue.serverTimestamp()});
  await audit(actor,schoolId,"staff.leave_requested",ref.id);return {requestId:ref.id,status:"pending"};
}
async function listLeaveRequests(actor,schoolId){
  if(actor.role!=="administrator"&&!actor.platformAdmin&&actor.role!=="staff"&&actor.role!=="teacher")fail(403,"Not authorised.");
  const q=actor.db.collection("staffLeaveRequests").where("schoolId","==",schoolId);
  const snap=await q.limit(300).get();
  return snap.docs.map(d=>{const x=d.data();return {id:d.id,uid:x.uid||"",name:x.name||"",staffId:x.staffId||"",from:x.from||"",to:x.to||"",
    reason:x.reason||"",status:x.status||"pending",own:x.uid===actor.uid};})
    .filter(x=>actor.role==="administrator"||actor.platformAdmin||x.own);
}
async function reviewLeaveRequest(actor,schoolId,body){
  if(actor.role!=="administrator"&&!actor.platformAdmin)fail(403,"Only the school administrator can review leave requests.");
  const id=requireText(body.requestId,"Leave request ID",128),decision=body.decision==="approve"?"approved":body.decision==="reject"?"rejected":"";
  if(!decision)fail(400,"Choose approve or reject.");
  const ref=actor.db.doc("staffLeaveRequests/"+id);
  await actor.db.runTransaction(async tx=>{
    const snap=await tx.get(ref);
    if(!snap.exists||snap.data().schoolId!==schoolId)fail(404,"Leave request not found.");
    if(snap.data().status!=="pending")fail(409,"This leave request has already been reviewed.");
    tx.update(ref,{status:decision,reviewedBy:actor.uid,reviewedAt:admin.firestore.FieldValue.serverTimestamp(),reviewNote:cleanString(body.note,500)});
  });
  await audit(actor,schoolId,"staff.leave_"+decision,id);return {requestId:id,status:decision};
}

async function saveDashboardPreferences(actor, schoolId, body) {
  if (actor.role !== "administrator") fail(403, "Only the school administrator can change school preferences.");
  const academicSession = requireText(body.academicSession, "Academic session", 20);
  if (!/^\d{4}\/\d{4}$/.test(academicSession)) fail(400, "Academic session must use YYYY/YYYY format.");
  const dateFormat = cleanString(body.dateFormat, 20);
  if (!["DD/MM/YYYY","MM/DD/YYYY","YYYY-MM-DD"].includes(dateFormat)) fail(400, "Choose a supported date format.");
  const timezone = cleanString(body.timezone, 64);
  if (!["Africa/Lagos","UTC","Africa/Accra"].includes(timezone)) fail(400, "Choose a supported time zone.");
  const current = (await actor.db.doc("schools/" + schoolId).get()).data()?.dashboardPreferences || {};
  const attendanceStartTime = cleanString(body.attendanceStartTime, 5) || current.attendanceStartTime || "08:00";
  const attendanceClosingTime = cleanString(body.attendanceClosingTime, 5) || current.attendanceClosingTime || "15:00";
  const attendanceLateGraceMinutes = body.attendanceLateGraceMinutes===undefined ? (Number.isInteger(Number(current.attendanceLateGraceMinutes))?Number(current.attendanceLateGraceMinutes):15) : Number(body.attendanceLateGraceMinutes);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(attendanceStartTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(attendanceClosingTime)) fail(400, "Attendance times must use HH:MM.");
  if (attendanceClosingTime <= attendanceStartTime) fail(400, "Attendance closing time must be later than the school start time.");
  if (!Number.isInteger(attendanceLateGraceMinutes) || attendanceLateGraceMinutes<0 || attendanceLateGraceMinutes>180) fail(400,"Late grace period must be between 0 and 180 minutes.");
  const ref = actor.db.doc("schools/" + schoolId);
  await ref.update({
    "dashboardPreferences.academicSession": academicSession,
    "dashboardPreferences.dateFormat": dateFormat,
    "dashboardPreferences.timezone": timezone,
    "dashboardPreferences.attendanceStartTime": attendanceStartTime,
    "dashboardPreferences.attendanceClosingTime": attendanceClosingTime,
    "dashboardPreferences.attendanceLateGraceMinutes": attendanceLateGraceMinutes,
    dashboardPreferencesUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
    dashboardPreferencesUpdatedBy: actor.uid
  });
  await audit(actor, schoolId, "school.preferences_updated", schoolId);
  return { academicSession, dateFormat, timezone, attendanceStartTime, attendanceClosingTime, attendanceLateGraceMinutes, saved: true };
}

function getTrustedClientIp(req) {
  const raw = req?.headers?.["x-vercel-forwarded-for"] || req?.headers?.["x-forwarded-for"];
  const header = Array.isArray(raw) ? raw[0] : raw;
  const candidate = String(header || "").split(",")[0].trim();
  if (!net.isIP(candidate)) fail(503, "Student sign-in is temporarily unavailable. Please try again shortly.");
  return candidate;
}
function loginRateLimitCount(snapshot, now, windowMs) {
  if (!snapshot.exists) return { startedAt: now, count: 0 };
  const prior = snapshot.data() || {};
  const startedAt = Number(prior.startedAt) || 0;
  if (!startedAt || now - startedAt >= windowMs) return { startedAt: now, count: 0 };
  return { startedAt, count: Math.max(0, Number(prior.count) || 0) };
}
async function enforceStudentLoginRateLimit(db, studentId, clientIp) {
  const studentKey = crypto.createHash("sha256").update("student:" + studentId).digest("hex");
  const ipKey = crypto.createHash("sha256").update("ip:" + clientIp).digest("hex");
  const studentRef = db.doc("studentPortalRateLimits/student_" + studentKey);
  const ipRef = db.doc("studentPortalRateLimits/ip_" + ipKey);
  const now = Date.now(), windowMs = 15 * 60 * 1000;
  const maxStudentIpAttempts = 8, maxIpAttempts = 60;
  await db.runTransaction(async tx => {
    const [studentSnap, ipSnap] = await Promise.all([tx.get(studentRef), tx.get(ipRef)]);
    const studentState = loginRateLimitCount(studentSnap, now, windowMs);
    const ipState = loginRateLimitCount(ipSnap, now, windowMs);
    if (studentState.count >= maxStudentIpAttempts || ipState.count >= maxIpAttempts) {
      fail(429, "Too many sign-in attempts. Wait 15 minutes before trying again.");
    }
    const updatedAt = admin.firestore.FieldValue.serverTimestamp();
    tx.set(studentRef, { startedAt: studentState.startedAt, count: studentState.count + 1, updatedAt });
    tx.set(ipRef, { startedAt: ipState.startedAt, count: ipState.count + 1, updatedAt });
  });
}
async function releaseStudentLoginAttempt(db, studentId, clientIp) {
  const studentKey = crypto.createHash("sha256").update("student:" + studentId).digest("hex");
  const ipKey = crypto.createHash("sha256").update("ip:" + clientIp).digest("hex");
  const refs = [
    db.doc("studentPortalRateLimits/student_" + studentKey),
    db.doc("studentPortalRateLimits/ip_" + ipKey)
  ];
  await db.runTransaction(async tx => {
    const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
    snapshots.forEach((snap, index) => {
      if (!snap.exists) return;
      const prior = snap.data() || {}, count = Math.max(0, Number(prior.count) || 0);
      if (count <= 1) tx.delete(refs[index]);
      else tx.update(refs[index], { count: count - 1, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
  });
}
async function studentPortalLogin(body, app, req) {
  const studentId = requireText(body.studentId, "Student ID", 80).toUpperCase();
  const pin = requireText(body.pin, "PIN", 6);
  if (!/^EDU-STU-[A-F0-9]{10}$/.test(studentId) || !/^\d{6}$/.test(pin)) {
    fail(401, "The Student ID or PIN is incorrect.");
  }
  const db = app.firestore();
  const clientIp = getTrustedClientIp(req);
  await enforceStudentLoginRateLimit(db, studentId, clientIp);
  const matches = await db.collection("students").where("studentId", "==", studentId).limit(2).get();
  if (matches.size !== 1) fail(401, "The Student ID or password is incorrect.");
  const doc = matches.docs[0], student = doc.data(), access = student.studentAccess || {};
  if (student.status !== "active" || !student.schoolId || !access.pinHash || !access.pinSalt ||
      !Number.isInteger(access.pinVersion) || access.pinVersion < 1) {
    fail(401, "The Student ID or PIN is incorrect.");
  }
  const schoolSnap = await db.doc("schools/" + student.schoolId).get();
  if (!schoolSnap.exists || schoolSnap.data().status !== "approved") fail(401, "The Student ID or password is incorrect.");
  const candidate = crypto.scryptSync(pin, access.pinSalt, 64);
  const stored = Buffer.from(access.pinHash, "hex");
  if (stored.length !== candidate.length || !crypto.timingSafeEqual(candidate, stored)) {
    fail(401, "The Student ID or PIN is incorrect.");
  }
  const authUid = "stu_" + crypto.createHash("sha256").update(student.schoolId + ":" + doc.id).digest("hex").slice(0, 32);
  try { await app.auth().getUser(authUid); }
  catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
    await app.auth().createUser({ uid: authUid, displayName: cleanString(student.name, 100), disabled: false });
  }
  const customToken = await app.auth().createCustomToken(authUid, {
    edunexaRole: "student", schoolId: student.schoolId, studentRecordId: doc.id,
    studentId, studentPinVersion: access.pinVersion,
    studentMustChangePin: access.mustChangePin === true
  });
  await db.collection("platformActivity").add({
    actorUid: authUid, actorEmail: "", actorType: "student", schoolId: student.schoolId,
    action: "student.portal_login", targetId: doc.id, outcome: "success",
    source: "edunexa-workflows-api", createdAt: admin.firestore.FieldValue.serverTimestamp()
  });
  await releaseStudentLoginAttempt(db, studentId, clientIp);
  return { customToken };
}
async function issueStudentPortalPin(actor, schoolId, body) {
  if (actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can issue or reset student PINs.");
  const id = requireText(body.studentRecordId, "Student record ID", 128);
  const ref = actor.db.doc("students/" + id);
  const temporaryPin = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  const pinSalt = crypto.randomBytes(16).toString("hex");
  const pinHash = crypto.scryptSync(temporaryPin, pinSalt, 64).toString("hex");
  let student;
  await actor.db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().schoolId !== schoolId) fail(404, "Student not found in this school.");
    student = snap.data();
    if (student.status !== "active") fail(409, "Only active students can receive a Student Connect PIN.");
    const pinVersion = Math.max(0, Number(student.studentAccess?.pinVersion) || 0, Number(student.studentAccess?.passwordVersion) || 0) + 1;
    tx.update(ref, {
      studentAccess: { pinHash, pinSalt, pinVersion, mustChangePin: true, issuedAt: admin.firestore.FieldValue.serverTimestamp(), issuedBy: actor.uid },
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });
  });
  await audit(actor, schoolId, "student.portal_pin_issued", id);
  return { studentId: student.studentId || "", name: student.name || "", temporaryPin,
    note: "Share this PIN securely. It is displayed only once. Resetting it invalidates the previous PIN and active student sessions." };
}
async function changeStudentPortalPin(actor, schoolId, body) {
  if (actor.role !== "student" || actor.schoolId !== schoolId || !actor.studentRecordId) fail(403, "Student access is required.");
  const newPin = requireText(body.newPin, "New PIN", 6);
  if (!/^\d{6}$/.test(newPin)) fail(400, "Choose a six-digit PIN.");
  const ref = actor.db.doc("students/" + actor.studentRecordId);
  const pinSalt = crypto.randomBytes(16).toString("hex");
  const pinHash = crypto.scryptSync(newPin, pinSalt, 64).toString("hex");
  await actor.db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().schoolId !== schoolId || snap.data().status !== "active") fail(403, "This student account is not active.");
    const student = snap.data(), access = student.studentAccess || {};
    if (!Number.isInteger(actor.studentPinVersion) || access.pinVersion !== actor.studentPinVersion) {
      fail(409, "Your temporary PIN has been reset. Sign in again using the latest PIN.");
    }
    if (access.mustChangePin !== true) fail(409, "A PIN change is not currently required.");
    const candidate = crypto.scryptSync(newPin, access.pinSalt, 64), currentHash = Buffer.from(access.pinHash || "", "hex");
    if (currentHash.length !== candidate.length || !crypto.timingSafeEqual(candidate, currentHash)) {
      fail(400, "Choose a PIN different from the temporary PIN.");
    }
    const pinVersion = access.pinVersion + 1;
    tx.update(ref, { studentAccess: { ...access, pinHash, pinSalt, pinVersion, mustChangePin: false, pinChangedAt: admin.firestore.FieldValue.serverTimestamp() }, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
  });
  await actor.db.collection("platformActivity").add({ actorUid: actor.uid, actorEmail: "", actorType: "student", schoolId, action: "student.portal_pin_changed", targetId: actor.studentRecordId, outcome: "success", source: "edunexa-workflows-api", createdAt: admin.firestore.FieldValue.serverTimestamp() });
  return { changed: true, note: "Your PIN has been changed. Sign in again with your new PIN." };
}

async function getStudentPortalData(actor, schoolId) {
  if (actor.role !== "student" || actor.schoolId !== schoolId || !actor.studentRecordId) fail(403, "Student access is required.");
  const studentSnap = await actor.db.doc("students/" + actor.studentRecordId).get();
  if (!studentSnap.exists) fail(404, "Student record not found.");
  const student = studentSnap.data();
  if (student.schoolId !== schoolId || student.status !== "active" || student.studentId !== actor.studentId) fail(403, "This student account is no longer active.");
  const sessionsSnap = await actor.db.collection("attendanceSessions").where("schoolId", "==", schoolId).where("state", "==", "approved").limit(500).get();
  const attendance = [];
  const totals = { present: 0, absent: 0, late: 0, excused: 0, left_early: 0 };
  for (const doc of sessionsSnap.docs) {
    const session = doc.data();
    for (const entry of (Array.isArray(session.entries) ? session.entries : [])) {
      if (entry.studentRecordId !== actor.studentRecordId) continue;
      if (Object.hasOwn(totals, entry.status)) totals[entry.status]++;
      attendance.push({ date: session.date || "", academicSession: session.academicSession || student.academicSession || "", className: session.className || "", status: entry.status || "", arrivalTime: entry.arrivalTime || "", departureTime: entry.departureTime || "" });
    }
  }
  attendance.sort((a,b) => b.date.localeCompare(a.date));
  const counted = totals.present + totals.absent + totals.late + totals.excused + totals.left_early;
  const schoolSnap = await actor.db.doc("schools/" + schoolId).get();
  const school = schoolSnap.exists ? schoolSnap.data() || {} : {};
  return {
    student: { studentId: student.studentId || "", name: student.name || "", className: student.className || "", academicSession: student.academicSession || "", schoolCode: student.schoolCode || school.schoolCode || "", photoUrl: "" },
    school: { schoolName: cleanString(school.schoolName,160) || "Your School", schoolCode: cleanString(school.schoolCode,160), logoUrl: cleanString(school.schoolLogoUrl || (school.schoolLogoPath ? profilePhotoUrl(school.schoolLogoPath) : (school.logoUrl || school.branding?.logoUrl)),2048) },
    mustChangePin: student.studentAccess?.mustChangePin === true,
    attendance: attendance.slice(0, 500), totals,
    attendanceRate: counted ? Math.round(((totals.present + totals.late) / counted) * 100) : 0
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ ok: false, error: "Method not allowed." });
  }
  try {
    const body = parseBody(req);
    const action = cleanString(body.action, 64);
    const app = getApp();
    if (action === "student.portal.login") {
      const result = await studentPortalLogin(body, app, req);
      return res.status(200).json({ ok: true, action, result });
    }
    if (action === "school.identity.public") {
      const schoolCode = cleanString(body.schoolCode, 160);
      const match = /^EDU-([A-Za-z0-9_-]{20,128})$/.exec(schoolCode);
      if (!match) fail(400, "Enter a valid school code.");
      const publicDb = admin.firestore(app);
      const schoolSnap = await publicDb.doc("schools/" + match[1]).get();
      if (!schoolSnap.exists) fail(404, "School not found. Check the school code.");
      const school = schoolSnap.data() || {};
      if (school.status !== "approved" || school.schoolCode !== schoolCode) fail(404, "This school is not currently available.");
      return res.status(200).json({ ok: true, action, result: {
        schoolName: cleanString(school.schoolName, 160) || "Your School",
        schoolCode: cleanString(school.schoolCode, 160),
        logoUrl: cleanString(school.schoolLogoUrl || (school.schoolLogoPath ? profilePhotoUrl(school.schoolLogoPath) : (school.logoUrl || school.branding?.logoUrl)), 2048)
      }});
    }
    const actor = await authenticate(req, app);
    const { schoolId } = await resolveSchool(actor, body.schoolId);
    if (["attendance.create", "attendance.submit", "attendance.correction.request"].includes(action) && !["teacher","staff"].includes(actor.role)) fail(403, "Only an authorized teacher or assigned staff member can record or submit attendance.");
    if (["attendance.approve", "attendance.correction.review"].includes(action) && actor.role !== "administrator" && !actor.platformAdmin) fail(403, "Only the school administrator can approve attendance or review corrections.");
    if (["teacher","staff"].includes(actor.role) && ["students.update","students.status","students.bulk","students.transition","students.uploadUrl","students.file.save","students.files.list","students.history","teachers.create"].includes(action)) fail(403, "Teachers and staff may register students only in their assigned classes and cannot edit or manage existing records.");
    if(actor.role==="student" && !["student.portal.get","student.portal.pin.change"].includes(action)) fail(403, "Students may access only their own Student Connect dashboard.");
    if(actor.role==="staff"&&!["staff.profile.get","staff.attendance","staff.leave.create","staff.leave.list","students.list","attendance.create","attendance.submit","attendance.correction.request","attendance.correction.sessions","attendance.corrections.list","attendance.report","profile.get","profile.update","profile.photo.uploadUrl","profile.photo.save","school.identity.get"].includes(action)) fail(403,"Staff accounts may access only their own profile and teacher-level functions for assigned classes.");
    if(["teacher","staff"].includes(actor.role)&&["staff.create","staff.bulk","staff.update","staff.list","staff.attendance.list","staff.leave.review","teachers.list","teachers.create"].includes(action)) fail(403,"Teachers and staff cannot administer staff or teacher records.");
    let result;
    switch (action) {
      case "students.portal.pin.issue": result = await issueStudentPortalPin(actor, schoolId, body); break;
      case "student.portal.pin.change": result = await changeStudentPortalPin(actor, schoolId, body); break;
      case "school.logo.uploadUrl": result = await issueSchoolLogoUpload(actor, schoolId, body); break;
      case "school.logo.save": result = await saveSchoolLogo(actor, schoolId, body); break;
      case "school.logo.remove": result = await removeSchoolLogo(actor, schoolId); break;
      case "student.portal.get": result = await getStudentPortalData(actor, schoolId); break;
      case "staff.list": result=await listStaff(actor,schoolId); break;
      case "staff.create": result=await createStaff(actor,schoolId,body,app); break;
      case "staff.bulk": result=await bulkCreateStaff(actor,schoolId,body,app); break;
      case "staff.update": result=await updateStaff(actor,schoolId,body,app); break;
      case "staff.profile.get": result=await staffProfile(actor,schoolId); break;
      case "staff.attendance": result=await staffAttendance(actor,schoolId,body); break;
      case "staff.attendance.list": result=await listStaffAttendance(actor,schoolId,body); break;
      case "staff.leave.create": result=await createLeaveRequest(actor,schoolId,body); break;
      case "staff.leave.list": result=await listLeaveRequests(actor,schoolId); break;
      case "staff.leave.review": result=await reviewLeaveRequest(actor,schoolId,body); break;

      case "dashboard.overview":
        result = await dashboardOverview(actor, schoolId); break;
      case "school.identity.get":
        result = await getSchoolIdentity(actor, schoolId); break;
      case "school.preferences.get":
        result = await getDashboardPreferences(actor, schoolId); break;
      case "profile.get":
        result = await getOwnProfile(actor, schoolId); break;
      case "profile.update":
        result = await updateOwnProfile(actor, schoolId, body, app); break;
      case "profile.photo.uploadUrl":
        result = await issueProfilePhotoUpload(actor, schoolId, body); break;
      case "profile.photo.save":
        result = await saveProfilePhoto(actor, schoolId, body); break;
      case "teacher.profile.update":
        result = await updateTeacherProfileByAdmin(actor, schoolId, body, app); break;
      case "school.preferences.save":
        result = await saveDashboardPreferences(actor, schoolId, body); break;
      case "students.history":
        result = await listStudentHistory(actor, schoolId, body); break;
      case "students.bulk":
        result = await createBulkStudents(actor, schoolId, body); break;
      case "students.transition":
        result = await transitionStudent(actor, schoolId, body); break;
      case "students.uploadUrl":
        result = await issueStudentUploadUrl(actor, schoolId, body); break;
      case "students.file.save":
        result = await saveStudentFile(actor, schoolId, body); break;
      case "students.files.list":
        result = await listStudentFiles(actor, schoolId, body); break;
      case "students.file.downloadUrl":
        result = await studentFileDownloadUrl(actor, schoolId, body); break;
      case "students.list":
        result = await listStudents(actor, schoolId, body); break;
      case "teachers.list":
        if (actor.role === "teacher" || actor.role === "staff") fail(403, "Teachers and staff cannot view staff administration.");
        result = await listTeachers(actor, schoolId); break;
      case "teachers.create":
        result = await createTeacher(actor, schoolId, body, app); break;
      case "students.create":
        result = await createStudent(actor, schoolId, body); break;
      case "students.update":
        result = await updateStudent(actor, schoolId, body); break;
      case "students.status":
        result = await changeStudentStatus(actor, schoolId, body); break;
      case "attendance.pending":
        result = await listPendingAttendance(actor, schoolId); break;
      case "attendance.create":
        result = await createAttendance(actor, schoolId, body); break;
      case "attendance.submit":
        result = await transitionAttendance(actor, schoolId, body, "submitted"); break;
      case "attendance.approve":
        result = await transitionAttendance(actor, schoolId, body, "approved"); break;
      case "attendance.correction.request":
        result = await requestCorrection(actor, schoolId, body); break;
      case "attendance.correction.review":
        result = await reviewCorrection(actor, schoolId, body); break;
      case "attendance.correction.sessions":
        result = await listCorrectionSessions(actor, schoolId, body); break;
      case "attendance.corrections.list":
        result = await listAttendanceCorrections(actor, schoolId); break;
      case "attendance.report":
        result = await attendanceReport(actor, schoolId, body); break;
      case "attendance.analytics":
        result = await attendanceAnalytics(actor, schoolId, body); break;
      default:
        fail(400, "Unsupported workflow action.");
    }
    return res.status(200).json({ ok: true, action, schoolId, result });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 401;
    if (status >= 500) console.error("EDUNEXA workflow API error:", error.message);
    return res.status(status).json({
      ok: false,
      error: status >= 500 ? "The workflow could not be completed." : error.message,
      ...(error.details !== undefined ? { details: error.details } : {})
    });
  }
}
