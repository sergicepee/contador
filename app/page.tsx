'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

type Person = { id: string; room: string; name: string; a: number; b: number; c: number; updated_at: string };
type Room = { code: string; owner_id: string };
type SavedSession = { room: string; personId: string; name: string };
const categories = [
  { field: 'a', label: 'Cubatas' },
  { field: 'b', label: 'Chupitos' },
  { field: 'c', label: 'Cervezas' },
] as const;
const ownerStorageKey = 'contador-compartido-owner-id';
const sessionStorageKey = 'contador-compartido-session';
const roomCodeCharacters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let supabase: SupabaseClient | null = null;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (url && key) supabase = createClient(url, key);

function createRoomCode() {
  const randomValues = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(randomValues, value => roomCodeCharacters[value % roomCodeCharacters.length]).join('');
}

function getOwnerId() {
  let id = localStorage.getItem(ownerStorageKey);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(ownerStorageKey, id);
  }
  return id;
}

function saveSession(session: SavedSession) {
  localStorage.setItem(sessionStorageKey, JSON.stringify(session));
}

export default function Home() {
  const [room, setRoom] = useState('');
  const [name, setName] = useState('');
  const [joined, setJoined] = useState(false);
  const [restoring, setRestoring] = useState(!!supabase);
  const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [busyPersonId, setBusyPersonId] = useState('');
  const [error, setError] = useState('');
  const [myId, setMyId] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [roomInfo, setRoomInfo] = useState<Room | null>(null);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState('contadores');
  const leavingRef = useRef(false);
  const ready = !!supabase;
  const cleanRoom = room.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
  const sorted = useMemo(() => [...people].sort((x, y) => (y.a + y.b + y.c) - (x.a + x.b + x.c)), [people]);
  const isOwner = !!roomInfo && roomInfo.owner_id === ownerId;
  const me = people.find(person => person.id === myId);
  const totalCount = people.reduce((total, person) => total + person.a + person.b + person.c, 0);

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      const savedOwnerId = localStorage.getItem(ownerStorageKey) || '';
      if (active) setOwnerId(savedOwnerId);
      if (!supabase) {
        if (active) setRestoring(false);
        return;
      }

      const rawSession = localStorage.getItem(sessionStorageKey);
      if (!rawSession) {
        if (active) setRestoring(false);
        return;
      }

      let savedSession: SavedSession;
      try {
        const parsed = JSON.parse(rawSession) as Partial<SavedSession>;
        if (typeof parsed.room !== 'string' || typeof parsed.personId !== 'string' || typeof parsed.name !== 'string') {
          throw new Error('La sesión guardada no es válida.');
        }
        savedSession = { room: parsed.room, personId: parsed.personId, name: parsed.name };
      } catch {
        localStorage.removeItem(sessionStorageKey);
        if (active) {
          setError('La sesión guardada no era válida. Puedes volver a entrar en la sala.');
          setRestoring(false);
        }
        return;
      }

      if (active) {
        setRoom(savedSession.room);
        setName(savedSession.name);
      }
      try {
        const db = supabase;
        const [personResult, roomResult] = await Promise.all([
          db.from('counter_people').select('*').eq('id', savedSession.personId).eq('room', savedSession.room).maybeSingle(),
          db.from('counter_rooms').select('code, owner_id').eq('code', savedSession.room).maybeSingle(),
        ]);
        if (personResult.error) throw personResult.error;
        if (roomResult.error) throw roomResult.error;
        if (!personResult.data || !roomResult.data) {
          localStorage.removeItem(sessionStorageKey);
          if (active) setError('La sesión anterior ya no está activa. Puedes volver a entrar en la sala.');
          return;
        }
        if (active) {
          setRoomInfo(roomResult.data);
          setMyId(personResult.data.id);
          setJoined(true);
        }
      } catch (restoreError) {
        if (active) setError(restoreError instanceof Error ? restoreError.message : 'No se pudo reanudar la sala.');
      } finally {
        if (active) setRestoring(false);
      }
    };

    void restoreSession();
    return () => { active = false; };
  }, []);

  async function join() {
    if (!supabase) { setError('Faltan las variables de Supabase. Consulta el README.'); return; }
    if (!cleanRoom || !name.trim()) { setError('Escribe un código de sala y tu nombre.'); return; }
    setBusy(true);
    setError('');
    try {
      const { data: roomData, error: roomError } = await supabase.from('counter_rooms').select('code, owner_id').eq('code', cleanRoom).maybeSingle();
      if (roomError) throw roomError;
      if (!roomData) { setError('No existe esa sala. Comprueba el código o crea una sala nueva.'); return; }
      const displayName = name.trim().slice(0, 24);
      const { data, error: joinError } = await supabase.from('counter_people').upsert(
        { room: cleanRoom, name: displayName },
        { onConflict: 'room,name' },
      ).select().single();
      if (joinError) throw joinError;
      saveSession({ room: cleanRoom, personId: data.id, name: displayName });
      setMyId(data.id);
      setRoomInfo(roomData);
      setOwnerId(localStorage.getItem(ownerStorageKey) || '');
      setRoom(cleanRoom);
      setName(displayName);
      setJoined(true);
    } catch (joinError) {
      setError(joinError instanceof Error ? joinError.message : 'No se pudo entrar en la sala.');
    } finally {
      setBusy(false);
    }
  }

  async function createRoom() {
    if (!supabase) { setError('Faltan las variables de Supabase. Consulta el README.'); return; }
    if (!name.trim()) { setError('Escribe tu nombre para crear la sala.'); return; }
    setBusy(true);
    setError('');
    try {
      const newOwnerId = getOwnerId();
      let createdRoom: Room | null = null;
      for (let attempt = 0; attempt < 5 && !createdRoom; attempt++) {
        const code = createRoomCode();
        const { data, error: createError } = await supabase.from('counter_rooms')
          .insert({ code, owner_id: newOwnerId })
          .select('code, owner_id')
          .single();
        if (!createError) {
          createdRoom = data;
        } else if (createError.code !== '23505') {
          throw createError;
        }
      }
      if (!createdRoom) throw new Error('No se pudo generar un código único. Inténtalo de nuevo.');
      const displayName = name.trim().slice(0, 24);
      const { data, error: joinError } = await supabase.from('counter_people').upsert(
        { room: createdRoom.code, name: displayName },
        { onConflict: 'room,name' },
      ).select().single();
      if (joinError) throw joinError;
      saveSession({ room: createdRoom.code, personId: data.id, name: displayName });
      setOwnerId(newOwnerId);
      setRoomInfo(createdRoom);
      setRoom(createdRoom.code);
      setMyId(data.id);
      setJoined(true);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'No se pudo crear la sala.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!joined || !supabase) return;
    let active = true;
    const db = supabase;
    const load = async () => {
      const { data, error: loadError } = await db.from('counter_people').select('*').eq('room', cleanRoom).order('name');
      if (loadError) {
        if (active) setError(loadError.message);
        return;
      }
      if (!active) return;
      const nextPeople = data || [];
      setPeople(nextPeople);
      if (myId && !leavingRef.current && !nextPeople.some(person => person.id === myId)) {
        localStorage.removeItem(sessionStorageKey);
        setJoined(false);
        setMyId('');
        setRoomInfo(null);
        setError('Te han quitado de la sala.');
      }
    };
    void load();
    const channel = db.channel('room-' + cleanRoom)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'counter_people', filter: `room=eq.${cleanRoom}` }, load)
      .subscribe();
    return () => { active = false; db.removeChannel(channel); };
  }, [joined, cleanRoom, myId]);

  async function change(field: 'a' | 'b' | 'c', delta: number) {
    if (!supabase || !myId) return;
    const currentPerson = people.find(person => person.id === myId);
    if (!currentPerson) return;
    const next = Math.max(0, currentPerson[field] + delta);
    const { error: updateError } = await supabase.from('counter_people')
      .update({ [field]: next, updated_at: new Date().toISOString() })
      .eq('id', myId)
      .eq('room', cleanRoom);
    if (updateError) setError(updateError.message);
  }

  async function leave() {
    if (!supabase || !myId) return;
    leavingRef.current = true;
    setBusy(true);
    setError('');
    try {
      const { error: leaveError } = await supabase.from('counter_people').delete().eq('id', myId).eq('room', cleanRoom);
      if (leaveError) {
        setError(leaveError.message);
      } else {
        localStorage.removeItem(sessionStorageKey);
        setJoined(false);
        setPeople([]);
        setMyId('');
        setRoomInfo(null);
      }
    } catch (leaveError) {
      setError(leaveError instanceof Error ? leaveError.message : 'No se pudo salir de la sala.');
    } finally {
      leavingRef.current = false;
      setBusy(false);
    }
  }

  async function kick(person: Person) {
    if (!supabase || !isOwner || person.id === myId) return;
    setBusyPersonId(person.id);
    setError('');
    const { error: kickError } = await supabase.from('counter_people').delete().eq('id', person.id).eq('room', cleanRoom);
    if (kickError) setError(kickError.message);
    setBusyPersonId('');
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(cleanRoom);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('No se pudo copiar el código. Puedes seleccionarlo y copiarlo manualmente.');
    }
  }

  function navigateTo(id: string) {
    setActiveTab(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const initials = (me?.name || name || 'T').slice(0, 1).toUpperCase();

  return <main className="app-shell">
    <header className="topbar">
      <a className="brand" href="/" aria-label="Cuenta compartida, inicio">
        <span className="brand-mark">cc</span>
        <span>Cuenta<span className="brand-light">Compartida</span></span>
      </a>
      <div className="topbar-right">
        <span className="sync-status"><i /> En directo</span>
        <span className="top-avatar">{initials}</span>
      </div>
    </header>

    {error && <div className="error" role="alert">{error}</div>}

    {restoring ? <section className="restore-state"><span className="loader" /><p>Reanudando tu sala...</p></section> : !joined ? <div className="welcome-layout">
      <section className="welcome-copy">
        <span className="eyebrow"><i /> TU GRUPO, EN UN SOLO SITIO</span>
        <h1>La cuenta<br />del <em>plan.</em></h1>
        <p>Crea una sala para tu grupo o únete con un código. Todo se actualiza al momento.</p>
      </section>
      <section className="entry-card">
        <div className="entry-heading"><span className="eyebrow">EMPIEZA AHORA</span><span className="entry-icon">↗</span></div>
        <h2>Entra en tu sala</h2>
        <p>Indica tu nombre para crear una sala o unirte a una existente.</p>
        <label htmlFor="display-name">Tu nombre</label>
        <input id="display-name" value={name} onChange={event => setName(event.target.value)} placeholder="Ej. Alex" maxLength={24} autoComplete="name" />
        <button className="primary" disabled={busy || !ready} onClick={createRoom}>{busy ? 'Creando sala…' : 'Crear una sala nueva'}<span>→</span></button>
        <div className="join-divider"><span>O únete con un código</span></div>
        <label htmlFor="room-code">Código de sala</label>
        <div className="code-entry">
          <input id="room-code" value={room} onChange={event => setRoom(event.target.value.toUpperCase())} placeholder="Ej. A7K9Q2" maxLength={12} autoCapitalize="characters" />
          <button className="secondary" disabled={busy || !ready} onClick={join}>{busy ? 'Entrando…' : 'Entrar'}</button>
        </div>
        {!ready && <small className="hint">Configura Supabase para activar la sincronización compartida.</small>}
      </section>
    </div> : <>
      <section className="room-heading">
        <div className="room-title">
          <div className="breadcrumb">SALA ACTIVA</div>
          <h1>¡Hola, {me?.name || name}!</h1>
          <p>¿Cómo va el plan?</p>
        </div>
        <div className="room-actions">
          <div className="invite-code"><span>CÓDIGO DE SALA</span><strong>{cleanRoom}</strong></div>
          <button className="button-secondary" aria-label="Copiar código de sala" onClick={copyCode}>{copied ? '✓' : 'Copiar'}</button>
          <button className="button-text" aria-label="Salir de la sala" disabled={busy} onClick={leave}>Salir</button>
        </div>
      </section>

      <section className="overview-grid">
        <div className="card counters-card" id="contadores">
          <div className="section-heading">
            <div><span className="eyebrow">TU ACTIVIDAD</span><h2>{me?.name || name}</h2></div>
            <span className="you-badge">TU CUENTA</span>
          </div>
          <div className="counter-grid">{categories.map(category => <article className="counter-tile" key={category.field}>
            <span className="counter-label">{category.label}</span>
            <strong>{me?.[category.field] ?? 0}</strong>
            <div className="counter-controls">
              <button aria-label={'Restar ' + category.label} onClick={() => change(category.field, -1)}>−</button>
              <button aria-label={'Sumar ' + category.label} onClick={() => change(category.field, 1)}>+</button>
            </div>
          </article>)}</div>
        </div>

        <aside className="card room-summary" id="sala">
          <div className="summary-top"><span className="summary-icon">✳</span>{isOwner && <span className="owner-badge">CREADOR</span>}</div>
          <span className="eyebrow">RESUMEN DEL GRUPO</span>
          <h2>{people.length} <small>{people.length === 1 ? 'persona' : 'personas'}</small></h2>
          <p>participando en esta sala</p>
          <div className="summary-total"><span>Total del grupo</span><strong>{totalCount.toLocaleString('es-ES')}</strong></div>
        </aside>
      </section>

      <section className="dashboard-grid">
        <section className="card leaderboard" id="grupo">
          <div className="section-heading leaderboard-heading">
            <div><span className="eyebrow">EN DIRECTO</span><h2>Clasificación</h2></div>
            <span className="member-count">{people.length} {people.length === 1 ? 'miembro' : 'miembros'}</span>
          </div>
          {sorted.length === 0 ? <p className="empty">Todavía no hay participantes.</p> : <div className="member-list">{sorted.map((person, index) => <div className={'member-row ' + (person.id === myId ? 'self' : '')} key={person.id}>
            <span className={'rank ' + (index === 0 ? 'top-rank' : '')}>{String(index + 1).padStart(2, '0')}</span>
            <span className="member-avatar">{person.name.slice(0, 1).toUpperCase()}</span>
            <div className="member-info"><strong>{person.name}{person.id === myId ? ' (tú)' : ''}</strong><small>{person.a} cubatas · {person.b} chupitos · {person.c} cervezas</small></div>
            <strong className="member-total">{person.a + person.b + person.c}<small> pts</small></strong>
            {isOwner && person.id !== myId && <button className="kick" disabled={busyPersonId === person.id} onClick={() => kick(person)}>{busyPersonId === person.id ? 'Quitando…' : 'Expulsar'}</button>}
          </div>)}</div>}
        </section>

        <section className="card category-card">
          <div className="section-heading"><div><span className="eyebrow">LÍDERES</span><h2>Por categoría</h2></div></div>
          <div className="category-list">{categories.map(category => {
            const leader = [...people].sort((x, y) => y[category.field] - x[category.field])[0];
            const maximum = Math.max(...people.map(person => person[category.field]), 0);
            const value = leader?.[category.field] ?? 0;
            return <div className="category-item" key={category.field}>
              <div className="category-meta"><span>{category.label}</span><strong>{leader?.name || '—'}</strong></div>
              <div className="category-progress"><i style={{ width: maximum ? `${(value / maximum) * 100}%` : '0%' }} /></div>
              <small>{value} {value === 1 ? 'punto' : 'puntos'}</small>
            </div>;
          })}</div>
          <div className="room-note"><span>↗</span> Invita a tu grupo compartiendo el código de sala.</div>
        </section>
      </section>
    </>}

    {joined ? <nav className="bottom-nav" aria-label="Navegación principal">
      <button className={activeTab === 'contadores' ? 'active' : ''} onClick={() => navigateTo('contadores')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V5m0 14h16M8 15v-4m4 4V7m4 8v-6m4 8v-3" /></svg><span>Mi cuenta</span>
      </button>
      <button className={activeTab === 'grupo' ? 'active' : ''} onClick={() => navigateTo('grupo')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m6-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm10 10v-2a4 4 0 0 0-3-3.87m-1-11.13a4 4 0 0 1 0 7.75" /></svg><span>Grupo</span>
      </button>
      <button className={activeTab === 'sala' ? 'active' : ''} onClick={() => navigateTo('sala')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5M5 9v12h14V9m-9 12v-7h4v7" /></svg><span>Sala</span>
      </button>
    </nav> : <footer className="app-footer"><span>CUENTA COMPARTIDA</span><span>Un grupo, una cuenta.</span></footer>}
  </main>;
}
