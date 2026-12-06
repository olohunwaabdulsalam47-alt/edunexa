import { initializeApp } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, sendPasswordResetEmail, signOut } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-firestore.js";
const firebaseConfig={apiKey:"AIzaSyCBER_osAqxgSuIw4CWn_CIZBCC6XurXtg",authDomain:"edunexa-35d82.firebaseapp.com",projectId:"edunexa-35d82",storageBucket:"edunexa-35d82.firebasestorage.app",messagingSenderId:"213289462930",appId:"1:213289462930:web:767ecc3b3428bd8c958a4b",measurementId:"G-C0X6G5RZJW"};
const app=initializeApp(firebaseConfig),auth=getAuth(app),db=getFirestore(app);
const form=document.getElementById("schoolLoginForm"),idInput=document.getElementById("accountId"),passwordInput=document.getElementById("password"),statusBox=document.getElementById("statusMessage"),submitButton=form.querySelector('button[type="submit"]');
let role="administrator";
async function findPreparedTeacher(teacherId){
 const db=await new Promise((resolve,reject)=>{const req=indexedDB.open("edunexa-attendance-outbox",2);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
 try{return await new Promise((resolve,reject)=>{if(!db.objectStoreNames.contains("workspace")){resolve(null);return;}const tx=db.transaction("workspace","readonly"),req=tx.objectStore("workspace").getAll();req.onsuccess=()=>resolve((req.result||[]).find(x=>x.preparedOffline===true&&String(x.teacherId||x.staffId||"").toUpperCase()===teacherId.toUpperCase()&&Number(x.expiresAt)>Date.now())||null);req.onerror=()=>reject(req.error);});}finally{db.close();}
}
async function verifyOfflineTeacher(teacherId,pin){
 if(!/^[A-Z0-9-]{4,40}$/i.test(teacherId)||!/^[0-9]{10}$/.test(pin))return false;
 const workspace=await findPreparedTeacher(teacherId);
 if(!workspace||workspace.role!=="teacher"||!workspace.offlinePin)return false;
 const salt=new Uint8Array(workspace.offlinePin.salt||[]),expected=new Uint8Array(workspace.offlinePin.hash||[]);
 if(salt.length!==16||expected.length!==32)return false;
 const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(pin),"PBKDF2",false,["deriveBits"]);
 const bits=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",salt,iterations:Number(workspace.offlinePin.iterations)||310000,hash:"SHA-256"},key,256));
 let mismatch=0;for(let i=0;i<expected.length;i++)mismatch|=expected[i]^bits[i];
 if(mismatch!==0)return false;
 await signOut(auth).catch(()=>{});
 sessionStorage.setItem("edunexaOfflineSession",JSON.stringify({uid:workspace.uid,issuedAt:Date.now()}));
 location.replace("./school-dashboard.html");
 return true;
}
function showStatus(m,t="info"){statusBox.textContent=m;statusBox.className="status-message "+t;}
function clearStatus(){statusBox.textContent="";statusBox.className="status-message";}
function chooseRole(next){
 role=next;document.querySelectorAll(".role-option").forEach(b=>{const active=b.dataset.role===role;b.classList.toggle("selected",active);b.setAttribute("aria-pressed",String(active));});
 const combined=role==="teacher_staff";
 document.getElementById("idLabel").textContent=combined?"Teacher / Staff ID":"Administrator Email";document.querySelector('label[for="password"]').textContent=combined?"Password / Offline PIN":"Password";
 idInput.type=combined?"text":"email";
 idInput.placeholder=combined?"Enter your school-issued Teacher ID or Staff ID":"Enter your registered administrator email";
 document.getElementById("roleDescription").textContent=combined?"Teachers and all other school staff use this single sign-in option. Enter your own school-issued ID and password; EDUNEXA will identify your account and open the correct authorised workspace.":"Administrator access is for the authorised person managing the school's EDUNEXA account.";
 document.querySelector(".security-notice").textContent=combined?"Online: use your school-issued ID and password. Offline: teachers can use an 10-digit Offline PIN only after the Administrator prepares this same device. Staff offline PIN access is not enabled.":"Sign in with the administrator email and password used when your school was registered.";
 clearStatus();
}
document.querySelectorAll(".role-option").forEach(b=>b.addEventListener("click",()=>chooseRole(b.dataset.role)));
document.getElementById("togglePassword").addEventListener("click",()=>{const s=passwordInput.type==="password";passwordInput.type=s?"text":"password";document.getElementById("togglePassword").textContent=s?"HIDE":"SHOW";});
form.addEventListener("submit",async e=>{
 e.preventDefault();clearStatus();const entered=idInput.value.trim(),raw=role==="teacher_staff"?entered.replace(/[^a-zA-Z0-9-]/g,""):entered,password=passwordInput.value,accountRole=role==="teacher_staff"?(raw.toUpperCase().startsWith("STF-")?"staff":"teacher"):role;
 if(!raw||!password){showStatus("Enter your login ID and password.","error");return;}
 submitButton.disabled=true;submitButton.textContent="SIGNING IN...";
 try{
  if(role==="teacher_staff"&&accountRole==="teacher"&&!navigator.onLine){if(await verifyOfflineTeacher(raw,password))return;throw new Error("Offline sign-in failed. Check the Teacher ID and 10-digit offline PIN, or ask the Administrator to prepare this device.");}
  const loginEmail=accountRole==="teacher"?raw.toLowerCase()+"@teachers.edunexa.invalid":accountRole==="staff"?raw.toLowerCase()+"@staff.edunexa.invalid":raw.toLowerCase();
  const cred=await signInWithEmailAndPassword(auth,loginEmail,password),u=cred.user;
  if(accountRole==="teacher"||accountRole==="staff"){
   const token=await u.getIdTokenResult(true);
   if(token.claims.edunexaRole!==accountRole||!token.claims.schoolId){await signOut(auth);throw new Error("This account is not an authorized EDUNEXA "+accountRole+" account.");}
  }else{
   const snap=await getDoc(doc(db,"schools",u.uid)),school=snap.exists()?snap.data():null;
   if(!school||school.ownerUid!==u.uid||String(school.adminEmail||"").toLowerCase()!==loginEmail||school.status!=="approved"){await signOut(auth);throw new Error("This account is not an approved EDUNEXA school administrator.");}
  }
  location.replace("./school-dashboard.html");
 }catch(err){if(role==="teacher_staff"&&accountRole==="teacher"&&err.code==="auth/network-request-failed"){try{if(await verifyOfflineTeacher(raw,password))return;}catch(offlineError){showStatus(offlineError.message||"Offline sign-in could not be checked.","error");return;}}await signOut(auth).catch(()=>{});const map={"auth/invalid-email":"Enter a valid Staff ID or Teacher ID without extra punctuation.","auth/invalid-credential":"The ID/email or password is incorrect.","auth/user-disabled":"This account has been disabled.","auth/too-many-requests":"Too many attempts. Wait a little and try again.","auth/network-request-failed":"Network error. If this device was prepared by the Administrator, use the 8-digit offline PIN."};showStatus(map[err.code]||err.message||"Sign-in failed.","error");}
 finally{submitButton.disabled=false;submitButton.textContent="SIGN IN →";}
});
document.getElementById("forgotPassword").addEventListener("click",async e=>{e.preventDefault();if(role==="teacher_staff"){showStatus("Ask your school administrator to reset your Teacher or Staff password.","info");return;}const email=idInput.value.trim().toLowerCase();if(!email){showStatus("Enter your administrator email first, then select Forgot Password.","error");return;}try{await sendPasswordResetEmail(auth,email);showStatus("If this email belongs to an EDUNEXA account, a password reset email has been sent.");}catch(err){showStatus("Password reset could not be requested. Check the email and try again.","error");}});
[idInput,passwordInput].forEach(el=>el.addEventListener("input",clearStatus));
chooseRole("administrator");
