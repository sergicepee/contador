'use client';
import { useEffect, useMemo, useState } from 'react';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

type Person = { id: string; room: string; name: string; a: number; b: number; c: number; updated_at: string };
const labels = ['Categoría A', 'Categoría B', 'Categoría C'];
let supabase: SupabaseClient | null = null;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (url && key) supabase = createClient(url, key);

export default function Home() {
  const [room, setRoom] = useState(''); const [name, setName] = useState('');
  const [joined, setJoined] = useState(false); const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [myId, setMyId] = useState('');
  const ready = !!supabase;
  const cleanRoom = room.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
  const sorted = useMemo(() => [...people].sort((x,y) => (y.a+y.b+y.c)-(x.a+x.b+x.c)), [people]);

  async function join() {
    if (!supabase) { setError('Faltan las variables de Supabase. Consulta el README.'); return; }
    if (!cleanRoom || !name.trim()) { setError('Escribe un código de sala y tu nombre.'); return; }
    setBusy(true); setError('');
    const { data, error: e } = await supabase.from('counter_people').upsert({ room: cleanRoom, name: name.trim().slice(0,24) }, { onConflict: 'room,name' }).select().single();
    if (e) setError(e.message); else { setMyId(data.id); setRoom(cleanRoom); setJoined(true); }
    setBusy(false);
  }
  useEffect(() => {
    if (!joined || !supabase) return;
    let active = true;
    const db = supabase;
    const load = async () => { const { data, error: e } = await db.from('counter_people').select('*').eq('room', cleanRoom).order('name'); if (active && !e) setPeople(data || []); if (e) setError(e.message); };
    load();
    const channel = db.channel('room-' + cleanRoom).on('postgres_changes', { event: '*', schema: 'public', table: 'counter_people', filter: `room=eq.${cleanRoom}` }, load).subscribe();
    return () => { active = false; db.removeChannel(channel); };
  }, [joined, cleanRoom]);
  async function change(field: 'a'|'b'|'c', delta: number) {
    if (!supabase || !myId) return;
    const me = people.find(p => p.id === myId); if (!me) return;
    const next = Math.max(0, me[field] + delta);
    const { error: e } = await supabase.from('counter_people').update({ [field]: next, updated_at: new Date().toISOString() }).eq('id', myId).eq('room', cleanRoom);
    if (e) setError(e.message);
  }
  async function leave() { setJoined(false); setPeople([]); setMyId(''); }
  const me = people.find(p => p.id === myId);
  return <main className="shell">
    <header><div className="mark">CC</div><div><div className="eyebrow">EN TIEMPO REAL</div><h1>Cuenta compartida</h1></div><span className="live"><i/> ONLINE</span></header>
    {!joined ? <section className="join card"><div className="eyebrow">TU SALA, TU GRUPO</div><h2>Entra y lleva la cuenta.</h2><p>Comparte el código de sala con las demás personas. Los cambios se sincronizan entre móviles.</p><label>Código de sala</label><input value={room} onChange={e=>setRoom(e.target.value.toUpperCase())} placeholder="EJ. NOCHE-01" maxLength={12}/><label>Tu nombre</label><input value={name} onChange={e=>setName(e.target.value)} placeholder="Cómo te llamas" maxLength={24}/><button className="primary" disabled={busy || !ready} onClick={join}>{busy?'Entrando…':'Entrar en la sala'}</button>{!ready && <small className="hint">Configura Supabase para activar la sincronización compartida.</small>}</section> : <>
      <section className="roombar card"><div><div className="eyebrow">SALA ACTUAL</div><strong>{cleanRoom}</strong><small>{people.length} {people.length===1?'persona':'personas'} conectadas</small></div><button className="ghost" onClick={()=>navigator.clipboard?.writeText(cleanRoom)}>Copiar código</button><button className="ghost" onClick={leave}>Salir</button></section>
      <section className="card mycard"><div className="eyebrow">TUS CONTADORES</div><h2>{me?.name || name}</h2><div className="countergrid">{(['a','b','c'] as const).map((f,i)=><div className="counter" key={f}><span>{labels[i]}</span><strong>{me?.[f] ?? 0}</strong><div className="controls"><button aria-label={'Restar '+labels[i]} onClick={()=>change(f,-1)}>−</button><button aria-label={'Sumar '+labels[i]} onClick={()=>change(f,1)}>+</button></div></div>)}</div></section>
      <section className="card board"><div className="boardhead"><div><div className="eyebrow">CLASIFICACIÓN</div><h2>Leaderboard</h2></div><span className="muted">Por total</span></div>
        {sorted.length===0 ? <p className="empty">Todavía no hay registros.</p> : sorted.map((p,i)=><div className={'person '+(p.id===myId?'self':'')} key={p.id}><div className="rank">{String(i+1).padStart(2,'0')}</div><div className="personinfo"><b>{p.name}{p.id===myId?' (tú)':''}</b><small>A {p.a} · B {p.b} · C {p.c}</small></div><strong className="total">{p.a+p.b+p.c}</strong></div>)}
      </section>
      <section className="card categories"><div className="eyebrow">RANKINGS POR CATEGORÍA</div>{(['a','b','c'] as const).map((f,i)=><div className="catrow" key={f}><span>{labels[i]}</span><b>{[...people].sort((x,y)=>y[f]-x[f])[0]?.name || '—'}</b><strong>{[...people].sort((x,y)=>y[f]-x[f])[0]?.[f] ?? 0}</strong></div>)}</section>
    </>}
    {error && <div className="error">{error}</div>}<footer>Cuenta compartida · Los datos pertenecen a cada sala</footer>
  </main>;
}
