const images={dance:'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?auto=format&fit=crop&w=900&q=85',sing:'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=900&q=85',studio:'https://images.unsplash.com/photo-1547153760-18fc86324498?auto=format&fit=crop&w=900&q=85',cover:'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?auto=format&fit=crop&w=900&q=85'};
function appShell(active,content){const links=[['/home','⌂','Home'],['/explore','⌕','Explore'],['/upload','＋','Upload'],['/tutorials','▣','Tutorials'],['/messages','✉','Messages'],['/profile','◈','Profile'],['/settings','⚙','Settings']];return `<div class="glow one"></div><div class="glow two"></div><div class="app"><aside class="sidebar"><a class="logo" href="/home"><i>✦</i><span>Performia</span></a><nav class="side-links">${links.map(([h,i,n])=>`<a class="${active===n?'active':''}" href="${h}"><span>${i}</span>${n}</a>`).join('')}</nav></aside><main class="main">${content}</main><aside class="rightbar"><h3>Trending now</h3><div id="trendingBox"><p style="color:var(--muted);font-size:13px">Loading…</p></div><h3 style="margin-top:30px">Next up</h3><div class="card"><b>Summer Cypher 2026</b><p style="margin-top:7px">Auditions close in 4 days.</p></div></aside></div>`}
function mount(active,content){document.body.innerHTML=appShell(active,content);loadTrending()}
function loadTrending(){
  const box=document.getElementById('trendingBox');
  if(!box)return;
  const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  fetch('/api/trending').then(r=>r.json()).then(body=>{
    const items=(body.success&&body.trending)||[];
    box.innerHTML=items.length
      ? items.map(t=>`<a class="trend" href="/explore?query=${encodeURIComponent(t.tag)}"><b>#${esc(t.tag)}</b><span>${t.count} performance${t.count===1?'':'s'}</span></a>`).join('')
      : '<p style="color:var(--muted);font-size:13px">Nothing trending yet — be the first to upload.</p>';
  }).catch(()=>{box.innerHTML='<p style="color:var(--muted);font-size:13px">Could not load trends.</p>'});
}
function saveSession(body){localStorage.setItem('performiaToken',body.accessToken||'');localStorage.setItem('performiaUser',(body.user&&(body.user.name||body.user.username||body.user.email))||'Artist');localStorage.setItem('performiaUserId',(body.user&&body.user.id)||'')}
function clearSession(){localStorage.removeItem('performiaToken');localStorage.removeItem('performiaUser');localStorage.removeItem('performiaUserId')}
function authToken(){return localStorage.getItem('performiaToken')||''}
function logout(){clearSession();location.href='/login'}
// Checks the token with the server, so an expired session cannot linger client-side.
// After confirming their email, Supabase redirects here with the session
// tokens in the URL fragment (#access_token=...). Pick it up and log them in.
function handleAuthRedirectHash(){
  if(!location.hash.includes('access_token='))return;
  const params=new URLSearchParams(location.hash.slice(1));
  const token=params.get('access_token');
  if(!token)return;
  fetch('/api/auth/me',{headers:{Authorization:`Bearer ${token}`}})
    .then(r=>r.json())
    .then(body=>{
      if(body.success){
        saveSession({accessToken:token,user:body.user});
        history.replaceState(null,'',location.pathname);
        location.href='/home';
      }
    })
    .catch(()=>{});
}
function requireLogin(){
  const token=authToken();
  if(!token){location.href='/login';return}
  fetch('/api/auth/me',{headers:{Authorization:`Bearer ${token}`}})
    .then(r=>r.json())
    .then(b=>{if(!b.success){clearSession();location.href='/login'}})
    .catch(()=>{});
}
function formMessage(form,msg){let el=form.querySelector('.form-error');if(!el){el=document.createElement('p');el.className='form-error';form.append(el)}el.textContent=msg}
