import { useState } from 'react';
import { BrowserRouter, Routes, Route, Link, useNavigate, useParams } from 'react-router-dom';

function Intake() {
  const [form, setForm] = useState({ givenName:'Jill', familyName:'Example', dob:'1985-05-05', email:'jill@example.com' });
  const [intake, setIntake] = useState({ goals:['Lose 5kg'], conditions:['HTN'], meds:[], allergies:[] });
  const nav = useNavigate();

  async function submit() {
    await fetch('http://localhost:4000/patients',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(form)});
    // crude: assume the first patient; create encounter and intake
    const patientId = 1;
    await fetch('http://localhost:4000/encounters',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({patientId})});
    await fetch('http://localhost:4000/intakes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({patientId, responsesJson:intake})});
    nav('/session/1');
  }

  return (<div style={{padding:16}}>
    <h2>POC Intake</h2>
    <button onClick={submit}>Create patient + submit intake</button>
  </div>);
}

function Session() {
  const { encounterId } = useParams();
  const [paste, setPaste] = useState(`PATIENT: I've been skipping breakfast.\nCLINICIAN: Tell me about your dinners.`);
  const [state, setState] = useState({summary:'',questions:[],plan:{}});
  async function addNotes(t){ await fetch('http://localhost:4000/notes',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({encounterId, text:t})}); }
  async function pasteTranscript(){
    const lines = paste.split('\n').filter(Boolean).map(r=>{
      const m = r.split(':'); return {speaker:(m[0]||'PATIENT').trim(), text:(m.slice(1).join(':')||r).trim()}
    });
    await fetch('http://localhost:4000/transcript',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({encounterId, lines})});
  }
  async function refresh(){
    const res = await fetch(`http://localhost:4000/artifacts/latest?encounterId=${encounterId}`);
    setState(await res.json());
  }
  return (<div style={{display:'grid',gridTemplateColumns:'1fr 1fr', gap:16, padding:16}}>
    <div>
      <h3>Transcript</h3>
      <textarea value={paste} onChange={e=>setPaste(e.target.value)} rows={12} style={{width:'100%'}}/>
      <div style={{display:'flex', gap:8, marginTop:8}}>
        <button onClick={pasteTranscript}>Paste transcript</button>
        <button onClick={()=>addNotes('Clinician note: focus on fibre and steps')}>Add demo note</button>
        <button onClick={refresh}>Refresh AI</button>
      </div>
    </div>
    <div>
      <h3>AI Summary</h3>
      <pre>{JSON.stringify(state.summary, null, 2)}</pre>
      <h3>Suggested Questions</h3>
      <pre>{JSON.stringify(state.questions, null, 2)}</pre>
      <h3>Draft Care Plan</h3>
      <pre>{JSON.stringify(state.plan, null, 2)}</pre>
    </div>
  </div>);
}

export default function App(){
  return <BrowserRouter>
    <nav style={{padding:8, display:'flex', gap:12}}>
      <Link to="/intake">Intake</Link>
      <Link to="/session/1">Session</Link>
    </nav>
    <Routes>
      <Route path="/intake" element={<Intake/>}/>
      <Route path="/session/:encounterId" element={<Session/>}/>
    </Routes>
  </BrowserRouter>
}
