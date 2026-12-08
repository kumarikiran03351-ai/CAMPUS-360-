const form=document.querySelector('form'), heading=document.querySelector('h1'), toggle=document.querySelector('#switch'), logout=document.querySelector('#logout'), statusLine=document.querySelector('[role=status]');
let signup=false;
function render(session){
  form.hidden=toggle.hidden=Boolean(session);
  logout.hidden=!session;
  document.querySelector('#verify-help').hidden=Boolean(session);
  heading.textContent=session?'Your account':signup?'Create account':'Login';
  document.querySelector('#intro').textContent=session?session.user.email:'Save your campus places and find them on any device.';
  form.querySelector('button').textContent=signup?'Create account':'Login';
  form.elements.password.autocomplete=signup?'new-password':'current-password';
  toggle.textContent=signup?'Back to login':'Create an account';
}
campusAccount.auth.onAuthStateChange((event,session)=>render(session));
toggle.onclick=()=>{signup=!signup;statusLine.textContent='';render(null)};
logout.onclick=async()=>{const {error}=await campusAccount.auth.signOut();statusLine.textContent=error?.message||'Signed out.'};
form.onsubmit=async event=>{
  event.preventDefault();
  const submit=form.querySelector('button');submit.disabled=toggle.disabled=true;
  try{
    const credentials={email:form.elements.email.value.trim(),password:form.elements.password.value};
    const result=signup?await campusAccount.auth.signUp({...credentials,options:{emailRedirectTo:location.origin+'/login.html'}}):await campusAccount.auth.signInWithPassword(credentials);
    if(result.error)throw result.error;
    if(result.data.session)location.assign('map.html');
    else statusLine.textContent='Check your email to confirm your account, then return here to log in.';
  }catch(error){statusLine.textContent=error.message}
  finally{submit.disabled=toggle.disabled=false}
};

const callbackURL='https://campus-360-csjmu.vercel.app/login.html';
document.querySelector('#resend').onclick=async event=>{
  if(!form.elements.email.reportValidity())return;
  const button=event.currentTarget;
  button.disabled=true;
  try{
    const {error}=await campusAccount.auth.resend({type:'signup',email:form.elements.email.value.trim(),options:{emailRedirectTo:callbackURL}});
    statusLine.textContent=error?error.message:'Check your inbox for the latest confirmation link.';
  }finally{button.disabled=false}
};
document.querySelector('#verify-link').onclick=async event=>{
  const button=event.currentTarget,field=document.querySelector('#confirmation-link');
  button.disabled=true;
  try{
    const url=new URL(field.value.trim());
    if(url.origin!=='https://fvnaobnbikbtekuempre.supabase.co'||url.pathname!=='/auth/v1/verify'||url.searchParams.get('type')!=='signup'||!url.searchParams.get('token'))throw Error('Copy the original Confirm email link from the Campus 360 message.');
    const {error}=await campusAccount.auth.verifyOtp({type:'signup',token_hash:url.searchParams.get('token')});
    if(error)throw error;
    field.value='';
    location.replace('map.html');
  }catch(error){statusLine.textContent=error.code==='otp_expired'?'Link already used or expired. Try logging in or request a fresh link.':error.message}
  finally{field.value='';button.disabled=false}
};
