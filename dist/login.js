const form=document.querySelector('form'), heading=document.querySelector('h1'), toggle=document.querySelector('#switch'), logout=document.querySelector('#logout'), statusLine=document.querySelector('[role=status]');
let signup=false;
function render(session){
  form.hidden=toggle.hidden=Boolean(session);
  logout.hidden=!session;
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
