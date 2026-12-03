import { initializeApp } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, sendPasswordResetEmail, signOut } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-firestore.js";
const firebaseConfig={apiKey:"AIzaSyCBER_osAqxgSuIw4CWn_CIZBCC6XurXtg",authDomain:"edunexa-35d82.firebaseapp.com",projectId:"edunexa-35d82",storageBucket:"edunexa-35d82.firebasestorage.app",messagingSenderId:"213289462930",appId:"1:213289462930:web:767ecc3b3428bd8c958a4b",measurementId:"G-C0X6G5RZJW"};
const app=initializeApp(firebaseConfig),auth=getAuth(app),db=getFirestore(app);
const form=document.getElementById("schoolLoginForm"),idInput=document.getElementById("accountId"),passwordInput=document.getElementById("password"),statusBox=document.getElementById("statusMessage"),submitButton=form.querySelector('button[type="submit"]');
let role="administrator";
function showStatus(m,t="info"){statusBox.textContent=m;statusBox.className="status-message "+t;}
function clearStatus(){statusBox.textContent="";statusBox.className="status-message";}
function chooseRole(next){
 role=next;document.querySelectorAll(".role-option").forEach(b=>{const active=b.dataset.role===role;b.classList.toggle("selected",active);b.setAttribute("aria-pressed",String(active));});
 const teacher=role==="teacher",staff=role==="staff";document.getElementById("idLabel").textContent=teacher?"Teacher ID":staff?"Staff ID":"Administrator Email";
 idInput.type=teacher||staff?"text":"email";idInput.placeholder=teacher?"Enter your school-issued Teacher ID":staff?"Enter your school-issued Staff ID":"Enter your registered administrator email";
 document.getElementById("roleDescription").textContent=teacher?"Teacher access is limited to attendance and classes assigned by your school administrator.":staff?"Staff can use the same teaching workspace for assigned classes, plus their own profile, staff attendance and leave requests.":"Administrator access is for the authorised person managing the school's EDUNEXA account.";
 document.querySelector(".security-notice").textContent=teacher?"Use the Teacher ID and temporary password issued by your school administrator. Contact the administrator if you need a password reset.":staff?"Use the Staff ID and temporary password issued by your school administrator.":"Sign in with the administrator email and password used when your school was registered.";
 clearStatus();
}
document.querySelectorAll(".role-option").forEach(b=>b.addEventListener("click",()=>chooseRole(b.dataset.role)));
document.getElementById("togglePassword").addEventListener("click",()=>{const s=passwordInput.type==="password";passwordInput.type=s?"text":"password";document.getElementById("togglePassword").textContent=s?"HIDE":"SHOW";});
form.addEventListener("submit",async e=>{
 e.preventDefault();clearStatus();const entered=idInput.value.trim(),raw=(role==="teacher"||role==="staff")?entered.replace(/[^a-zA-Z0-9-]/g,""):entered,password=passwordInput.value;
 if(!raw||!password){showStatus("Enter your login ID and password.","error");return;}
 submitButton.disabled=true;submitButton.textContent="SIGNING IN...";
 try{
  const loginEmail=role==="teacher"?raw.toLowerCase()+"@teachers.edunexa.invalid":role==="staff"?raw.toLowerCase()+"@staff.edunexa.invalid":raw.toLowerCase();
  const cred=await signInWithEmailAndPassword(auth,loginEmail,password),u=cred.user;
  if(role==="teacher"||role==="staff"){
   const token=await u.getIdTokenResult(true);
   if(token.claims.edunexaRole!==role||!token.claims.schoolId){await signOut(auth);throw new Error("This account is not an authorized EDUNEXA "+role+" account.");}
  }else{
   const snap=await getDoc(doc(db,"schools",u.uid)),school=snap.exists()?snap.data():null;
   if(!school||school.ownerUid!==u.uid||String(school.adminEmail||"").toLowerCase()!==loginEmail||school.status!=="approved"){await signOut(auth);throw new Error("This account is not an approved EDUNEXA school administrator.");}
  }
  location.replace("./school-dashboard.html");
 }catch(err){const map={"auth/invalid-email":"Enter a valid Staff ID or Teacher ID without extra punctuation.","auth/invalid-credential":"The ID/email or password is incorrect.","auth/user-disabled":"This account has been disabled.","auth/too-many-requests":"Too many attempts. Wait a little and try again.","auth/network-request-failed":"Network error. Check your internet connection."};showStatus(map[err.code]||err.message||"Sign-in failed.","error");}
 finally{submitButton.disabled=false;submitButton.textContent="SIGN IN →";}
});
document.getElementById("forgotPassword").addEventListener("click",async e=>{e.preventDefault();if(role==="teacher"||role==="staff"){showStatus("Ask your school administrator to reset your "+role+" password.","info");return;}const email=idInput.value.trim().toLowerCase();if(!email){showStatus("Enter your administrator email first, then select Forgot Password.","error");return;}try{await sendPasswordResetEmail(auth,email);showStatus("If this email belongs to an EDUNEXA account, a password reset email has been sent.");}catch(err){showStatus("Password reset could not be requested. Check the email and try again.","error");}});
[idInput,passwordInput].forEach(el=>el.addEventListener("input",clearStatus));
chooseRole("administrator");
